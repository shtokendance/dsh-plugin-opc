import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { AppDelivery, type AppDocument } from '../src/host/app-delivery.ts'
import { isMissingSessionResumeError } from '../src/host/analysis-budget.ts'
import { ContextStore, identityHash } from '../src/host/context.ts'
import type { OpcCore } from '../src/host/core.ts'

function createTestDelivery(home: string, appUrl: string, platformOverride?: (path: string, opts?: any) => Promise<any>) {
  const contexts = new ContextStore()
  contexts.replace({
    issuer: 'https://example.test',
    subject: 'user-1',
    tenant: 'tenant-1',
    spaces: ['space-1'],
    generation: 1,
  })
  const expected = contexts.applicationContextId!
  const emitter = new EventEmitter()
  const core = Object.assign(emitter, {
    auth: {
      contexts,
      http: {
        base: new URL('http://platform.opc.test'),
        async fetch() {
          throw new Error('unexpected http.fetch')
        },
      },
    },
  }) as unknown as OpcCore
  const creds = new Map<string, Record<string, string>>()
  const delivery = new AppDelivery(core, home, {
    async read(id) { return { ...(creds.get(id) ?? {}) } },
    async write(id, values) { creds.set(id, { ...values }) },
  })
  ;(delivery as any).platform = async (path: string, _contextId?: string, opts?: any) => {
    if (platformOverride) return platformOverride(path, opts)
    if (path.includes('check-slug')) return { available: true, app_url: appUrl }
    return {}
  }
  return { delivery, expected, scopeDir: join(home, 'opc', 'apps', identityHash(contexts.captureApplication(expected).context)) }
}

function makeProposal(url: string): AppDocument {
  return {
    summary: '适配容器监听地址并补齐 Dockerfile',
    changes: [
      { id: 'docker', path: 'Dockerfile', reason: '新增容器构建文件', content: 'FROM node:20-alpine\nCOPY server.js /app/server.js\nCMD ["node", "/app/server.js"]\n' },
    ],
    unresolved: [],
    contract: {
      schema_version: 1,
      slug: 'guard-app',
      name: '测试应用',
      description: '测试修复会话复用与启动崩溃拦截',
      base_url: url,
      runtime: { language: 'node', version: '20', port: 8080 },
      build_context: ['Dockerfile', 'server.js'],
      health: { path: '/healthz', status: 200, json_contains: { ok: true } },
      configs: [],
      resources: [],
      storage_mounts: [],
      pages: [],
      apis: [
        {
          id: 'ping',
          method: 'GET',
          path: '/api/ping',
          purpose: '探测服务',
          evidence: ['server.js:1'],
          parameters: [],
          request_body: null,
          responses: { '200': { description: 'ok' } },
          auth: { type: 'none' },
          effect: 'read',
          confirmation_required: false,
        },
      ],
      verification: { cases: [{ operation: 'ping', json_contains: { ok: true } }] },
      unresolved: [],
    },
  }
}

