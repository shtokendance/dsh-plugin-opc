import { useEffect } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { followsDeploymentAttempt } from '../deployment-attempt.ts'
import { isDeliveryConversationId, OPC_MAIN_PANEL_SESSION_ID } from '../delivery-conversation.ts'
import type { AppDeliveryJob, AuthState, OpcApi } from './api.ts'
import { workbenchKind } from './Workbench.tsx'

export type NavigateToAnalysis = (job: AppDeliveryJob, onError?: () => void) => void

export interface PrepareAnalysisNavigation {
  (origin: string, contextId: string, isActive: () => boolean): NavigateToAnalysis
  takeRequestedJob(sessionId: string, contextId: string): { job: string; snapshot?: AppDeliveryJob } | undefined
  dismissAutomaticNavigation(sessionId: string): void
}

function isRunningDelivery(job: AppDeliveryJob, session: string) {
  if (job.analysisSessionId !== session || job.superseded) return false
  if (job.status === 'analyzing' || job.status === 'preparing') return true
  if (job.status === 'review' && job.analysisChatActive || job.status === 'ready' && job.deploymentReviewPending) return true
  return ['publishing', 'building', 'verifying'].includes(job.status) &&
    (!job.deploymentProgress || followsDeploymentAttempt(job.deploymentProgress) && job.deploymentProgress.phase !== 'unknown')
}

function OpenAnalysisSidebar({ open }: { open: () => void }) {
  useEffect(() => { open() }, [open])
  return null
}

export function registerAnalysisNavigation(ctx: Context, api: OpcApi): PrepareAnalysisNavigation {
  let attempt = 0
  let pending: { session: string; context: string; job: string } | undefined
  let requested: (NonNullable<typeof pending> & { snapshot?: AppDeliveryJob }) | undefined
  let automaticRevision = 0
  let automaticChecked = false
  let appContext: string | undefined
  const sidebar = ctx.get('sidebarRight')
  const currentSession = () => sidebar?.mounted?.getSnapshot()
  const dismissAutomaticNavigation = (sessionId: string) => {
    if (currentSession() !== sessionId) return
    automaticChecked = true
    automaticRevision++
    if (requested?.snapshot && requested.session === sessionId) requested = undefined
  }

  const checkCurrentDelivery = () => {
    const session = currentSession()
    const context = appContext
    const lookup = api.appJobByAnalysisSession
    if (!sidebar || !session || !isDeliveryConversationId(session) || !context || !lookup || automaticChecked) return
    automaticChecked = true
    const revision = ++automaticRevision
    const stillCurrent = () => revision === automaticRevision && currentSession() === session && appContext === context &&
      !pending && !requested
    window.requestAnimationFrame(() => {
      if (!stillCurrent()) return
      const tab = sidebar.active()?.id
      const expanded = sidebar.isExpanded()
      void lookup(session, context).then(raw => {
        if (!stillCurrent() || tab !== sidebar.active()?.id || expanded !== sidebar.isExpanded()) return
        const job = JSON.parse(raw) as AppDeliveryJob | null
        if (!job || !isRunningDelivery(job, session)) return
        requested = { session, context, job: job.id, snapshot: job }
        try { sidebar.openTab(workbenchKind, { params: { opcPage: 'apps' } }) }
        catch { requested = undefined }
      }).catch(() => {})
    })
  }

  if (sidebar?.mounted) {
    ctx.effect(() => sidebar.mounted.subscribe(() => {
      attempt++
      automaticRevision++
      automaticChecked = false
      if (pending && currentSession() !== pending.session) pending = undefined
      if (requested && currentSession() !== requested.session) requested = undefined
      checkCurrentDelivery()
    }))
    ctx.effect(() => {
      const controller = new AbortController()
      void (async () => {
        for await (const frame of api.watchState(controller.signal)) {
          if (controller.signal.aborted) return
          const state = JSON.parse(frame) as AuthState
          const context = state.signedIn ? state.context?.applicationContextId : undefined
          if (context === appContext) continue
          appContext = context
          automaticRevision++
          if (requested?.snapshot && requested.context !== context) requested = undefined
          checkCurrentDelivery()
        }
      })().catch(() => {})
      return () => controller.abort()
    })
  }
  ctx.effect(() => () => { attempt++; automaticRevision++; pending = requested = undefined })
  ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'opc-app-analysis-sidebar',
    inject: sessionId => ({
      open: () => {
        if (pending?.session !== sessionId || currentSession() !== sessionId) return
        dismissAutomaticNavigation(sessionId)
        requested = pending
        pending = undefined
        try { sidebar?.openTab(workbenchKind, { params: { opcPage: 'apps' } }) }
        catch { requested = undefined }
      },
    }),
  }, OpenAnalysisSidebar)))

  const prepare = (origin: string, contextId: string, isActive: () => boolean) => {
    const sourceSession = origin === OPC_MAIN_PANEL_SESSION_ID ? currentSession() : origin
    dismissAutomaticNavigation(sourceSession ?? origin)
    const started = ++attempt
    const canNavigate = () => attempt === started && isActive() && currentSession() === sourceSession
    return (job: AppDeliveryJob, onError?: () => void) => {
      const workspace = ctx.get('uiWorkspace')
      if (!workspace || !sidebar || !canNavigate()) {
        onError?.()
        return
      }
      void (async () => {
        let current = job
        while (canNavigate()) {
          const target = current.analysisSessionId
          if (target) {
            if (target !== origin) {
              pending = { session: target, context: contextId, job: job.id }
              try { workspace.openSession(target as Parameters<typeof workspace.openSession>[0]) }
              catch {
                pending = undefined
                onError?.()
              }
            }
            return
          }
          if ((current.status !== 'analyzing' && !current.analysisChatStarting) || !api.appJob) return
          await new Promise(resolve => setTimeout(resolve, 500))
          if (!canNavigate()) return
          current = JSON.parse(await api.appJob(job.id, contextId)) as AppDeliveryJob
        }
      })().catch(() => { onError?.() })
    }
  }
  return Object.assign(prepare, {
    dismissAutomaticNavigation,
    takeRequestedJob(sessionId: string, contextId: string) {
      if (requested?.session !== sessionId || requested.context !== contextId) return
      const { job, snapshot } = requested
      requested = undefined
      return { job, snapshot }
    },
  })
}
