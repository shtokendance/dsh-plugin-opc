import { OpcError } from './context.ts'

const reasons: Readonly<Record<string, string>> = {
  CONTEXT_CHANGED: '登录账号或工作空间已变化，请重新选择知识库后提问',
  ENTERPRISE_NOT_AUTHENTICATED: '请先登录 OPC 企业账号',
  AUTH_REQUIRED: '企业登录已失效，请重新登录',
  INVALID_ACCESS_TOKEN: '企业登录已失效，请重新登录',
  SESSION_REVOKED: '企业登录已失效，请重新登录',
  SESSION_NOT_AUTHORIZED: '企业会话校验失败，请检查登录状态',
  SYSTEM_ADMIN_ACCOUNT_UNSUPPORTED: '当前账号无法通过 OPC 访问工作空间资源',
  SPACE_FORBIDDEN: '当前账号无权读取该工作空间的知识库',
  SCOPE_MISMATCH: '请求超出本轮指定的知识库或文档范围',
  RESOURCE_NOT_ACCESSIBLE: '文档或知识库不存在，或当前账号没有读取权限',
  RESOURCE_AUTHORIZATION_FAILED: '平台未能完成知识库权限校验，请联系平台管理员',
  RESOURCE_DIRECTORY_INCOMPLETE: '知识库目录加载不完整，请刷新后重新提问',
  KNOWLEDGE_CONTENT_UNAVAILABLE: '平台未返回文档正文，请联系平台管理员',
  INVALID_PLATFORM_RESPONSE: '平台返回的知识库数据格式异常，请联系平台管理员',
  UPSTREAM_AUTH_REJECTED: '知识库服务拒绝了平台发出的访问凭证，请联系平台管理员',
  UPSTREAM_TIMEOUT: '知识库服务在平台的等待时限内未响应',
  UPSTREAM_NETWORK_ERROR: '平台连接知识库服务失败，已结束本次调用',
  UPSTREAM_UNAVAILABLE: '平台未能从知识库服务获取数据，请联系平台管理员',
  CLIENT_NETWORK_TIMEOUT: 'WorkOPC 等待平台响应超时',
  CLIENT_NETWORK_ERROR: 'WorkOPC 无法连接平台，请检查网络',
  PLATFORM_REQUEST_FAILED: '平台未能完成请求，请联系平台管理员',
}

export class KnowledgeToolFailures {
  readonly #failures = new WeakMap<object, { turn: string; error: OpcError }>()

  assertActive(agent: object, turn: string): void {
    const failure = this.#failures.get(agent)
    if (failure?.turn === turn) throw failure.error
  }

  async run<T>(agent: object, turn: string, action: string, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    this.assertActive(agent, turn)
    try {
      const value = await operation()
      this.assertActive(agent, turn)
      return value
    } catch (error) {
      if (signal.aborted) throw error
      // The first terminal failure wins, including concurrent calls in a PTC step.
      const previous = this.#failures.get(agent)
      if (previous?.turn === turn) throw previous.error
      const code = error instanceof OpcError ? error.code
        : error instanceof Error && error.name === 'TimeoutError' ? 'CLIENT_NETWORK_TIMEOUT'
        : error instanceof TypeError && error.message === 'fetch failed' ? 'CLIENT_NETWORK_ERROR' : ''
      const reason = Object.hasOwn(reasons, code) ? reasons[code] : undefined
      if (!reason) throw error
      const requestId = error instanceof OpcError ? error.requestId : undefined
      const retries = error instanceof OpcError ? error.retries : undefined
      const details = [code]
      if (retries !== undefined) details.push(`网络重试 ${retries} 次`)
      if (requestId) details.push(`请求 ID ${requestId}`)
      const detail = code === 'SCOPE_MISMATCH' && error instanceof OpcError && error.message && error.message !== code ? error.message : reason
      const failure = new OpcError(code, `${action}失败：${detail}（${details.join('，')}）`, requestId, retries)
      if (code === 'SCOPE_MISMATCH' || code === 'RESOURCE_NOT_ACCESSIBLE' || code === 'SPACE_FORBIDDEN') throw failure
      this.#failures.set(agent, { turn, error: failure })
      throw failure
    }
  }
}