test('1. AppDelivery.create with reusePreviousSession inherits previous analysisSessionId', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-reuse-create-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    await writeFile(join(userSource, 'server.js'), 'console.log(1)\n', 'utf8')
    const appUrl = 'http://guard-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl, async (path) => {
      if (path.includes('check-slug')) return { available: true, app_url: appUrl }
      if (path === '/guard-app') return { slug: 'guard-app', app_url: appUrl, can_manage: true, current_version: 1 }
      return {}
    })

    const prev = await delivery.create({ name: '测试应用', slug: 'guard-app', source: userSource }, 's-origin', expected)
    const prevJobPath = join(scopeDir, prev.id, 'job.json')
    const prevDoc = JSON.parse(await (await import('node:fs/promises')).readFile(prevJobPath, 'utf8'))
    prevDoc.analysisSessionId = 'deploy-session-123'
    prevDoc.analysisSessions = ['deploy-session-123']
    await writeFile(prevJobPath, JSON.stringify(prevDoc, null, 2), 'utf8')

    const repaired = await delivery.create({
      name: '测试应用',
      slug: 'guard-app',
      source: userSource,
      upgrade: true,
      previousJobId: prev.id,
      keepCurrentSession: false,
      reusePreviousSession: true,
    }, 's-ui', expected)

    assert.equal(repaired.analysisSessionId, 'deploy-session-123')
    const repairedDoc = JSON.parse(await (await import('node:fs/promises')).readFile(join(scopeDir, repaired.id, 'job.json'), 'utf8'))
    assert.deepEqual(repairedDoc.analysisSessions, ['deploy-session-123'])
    assert.equal(Boolean(repairedDoc.keepCurrentSession), false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('2. startAnalysis in repair mode preserves analysisSessionId even when sessionPaused or idle', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-reuse-repair-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    await writeFile(join(userSource, 'server.js'), 'console.log(1)\n', 'utf8')
    const appUrl = 'http://guard-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl, async (path) => {
      if (path.includes('check-slug')) return { available: true, app_url: appUrl }
      if (path === '/guard-app') return { slug: 'guard-app', app_url: appUrl, can_manage: true, current_version: 1 }
      return {}
    })

    const created = await delivery.create({ name: '测试应用', slug: 'guard-app', source: userSource }, 's-origin', expected)
    const jobPath = join(scopeDir, created.id, 'job.json')
    const doc = JSON.parse(await (await import('node:fs/promises')).readFile(jobPath, 'utf8'))
    doc.status = 'failed'
    doc.failureStage = 'deployment'
    doc.analysisSessionId = 'deploy-session-456'
    doc.analysisSessions = ['deploy-session-456']
    doc.sessionPaused = true
    doc.activityAt = Date.now() - 86_400_000
    await writeFile(jobPath, JSON.stringify(doc, null, 2), 'utf8')

    let seenSessionId: string | undefined
    delivery.analyze = async (job) => {
      seenSessionId = job.analysisSessionId
    }
    const updated = await delivery.startAnalysis(created.id, 'fix startup', expected, 's-ui', { mode: 'repair' })
    assert.equal(updated.analysisSessionId, 'deploy-session-456')
    assert.equal(seenSessionId, 'deploy-session-456')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('3. isMissingSessionResumeError matches missing-session/cwd errors and rejects unrelated errors', () => {
  assert.equal(isMissingSessionResumeError(new Error('working-directory: directory does not exist')), true)
  assert.equal(isMissingSessionResumeError(new Error('ENOENT: no such file or directory')), true)
  assert.equal(isMissingSessionResumeError(new Error('session not found: abc')), true)
  assert.equal(isMissingSessionResumeError(new Error('network timeout')), false)
  assert.equal(isMissingSessionResumeError(new Error('model unavailable')), false)
})

