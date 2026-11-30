import { useEffect } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { AppDeliveryJob, OpcApi } from './api.ts'
import { workbenchKind } from './Workbench.tsx'

export interface PrepareAnalysisNavigation {
  (origin: string, contextId: string, isActive: () => boolean): (job: AppDeliveryJob) => void
  takeRequestedJob(sessionId: string, contextId: string): string | undefined
}

function OpenAnalysisSidebar({ open }: { open: () => void }) {
  useEffect(() => { open() }, [open])
  return null
}

export function registerAnalysisNavigation(ctx: Context, api: OpcApi): PrepareAnalysisNavigation {
  let attempt = 0
  let pending: { session: string; context: string; job: string } | undefined
  let requested: typeof pending
  const sidebar = ctx.get('sidebarRight')
  const currentSession = () => sidebar?.mounted?.getSnapshot()

  if (sidebar?.mounted) {
    ctx.effect(() => sidebar.mounted.subscribe(() => {
      attempt++
      if (pending && currentSession() !== pending.session) pending = undefined
      if (requested && currentSession() !== requested.session) requested = undefined
    }))
  }
  ctx.effect(() => () => { attempt++; pending = requested = undefined })
  ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'opc-app-analysis-sidebar',
    inject: sessionId => ({
      open: () => {
        if (pending?.session !== sessionId || currentSession() !== sessionId) return
        requested = pending
        pending = undefined
        try { sidebar?.openTab(workbenchKind, { params: { opcPage: 'apps' } }) }
        catch { requested = undefined }
      },
    }),
  }, OpenAnalysisSidebar)))

  const prepare = (origin: string, contextId: string, isActive: () => boolean) => {
    const started = ++attempt
    const canNavigate = () => attempt === started && isActive() && currentSession() === origin
    return (job: AppDeliveryJob) => {
      const workspace = ctx.get('uiWorkspace')
      if (!workspace || !sidebar || !canNavigate()) return
      void (async () => {
        let current = job
        while (canNavigate()) {
          const target = current.analysisSessionId
          if (target) {
            if (target !== origin) {
              pending = { session: target, context: contextId, job: job.id }
              try { workspace.openSession(target as Parameters<typeof workspace.openSession>[0]) }
              catch { pending = undefined }
            }
            return
          }
          if ((current.status !== 'analyzing' && !current.analysisChatStarting) || !api.appJob) return
          await new Promise(resolve => setTimeout(resolve, 500))
          if (!canNavigate()) return
          current = JSON.parse(await api.appJob(job.id, contextId)) as AppDeliveryJob
        }
      })().catch(() => {
        // The task remains accessible from the applications list if navigation fails.
      })
    }
  }
  return Object.assign(prepare, {
    takeRequestedJob(sessionId: string, contextId: string) {
      if (requested?.session !== sessionId || requested.context !== contextId) return
      const { job } = requested
      requested = undefined
      return job
    },
  })
}
