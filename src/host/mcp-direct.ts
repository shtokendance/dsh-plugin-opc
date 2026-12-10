import { Client, SSEClientTransport, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import { OpcError } from './context.ts'

export function assertDirectConnection(connection: Record<string, unknown>): { endpoint: URL; transportType: 'http-streamable' | 'sse' } {
  const { url, transport_type: transportType } = connection
  if (typeof url !== 'string' || (transportType !== 'http-streamable' && transportType !== 'sse')) {
    throw new OpcError('MCP_DIRECT_UNAVAILABLE', '此 MCP 没有可直连的 HTTPS 地址。')
  }
  let endpoint: URL
  try { endpoint = new URL(url) } catch { throw new OpcError('MCP_DIRECT_UNAVAILABLE', 'MCP 地址格式无效。') }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new OpcError('MCP_DIRECT_UNAVAILABLE', '此 MCP 的连接地址不可用。')
  }
  return { endpoint, transportType }
}

export async function callDirectMcp(
  connection: Record<string, unknown>, toolName: string, args: Record<string, unknown>,
  bearer: string | undefined, signal: AbortSignal, fetcher: typeof fetch, timeoutMs?: number,
): Promise<unknown> {
  const { endpoint, transportType } = assertDirectConnection(connection)
  const directFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init)
    if (new URL(request.url).origin !== endpoint.origin) {
      throw new OpcError('MCP_DIRECT_ORIGIN_CHANGED', 'MCP 返回了其他域名的连接地址。')
    }
    const headers = new Headers(request.headers)
    if (bearer) headers.set('Authorization', `Bearer ${bearer}`)
    return fetcher(new Request(request, { headers, redirect: 'error', signal: AbortSignal.any([signal, request.signal]) }))
  }
  const transport = transportType === 'sse'
    ? new SSEClientTransport(endpoint, { fetch: directFetch })
    : new StreamableHTTPClientTransport(endpoint, { fetch: directFetch })
  const client = new Client({ name: 'WorkOPC', version: '1.0.0' }, {
    versionNegotiation: { mode: transportType === 'sse' ? 'legacy' : 'auto' },
  })
  let submitted = false
  try {
    await client.connect(transport, { signal })
    signal.throwIfAborted()
    submitted = true
    return await client.callTool({ name: toolName, arguments: args }, { signal, ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}) })
  } catch (error) {
    if (error instanceof OpcError) throw error
    if (error instanceof UnauthorizedError) throw new OpcError('MCP_DIRECT_UNAUTHORIZED', 'MCP 网关拒绝了当前凭证，请核对路由的认证配置。')
    if (submitted) throw new OpcError('INVOCATION_UNKNOWN_OUTCOME', 'MCP 调用已发出但未获得确认结果，请核实后再试。')
    throw new OpcError('MCP_DIRECT_CONNECTION_FAILED', '无法连接到 MCP 服务，请检查地址或网关配置。')
  } finally {
    await client.close().catch(() => {})
  }
}