test('4. domain deployment verification fails instead of marking verified when runtime logs show startup crash', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-startup-crash-guard-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    await writeFile(join(userSource, 'server.js'), 'console.log(1)\n', 'utf8')
    const appUrl = 'http://guard-app.apps.opc.test'
    const crashLogs = [
      '2026-12-03T07:47:47.750+08:00 INFO 1 --- [main] o.s.b.w.e.tomcat.GracefulShutdown : Commencing graceful shutdown. Waiting for active requests to complete',
      '2026-12-03T07:47:47.753+08:00 INFO 1 --- [tomcat-shutdown] o.s.b.w.e.tomcat.GracefulShutdown : Graceful shutdown complete',
      '2026-12-03T07:47:47.781+08:00 INFO 1 --- [main] com.zaxxer.hikari.HikariDataSource : hr-pool - Shutdown completed.',
    ].join('\n')

    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl, async (path, opts) => {
      if (path.includes('check-slug')) return { available: true, app_url: appUrl }
      if (path === '/deliveries') {
        const { createHash } = await import('node:crypto')
        const sha = async (field: string) => createHash('sha256').update(Buffer.from(await (opts.form.get(field) as Blob).arrayBuffer())).digest('hex')
        const rev = String(opts?.form?.get?.('revision') || 'a'.repeat(32))
        return {
          revision: rev,
          slug: 'guard-app',
          delivery_plan_sha256: await sha('delivery_plan'),
          app_tar_sha256: await sha('app_tar'),
          skill_zip_sha256: await sha('skill_zip'),
        }
      }
      if (path.includes('/requests/')) {
        return {
          request_id: 'req-1',
          slug: 'guard-app',
          status: 'running',
          version: 2,
          is_active: true,
          published_version: 2,
          app_url: appUrl,
          delivery_plan_sha256: lastHashes['delivery.json'],
          app_tar_sha256: lastHashes['app.tar'],
          skill_zip_sha256: lastHashes['skill.zip'],
          runtime_logs: crashLogs,
          startup_check: {
            target_running: true,
            domain_reachable: true,
            active_version: 2,
            active_version_running: true,
          },
          progress: { phase: 'succeeded', retry_safe: true },
        }
      }
      if (path === '/guard-app/logs') {
        return { runtime_logs: crashLogs }
      }
      if (path === '/guard-app') {
        return {
          slug: 'guard-app',
          app_url: appUrl,
          status: 'running',
          current_version: 2,
          build_log: [
            `[Artifact] app.tar:${lastHashes['app.tar']}`,
            `[Artifact] skill.zip:${lastHashes['skill.zip']}`,
            `[Artifact] delivery.json:${lastHashes['delivery.json']}`,
            '',
          ].join('\n'),
        }
      }
      return {}
    })
    let lastHashes: Record<string, string> = {}

    const created = await delivery.create({ name: '测试应用', slug: 'guard-app', source: userSource }, 's1', expected)
    const jobPath = join(scopeDir, created.id, 'job.json')
    const proposal = makeProposal(appUrl)
    const prepared = await (async () => {
      let resolveAnalyze!: (err?: unknown) => void
      const analyzeFinished = new Promise<void>((ok, err) => { resolveAnalyze = e => (e ? err(e) : ok()) })
      delivery.analyze = async (job, root, _fb, signal) => {
        try {
          await delivery.submit(job, root, proposal, signal)
          resolveAnalyze()
        } catch (e) {
          resolveAnalyze(e)
          throw e
        }
      }
      await delivery.startAnalysis(created.id, '', expected, 's1')
      await analyzeFinished
      await new Promise(r => setTimeout(r, 20))
      const rev = await delivery.getJob(created.id, expected)
      const jobDoc = JSON.parse(await (await import('node:fs/promises')).readFile(jobPath, 'utf8'))
      lastHashes = jobDoc.hashes ?? {}
      return delivery.prepare(created.id, rev.proposalHash!, expected)
    })()

    const doc = JSON.parse(await (await import('node:fs/promises')).readFile(jobPath, 'utf8'))
    lastHashes = doc.hashes
    doc.proposal.delivery_format = 1
    doc.deploymentCheck = 'domain'
    doc.archivedRevision = prepared.archivedRevision
    doc.requestId = 'req-1'
    doc.status = 'verifying'
    await writeFile(jobPath, JSON.stringify(doc, null, 2), 'utf8')

    const verified = await delivery.verify(created.id, expected, { checkStartup: true })
    assert.equal(verified.status, 'failed')
    assert.equal(verified.failureStage, 'deployment')
    assert.match(String(verified.error), /GracefulShutdown|启动或运行异常/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('5. verified job with succeeded deploymentProgress does not block keepCurrentSession in the same chat', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-verified-session-free-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    await writeFile(join(userSource, 'server.js'), 'console.log(1)\n', 'utf8')
    const appUrl = 'http://guard-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl, async (path) => {
      if (path.includes('check-slug')) return { available: true, app_url: appUrl }
      if (path === '/guard-app') return { slug: 'guard-app', app_url: appUrl, can_manage: true, current_version: 2 }
      return {}
    })

    const convId = '11111111-1111-4111-8111-111111111111'
    const initial = await delivery.create({
      name: '测试应用',
      slug: 'guard-app',
      source: userSource,
      keepCurrentSession: true,
    }, convId, expected)
    const initialPath = join(scopeDir, initial.id, 'job.json')
    const initialDoc = JSON.parse(await (await import('node:fs/promises')).readFile(initialPath, 'utf8'))
    initialDoc.status = 'verified'
    initialDoc.published = true
    initialDoc.keepCurrentSession = true
    initialDoc.analysisSessionId = convId
    initialDoc.analysisSessions = [convId]
    initialDoc.deploymentProgress = { phase: 'succeeded', retry_safe: false }
    await writeFile(initialPath, JSON.stringify(initialDoc, null, 2), 'utf8')

    const nextInSameSession = await delivery.create({
      name: '测试应用',
      slug: 'guard-app',
      source: userSource,
      upgrade: true,
      keepCurrentSession: true,
    }, convId, expected)
    assert.equal(nextInSameSession.status, 'draft')
    assert.equal(nextInSameSession.analysisSessionId, convId)

    const nextPath = join(scopeDir, nextInSameSession.id, 'job.json')
    const nextDoc = JSON.parse(await (await import('node:fs/promises')).readFile(nextPath, 'utf8'))
    nextDoc.status = 'failed'
    nextDoc.failureStage = 'deployment'
    nextDoc.deploymentProgress = { phase: 'building', retry_safe: false }
    await writeFile(nextPath, JSON.stringify(nextDoc, null, 2), 'utf8')

    await assert.rejects(
      delivery.create({
        name: '测试应用',
        slug: 'guard-app',
        source: userSource,
        upgrade: true,
        keepCurrentSession: true,
      }, convId, expected),
      /SESSION_CONFLICT/,
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

