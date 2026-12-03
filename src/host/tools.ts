import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-user-approval'
import { OpcCore } from './core.ts'
import { OpcError } from './context.ts'
import { KnowledgeToolFailures } from './knowledge-tool-failures.ts'
import { resolveMcpTarget } from './mcp-target.ts'

export function registerTools(ctx: Context, core: OpcCore): void {
  const turns = new Map<string, { turn: string; epoch: number }>()
  const failures = new KnowledgeToolFailures()
  type ToolAgent = NonNullable<ToolRunContext['agent']>
  const turnPrompt = (agent: ToolAgent, turnStart: number) => agent.session.snapshotEvents().slice(turnStart)
    .flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
      ? event.data.content.flatMap(part => part.type === 'text' ? [part.text] : []) : []).join('\n')
  const scope = (agent: ToolAgent, turn: string, turnStart: number) => {
    const session = String(agent.session.id)
    const old = turns.get(session)
    if (old?.turn !== turn || old.epoch !== core.auth.contexts.epoch) {
      if (old) core.scopes.end(session, old.turn)
      core.scopes.begin(session, turn, turnPrompt(agent, turnStart))
      turns.set(session, { turn, epoch: core.auth.contexts.epoch })
    }
    return { session, turn }
  }
  const knowledge = async <T>(exec: ToolRunContext, action: string, execute: (session: string, turn: string) => Promise<T>) => {
    const agent = exec.agent
    if (!agent) throw new OpcError('AGENT_REQUIRED')
    const { openTurnStartSeq } = ctx.agents.turnBoundaryOf(agent.session)
    if (openTurnStartSeq === null) throw new OpcError('TURN_REQUIRED')
    const turn = String(openTurnStartSeq)
    return failures.run(agent, turn, action, exec.signal, async () => {
      const current = scope(agent, turn, openTurnStartSeq)
      return execute(current.session, current.turn)
    })
  }
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    const { openTurnStartSeq } = ctx.agents.turnBoundaryOf(agent.session)
    if (openTurnStartSeq !== null) failures.assertActive(agent, String(openTurnStartSeq))
    return next()
  })
  const output = { schema: { type: 'string' as const }, render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }] }
  const mcpTarget = (args: { service_id?: string; tenant_id?: string }, exec: ToolRunContext, requireCatalog = false) => {
    if (!exec.agent) throw new OpcError('AGENT_REQUIRED')
    const { openTurnStartSeq } = ctx.agents.turnBoundaryOf(exec.agent.session)
    const prompt = openTurnStartSeq === null ? '' : turnPrompt(exec.agent, openTurnStartSeq)
    return resolveMcpTarget(core, args, prompt, exec.signal, requireCatalog)
  }
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_knowledge_search', description: '检索企业知识库；遇到 OPC 知识库引用时只传 query，宿主从本轮引用确定空间和知识库；再用 opc_knowledge_read 读取命中正文并注明文档名。',
    parameters: { query: { type: 'string', required: true }, space: { type: 'string' }, knowledge_base_id: { type: 'string' } },
    output,
    async execute(args, exec) {
      return JSON.stringify(await knowledge(exec, '知识库搜索', (session, turn) => core.search(session, turn, args.query, args.space, args.knowledge_base_id)))
    },
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_knowledge_read', description: '读取企业知识文档；必须先调用 opc_knowledge_search 检索并传入命中结果里的文档 knowledge_id，不能传入知识库 ID。',
    parameters: { knowledge_id: { type: 'string', required: true }, space: { type: 'string' } }, output,
    async execute(args, exec) {
      return JSON.stringify(await knowledge(exec, '知识库正文读取', (session, turn) => core.read(session, turn, args.knowledge_id, args.space)))
    },
  })))
  const mcpServiceParameters = { service_id: { type: 'string', description: '可传平台服务 ID 或 opc- 开头的挂载别名。本轮仅 @ 一个 MCP 时省略。' },
    tenant_id: { type: 'string', description: '服务所属空间。用本轮 @ 引用时可省略。' } } as const
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_mcp_list_tools', description: '列出选定 MCP 服务可用的工具和参数。用户本轮只 @ 一个 MCP 时省略 service_id 和 tenant_id。',
    parameters: mcpServiceParameters, output,
    async execute(args, exec) {
      const { serviceId, tenantId, service } = await mcpTarget(args, exec, true)
      return JSON.stringify({ service_id: serviceId, tenant_id: tenantId, name: service?.name, tools: service?.tools ?? [] })
    },
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_mcp_invoke', description: '调用企业 MCP 工具。用户 @ 了 MCP 时，用 opc_mcp_list_tools 查实际工具名，再调用本工具。本轮只选一个服务时省略 service_id 和 tenant_id。高敏操作需用户审批，UNKNOWN_OUTCOME 时禁止自动重试。',
    parameters: { ...mcpServiceParameters, tool_name: { type: 'string', required: true }, arguments: { type: 'object', additionalProperties: true } }, output,
    async execute(args, exec) {
      const agent = exec.agent
      if (!agent) throw new OpcError('AGENT_REQUIRED')
      const { serviceId, tenantId, contextId } = await mcpTarget(args, exec)
      return JSON.stringify(await core.mcp.invoke({ serviceId, toolName: args.tool_name, tenantId, contextId, arguments: args.arguments },
        prompt => ctx.approval.request({ agent, callId: exec.callId, toolName: 'opc_mcp_invoke',
          reason: `企业 MCP 服务 ${serviceId} 的工具 ${args.tool_name} 需要审批`, signal: prompt.signal }), exec.signal))
    },
  })))
}
