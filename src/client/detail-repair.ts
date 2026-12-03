export function buildDetailRepairFeedback(input: {
  failure?: string
  runtimeLog?: string
  buildLog?: string
}): string {
  const parts: string[] = []
  const summary = input.failure?.trim() || '应用容器未持续运行，启动或部署异常。'
  parts.push(summary)
  const runtimeTail = input.runtimeLog?.trim().slice(-3000)
  if (runtimeTail) {
    parts.push(`最近容器运行日志：\n${runtimeTail}`)
  }
  const buildTail = input.buildLog?.trim().slice(-2000)
  if (buildTail && (!runtimeTail || buildTail !== runtimeTail)) {
    parts.push(`最近构建/部署日志：\n${buildTail}`)
  }
  parts.push('请根据以上报错与日志定位根因，最小化修复启动、依赖或配置问题，保留已确认的数据库、挂载和凭据，提交修正方案后等待用户核对发布。')
  return parts.join('\n\n')
}

export function resolveFallbackModelSelection(
  jobModel?: { provider?: string; model?: string; reasoningEffort?: string },
  modelGroups: readonly { id: string; models: readonly { id: string }[] }[] = [],
): { provider: string; model: string; reasoningEffort?: string } | undefined {
  if (jobModel?.provider && jobModel?.model) {
    return {
      provider: jobModel.provider,
      model: jobModel.model,
      ...(jobModel.reasoningEffort ? { reasoningEffort: jobModel.reasoningEffort } : {}),
    }
  }
  const group = modelGroups.find(item => item.models.length > 0)
  if (!group) return undefined
  return { provider: group.id, model: group.models[0].id }
}

export function detectRuntimeLogFailure(runtimeLog?: string): string | undefined {
  const tail = (runtimeLog ?? '').slice(-4000)
  if (!tail.trim()) return undefined
  const springCrash = /APPLICATION FAILED TO START|Error starting ApplicationContext|BeanCreationException|UnsatisfiedDependencyException|SpringApplication\.lambda\$callRunners/i.test(tail)
  const gracefulCrash = /o\.s\.b\.w\.e\.tomcat\.GracefulShutdown|Commencing graceful shutdown/i.test(tail) &&
    /Exception|Error|Shutdown completed/i.test(tail)
  const genericCrash = /Traceback \(most recent call last\):|ModuleNotFoundError:|ImportError:|SyntaxError:|Cannot find module|UnhandledPromiseRejection|EADDRINUSE|panic:|FATAL:/i.test(tail)
  if (springCrash || gracefulCrash || genericCrash) {
    return '容器运行日志检测到启动或运行异常，建议点击「让 AI 分析修复问题」排查根因。'
  }
  return undefined
}
