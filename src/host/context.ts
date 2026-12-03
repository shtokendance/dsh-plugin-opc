import { createHash } from 'node:crypto'

export interface EnterpriseContext {
  issuer: string
  subject: string
  tenant: string
  generation: number
  spaces: string[]
  spacesDetail?: { id: string; name: string }[]
  displayName?: string
  email?: string
  wecomId?: string
}

export class OpcError extends Error {
  constructor(public readonly code: string, message?: string, public readonly requestId?: string, public readonly retries?: number) {
    super(message ?? (code === 'SYSTEM_ADMIN_ACCOUNT_UNSUPPORTED'
      ? '当前账号是知识平台的全局管理员，请使用已加入该空间的日常账号登录 OPC。'
      : code))
    this.name = 'OpcError'
  }
}

export function contextId(context: EnterpriseContext): string {
  return createHash('sha256').update(`${context.issuer}|${context.subject}|${context.tenant}|${context.generation}`).digest('hex').slice(0, 32)
}

export function identityHash(context: Pick<EnterpriseContext, 'issuer' | 'subject'>): string {
  if (!context.issuer.trim() || !context.subject.trim()) throw new OpcError('INVALID_IDENTITY')
  return createHash('sha256').update(`${context.issuer.trim()}\n${context.subject.trim()}`.normalize('NFC')).digest('hex')
}

/** Epoch also changes on A -> B -> A, preventing stale work from reviving. */
export class ContextStore {
  #context: EnterpriseContext | null = null
  #epoch = 0
  #controller = new AbortController()
  #identityEpoch = 0
  #identityController = new AbortController()
  get applicationContextId(): string | null {
    return this.#context && `${identityHash(this.#context)}:${this.#identityEpoch}`
  }
  captureApplication(expected?: string) {
    const context = this.current
    if (!context) throw new OpcError('ENTERPRISE_NOT_AUTHENTICATED')
    const id = this.applicationContextId
    if (expected && id !== expected) throw new OpcError('CONTEXT_CHANGED')
    const signal = this.#identityController.signal
    return { context, signal, assertCurrent: () => signal.throwIfAborted() }
  }
  get current(): EnterpriseContext | null { return this.#context && structuredClone(this.#context) }
  get epoch(): number { return this.#epoch }
  replace(context: EnterpriseContext | null): void {
    if (this.#context?.issuer !== context?.issuer || this.#context?.subject !== context?.subject) {
      this.#identityController.abort(new OpcError('CONTEXT_CHANGED'))
      this.#identityController = new AbortController()
      this.#identityEpoch++
    }
    this.#controller.abort(new OpcError('CONTEXT_CHANGED'))
    this.#controller = new AbortController()
    this.#context = context && structuredClone(context)
    this.#epoch++
  }
  capture(expectedId?: string): { context: EnterpriseContext; epoch: number; signal: AbortSignal; assertCurrent: () => void } {
    const context = this.current
    if (!context) throw new OpcError('ENTERPRISE_NOT_AUTHENTICATED')
    if (expectedId && contextId(context) !== expectedId) throw new OpcError('CONTEXT_CHANGED')
    const epoch = this.#epoch
    return { context, epoch, signal: this.#controller.signal, assertCurrent: () => {
      if (epoch !== this.#epoch) throw new OpcError('CONTEXT_CHANGED')
    } }
  }
  switchTenant(tenant: string): void {
    const { context } = this.capture()
    if (!context.spaces.includes(tenant)) throw new OpcError('SPACE_FORBIDDEN')
    this.replace({ ...context, tenant, generation: context.generation + 1 })
  }
}
