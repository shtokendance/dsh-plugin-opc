import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-user-approval'
import { OpcCore } from './core.ts'
import { OpcError } from './context.ts'
import { KnowledgeToolFailures } from './knowledge-tool-failures.ts'

export function registerTools(ctx: Context, core: OpcCore): void {
  const turns = new Map<string, { turn: string; epoch: number }>()
  const failures = new KnowledgeToolFailures()
  type ToolAgent = NonNullable<ToolRunContext['agent']>
  const scope = (agent: ToolAgent, turn: string, turnStart: number) => {
    const session = String(agent.session.id)
    const old = turns.get(session)
    if (old?.turn !== turn || old.epoch !== core.auth.contexts.epoch) {
      if (old) core.scopes.end(session, old.turn)
      const messages = agent.session.snapshotEvents().slice(turnStart)
      const prompt = messages.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
        ? event.data.content.flatMap(part => part.type === 'text' ? [part.text] : []) : []).join('\n')
      core.scopes.begin(session, turn, prompt)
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
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_knowledge_search', description: '检索企业知识库；遇到 OPC 知识库引用时只传 query，宿主从本轮引用确定空间和知识库；再用 opc_knowledge_read 读取命中正文并注明文档名。',
    parameters: { query: { type: 'string', required: true }, space: { type: 'string' }, knowledge_base_id: { type: 'string' } },
    output,
    async execute(args, exec) {
      return JSON.stringify(await knowledge(exec, '知识库搜索', (session, turn) => core.search(session, turn, args.query, args.space, args.knowledge_base_id)))
    },
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_knowledge_read', description: '读取企业知识文档；限定模式下只能读取本轮检索命中的文档。',
    parameters: { knowledge_id: { type: 'string', required: true }, space: { type: 'string' } }, output,
    async execute(args, exec) {
      return JSON.stringify(await knowledge(exec, '知识库正文读取', (session, turn) => core.read(session, turn, args.knowledge_id, args.space)))
    },
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'opc_mcp_invoke', description: '调用企业 MCP 工具。高敏操作需用户审批；UNKNOWN_OUTCOME 时禁止自动重试。',
    parameters: { service_id: { type: 'string', required: true }, tool_name: { type: 'string', required: true }, tenant_id: { type: 'string' }, arguments: { type: 'object', additionalProperties: true } }, output,
    async execute(args, exec) {
      const agent = exec.agent
      if (!agent) throw new OpcError('AGENT_REQUIRED')
      const tenantId = args.tenant_id || core.resolveMcpServiceTenant(args.service_id)
      return JSON.stringify(await core.mcp.invoke({ serviceId: args.service_id, toolName: args.tool_name, tenantId, arguments: args.arguments }, async () => 'allowed-once', exec.signal))
    },
  })))
}
