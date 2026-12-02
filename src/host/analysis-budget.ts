export const ANALYSIS_TIMEOUT_MS = 15 * 60_000
export const ANALYSIS_PROGRESS_EXTENSION_MS = 8 * 60_000
export const ANALYSIS_MAX_TIMEOUT_MS = 30 * 60_000
export const ANALYSIS_SOFT_NUDGE_STEPS = 12
export const ANALYSIS_URGENT_NUDGE_STEPS = 20
export const ANALYSIS_SOFT_NUDGE_MS = 6 * 60_000
export const ANALYSIS_URGENT_NUDGE_MS = 10 * 60_000

export interface AnalysisNudge {
  level: 'soft' | 'urgent'
  summary: string
  message: string
}

export class AnalysisBudget {
  private startedAt: number
  private hardDeadlineAt: number
  private currentDeadlineAt: number
  private steps = 0
  private softSent = false
  private urgentSent = false
  private draftSaved = false
  private submitted = false
  private readonly assessment: boolean

  constructor(options: { startedAt?: number; assessment?: boolean } = {}) {
    const now = options.startedAt ?? Date.now()
    this.startedAt = now
    this.currentDeadlineAt = now + ANALYSIS_TIMEOUT_MS
    this.hardDeadlineAt = now + ANALYSIS_MAX_TIMEOUT_MS
    this.assessment = Boolean(options.assessment)
  }

  get deadlineAt(): number {
    return this.currentDeadlineAt
  }

  initialTimeoutMs(): number {
    return ANALYSIS_TIMEOUT_MS
  }

  resetWindow(now = Date.now()): number {
    this.startedAt = now
    this.currentDeadlineAt = now + ANALYSIS_TIMEOUT_MS
    this.hardDeadlineAt = now + ANALYSIS_MAX_TIMEOUT_MS
    this.steps = 0
    this.softSent = false
    this.urgentSent = false
    return ANALYSIS_TIMEOUT_MS
  }

  markDraftSaved(): void {
    this.draftSaved = true
  }

  markSubmitted(): void {
    this.submitted = true
  }

  extendOnProgress(now = Date.now()): number | undefined {
    const target = Math.min(now + ANALYSIS_PROGRESS_EXTENSION_MS, this.hardDeadlineAt)
    if (target <= this.currentDeadlineAt) return undefined
    this.currentDeadlineAt = target
    const remaining = target - now
    return remaining > 0 ? remaining : undefined
  }

  onStep(now = Date.now()): AnalysisNudge | undefined {
    if (this.assessment || this.submitted) return undefined
    this.steps += 1
    const elapsed = now - this.startedAt
    if (!this.urgentSent && (this.steps >= ANALYSIS_URGENT_NUDGE_STEPS || elapsed >= ANALYSIS_URGENT_NUDGE_MS)) {
      this.urgentSent = true
      this.softSent = true
      return {
        level: 'urgent',
        summary: '分析即将超时，请立即保存草稿并提交',
        message: '本轮分析即将达到时间上限。请停止读取新文件或运行探索脚本，立即把已确认的内容调用 opc_delivery_draft 落盘，随后调用 opc_delivery_submit_draft（或 opc_delivery_submit）完成提交；确有阻塞项直接写入 unresolved。',
      }
    }
    if (!this.softSent && !this.draftSaved && (this.steps >= ANALYSIS_SOFT_NUDGE_STEPS || elapsed >= ANALYSIS_SOFT_NUDGE_MS)) {
      this.softSent = true
      return {
        level: 'soft',
        summary: '请尽快收敛并分段保存提案草稿',
        message: '当前分析已耗时较多但尚未保存提案草稿。请停止重复浏览源码或使用通用代码执行脚本反复扫描，避免过度纠结细节；按已确认事实尽快用 opc_delivery_propose_file 和 opc_delivery_draft 分段保存方案（小型提案可直接调用 opc_delivery_submit）。',
      }
    }
    return undefined
  }
}
