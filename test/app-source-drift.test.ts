import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { AppDelivery, worker, type AppDocument } from '../src/host/app-delivery.ts'
import { ContextStore, identityHash } from '../src/host/context.ts'
import type { OpcCore } from '../src/host/core.ts'

function createTestDelivery(home: string, appUrl: string) {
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
  ;(delivery as any).platform = async (path: string) => {
    if (path.includes('check-slug')) return { available: true, app_url: appUrl }
    return {}
  }
  return { delivery, expected, scopeDir: join(home, 'opc', 'apps', identityHash(contexts.captureApplication(expected).context)) }
}

function makeProposal(url: string, serverContent: string, dockerfileContent: string): AppDocument {
  return {
    summary: '适配容器监听地址并补齐 Dockerfile',
    changes: [
      { id: 'server', path: 'server.js', reason: '监听 0.0.0.0', content: serverContent },
      { id: 'docker', path: 'Dockerfile', reason: '新增容器构建文件', content: dockerfileContent },
    ],
    unresolved: [],
    contract: {
      schema_version: 1,
      slug: 'drift-app',
      name: '漂移测试应用',
      description: '测试源码漂移检测与同步策略',
      base_url: url,
      runtime: { language: 'node', version: '20', port: 8080 },
      build_context: ['Dockerfile', 'server.js', 'business.js'],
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

async function runSingleAnalysis(
  delivery: AppDelivery,
  jobId: string,
  feedback: string,
  expected: string,
  proposal: AppDocument,
  options?: { mode?: 'analysis' | 'repair' | 'resume'; sourceSyncStrategy?: 'refresh' | 'snapshot_only' },
  onFeedback?: (receivedFeedback: string) => void,
) {
  let resolveAnalyze!: (err?: unknown) => void
  const analyzeFinished = new Promise<void>((resolveOk, rejectErr) => {
    resolveAnalyze = err => (err ? rejectErr(err) : resolveOk())
  })
  delivery.analyze = async (job, root, receivedFeedback, signal) => {
    try {
      onFeedback?.(receivedFeedback)
      if (job.analysisMode === 'repair' && job.failedRevision) {
        await worker({ action: 'read_failed', root, revision: job.failedRevision, path: 'Dockerfile' }, signal)
      }
      await delivery.submit(job, root, proposal, signal)
      resolveAnalyze()
    } catch (err) {
      resolveAnalyze(err)
      throw err
    }
  }
  await delivery.startAnalysis(jobId, feedback, expected, 's1', options)
  await analyzeFinished
  await new Promise(r => setTimeout(r, 20))
  return delivery.getJob(jobId, expected)
}

test('1. post-sync baseline alignment prevents false SOURCE_CONFLICT in round 2', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-align-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1"; console.log(host);\n'
    const adaptedServer = 'const host = "0.0.0.0"; console.log(host);\n'
    const dockerfile1 = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    const dockerfile2 = 'FROM node:20-alpine\nWORKDIR /app\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)
    const jobRoot = join(scopeDir, created.id)

    const reviewed1 = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile1))
    const ready1 = await delivery.prepare(created.id, reviewed1.proposalHash!, expected)
    assert.equal(ready1.status, 'ready')

    const driftAfterSync = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(driftAfterSync.status, 'clean')
    assert.equal(driftAfterSync.changed, false)
    assert.equal(await readFile(join(jobRoot, 'review', 'source', 'server.js'), 'utf8'), adaptedServer)
    assert.equal(await readFile(join(jobRoot, 'review', 'source', 'Dockerfile'), 'utf8'), dockerfile1)

    const reviewed2 = await runSingleAnalysis(delivery, created.id, 'repair dockerfile', expected, makeProposal(appUrl, adaptedServer, dockerfile2), { mode: 'repair' })
    const ready2 = await delivery.prepare(created.id, reviewed2.proposalHash!, expected)
    assert.equal(ready2.status, 'ready')
    assert.equal(ready2.sourceSyncConflicts, undefined)
    assert.equal(await readFile(join(userSource, 'Dockerfile'), 'utf8'), dockerfile2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('2. undoSourceSync mirrors restored and removed files to review/source', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-undo-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    const adaptedServer = 'const host = "0.0.0.0";\n'
    const dockerfile = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)
    const jobRoot = join(scopeDir, created.id)

    const reviewed = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile))
    await delivery.prepare(created.id, reviewed.proposalHash!, expected)

    await delivery.undoSourceSync(created.id, expected)
    assert.equal(await readFile(join(jobRoot, 'review', 'source', 'server.js'), 'utf8'), originalServer)
    assert.equal(existsSync(join(jobRoot, 'review', 'source', 'Dockerfile')), false)

    const driftAfterUndo = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(driftAfterUndo.status, 'clean')
    assert.equal(driftAfterUndo.changed, false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('3. drift detection and refresh strategy updates review/source and passes diff summary to AI', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-refresh-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    const adaptedServer = 'const host = "0.0.0.0";\n'
    const dockerfile1 = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    const dockerfile2 = 'FROM node:20-alpine\nEXPOSE 8080\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)
    const jobRoot = join(scopeDir, created.id)

    const reviewed1 = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile1))
    await delivery.prepare(created.id, reviewed1.proposalHash!, expected)

    const updatedBusiness = 'export const v = 2;\n'
    const newFeature = 'export const feature = true;\n'
    await writeFile(join(userSource, 'business.js'), updatedBusiness, 'utf8')
    await writeFile(join(userSource, 'new-feature.js'), newFeature, 'utf8')

    const drift = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(drift.status, 'drifted')
    assert.equal(drift.changed, true)
    assert.deepEqual(drift.modified, ['business.js'])
    assert.deepEqual(drift.added, ['new-feature.js'])
    assert.equal(drift.totalChanges, 2)

    let capturedFeedback = ''
    const reviewed2 = await runSingleAnalysis(
      delivery,
      created.id,
      'fix startup',
      expected,
      makeProposal(appUrl, adaptedServer, dockerfile2),
      { mode: 'repair', sourceSyncStrategy: 'refresh' },
      fb => { capturedFeedback = fb },
    )
    assert.match(capturedFeedback, /business\.js/)
    assert.match(capturedFeedback, /new-feature\.js/)
    assert.equal(reviewed2.sourceSyncDisabled, undefined)
    assert.equal(await readFile(join(jobRoot, 'review', 'source', 'business.js'), 'utf8'), updatedBusiness)
    assert.equal(await readFile(join(jobRoot, 'review', 'source', 'new-feature.js'), 'utf8'), newFeature)

    const ready2 = await delivery.prepare(created.id, reviewed2.proposalHash!, expected)
    assert.equal(ready2.status, 'ready')
    const snapSource = join(jobRoot, ready2.revision!, 'approved', 'source')
    assert.equal(await readFile(join(snapSource, 'business.js'), 'utf8'), updatedBusiness)
    assert.equal(await readFile(join(snapSource, 'new-feature.js'), 'utf8'), newFeature)
    assert.equal(await readFile(join(userSource, 'Dockerfile'), 'utf8'), dockerfile2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('4. snapshot_only strategy locks sync_to_source false and leaves edited userSource untouched', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-snapshot-only-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    const adaptedServer = 'const host = "0.0.0.0";\n'
    const dockerfile1 = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    const dockerfile2 = 'FROM node:20-alpine\nWORKDIR /app\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)
    const jobRoot = join(scopeDir, created.id)

    const reviewed1 = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile1))
    await delivery.prepare(created.id, reviewed1.proposalHash!, expected)

    const userBusiness = 'export const v = 99;\n'
    const userServer = 'const host = "localhost";\n'
    await writeFile(join(userSource, 'business.js'), userBusiness, 'utf8')
    await writeFile(join(userSource, 'server.js'), userServer, 'utf8')

    const reviewed2 = await runSingleAnalysis(
      delivery,
      created.id,
      'fix old snapshot',
      expected,
      makeProposal(appUrl, adaptedServer, dockerfile2),
      { mode: 'repair', sourceSyncStrategy: 'snapshot_only' },
    )
    assert.equal(reviewed2.sourceSyncDisabled, true)
    assert.equal(reviewed2.pendingSourceSync, false)

    const ready2 = await delivery.prepare(created.id, reviewed2.proposalHash!, expected)
    assert.equal(ready2.status, 'ready')
    assert.equal(ready2.pendingSourceSync, false)
    assert.equal(await readFile(join(userSource, 'business.js'), 'utf8'), userBusiness)
    assert.equal(await readFile(join(userSource, 'server.js'), 'utf8'), userServer)
    assert.equal(await readFile(join(userSource, 'Dockerfile'), 'utf8'), dockerfile1)

    const snapSource = join(jobRoot, ready2.revision!, 'approved', 'source')
    assert.equal(await readFile(join(snapSource, 'business.js'), 'utf8'), 'export const v = 1;\n')
    assert.equal(await readFile(join(snapSource, 'Dockerfile'), 'utf8'), dockerfile2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('5. missing original source directory reports missing and allows snapshot_only repair', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-missing-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    const adaptedServer = 'const host = "0.0.0.0";\n'
    const dockerfile1 = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    const dockerfile2 = 'FROM node:20-alpine\nEXPOSE 8080\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)

    const reviewed1 = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile1))
    await delivery.prepare(created.id, reviewed1.proposalHash!, expected)

    await rm(userSource, { recursive: true, force: true })

    const drift = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(drift.status, 'missing')
    assert.equal(drift.sourceExists, false)

    const reviewed2 = await runSingleAnalysis(
      delivery,
      created.id,
      'repair without original dir',
      expected,
      makeProposal(appUrl, adaptedServer, dockerfile2),
      { mode: 'repair', sourceSyncStrategy: 'snapshot_only' },
    )
    const ready2 = await delivery.prepare(created.id, reviewed2.proposalHash!, expected)
    assert.equal(ready2.status, 'ready')
    assert.equal(existsSync(userSource), false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('6. Step 3 full-tree drift guard blocks bundling when non-proposal file changed and allows override', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-step3-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    const adaptedServer = 'const host = "0.0.0.0";\n'
    const dockerfile = 'FROM node:20-alpine\nCOPY . /app\nCMD ["node", "/app/server.js"]\n'
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'business.js'), 'export const v = 1;\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '漂移测试应用', slug: 'drift-app', source: userSource }, 's1', expected)

    const reviewed = await runSingleAnalysis(delivery, created.id, '', expected, makeProposal(appUrl, adaptedServer, dockerfile))
    assert.equal(reviewed.status, 'review')

    await writeFile(join(userSource, 'business.js'), 'export const v = 2;\n', 'utf8')

    const blocked = await delivery.prepare(created.id, reviewed.proposalHash!, expected)
    assert.equal(blocked.status, 'failed')
    assert.equal(blocked.failureStage, 'preparation')
    assert.equal(blocked.sourceDrift?.status, 'drifted')
    assert.ok(blocked.sourceDrift?.modified.includes('business.js'))
    assert.equal(existsSync(join(userSource, 'Dockerfile')), false)

    const allowed = await delivery.prepare(created.id, reviewed.proposalHash!, expected, { allowSourceDrift: true })
    assert.equal(allowed.status, 'ready')
    assert.equal(await readFile(join(userSource, 'Dockerfile'), 'utf8'), dockerfile)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('7. legacy job without staged_source ignores noise in baseline and auto-stages clean source when unchanged', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-drift-legacy-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(join(userSource, 'node_modules', 'dep'), { recursive: true })
    const originalServer = 'const host = "127.0.0.1";\n'
    await writeFile(join(userSource, '.gitignore'), '*.log\n', 'utf8')
    await writeFile(join(userSource, 'server.js'), originalServer, 'utf8')
    await writeFile(join(userSource, 'debug.log'), 'noisy log\n', 'utf8')
    await writeFile(join(userSource, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n', 'utf8')

    const appUrl = 'http://drift-app.apps.opc.test'
    const { delivery, expected, scopeDir } = createTestDelivery(home, appUrl)
    const created = await delivery.create({ name: '老任务升级测试', slug: 'drift-app', source: userSource }, 's1', expected)
    const jobRoot = join(scopeDir, created.id)
    const invPath = join(jobRoot, 'review', 'inventory.json')
    const inv = JSON.parse(await readFile(invPath, 'utf8'))
    delete inv.staged_source
    inv.files.push(
      { path: 'debug.log', bytes: 10, sha256: 'deadbeef' },
      { path: 'node_modules/dep/index.js', bytes: 19, sha256: 'cafebabe' },
    )
    await writeFile(invPath, JSON.stringify(inv, null, 2), 'utf8')
    await rm(join(jobRoot, 'review', 'source'), { recursive: true, force: true })

    const cleanDrift = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(cleanDrift.status, 'clean')
    assert.equal(cleanDrift.changed, false)
    assert.deepEqual(cleanDrift.removed, [])
    assert.equal(existsSync(join(jobRoot, 'review', 'source', 'server.js')), true)
    assert.equal(existsSync(join(jobRoot, 'review', 'source', 'debug.log')), false)
    assert.equal(existsSync(join(jobRoot, 'review', 'source', 'node_modules')), false)
    const upgradedInv = JSON.parse(await readFile(invPath, 'utf8'))
    assert.equal(upgradedInv.staged_source, true)

    const inv2 = JSON.parse(await readFile(invPath, 'utf8'))
    delete inv2.staged_source
    inv2.files.push({ path: 'debug.log', bytes: 10, sha256: 'deadbeef' })
    await writeFile(invPath, JSON.stringify(inv2, null, 2), 'utf8')
    await rm(join(jobRoot, 'review', 'source'), { recursive: true, force: true })
    await writeFile(join(userSource, 'server.js'), 'const host = "0.0.0.0";\n', 'utf8')

    const realDrift = await delivery.checkSourceDrift(created.id, expected)
    assert.equal(realDrift.status, 'drifted')
    assert.equal(realDrift.changed, true)
    assert.deepEqual(realDrift.modified, ['server.js'])
    assert.deepEqual(realDrift.removed, [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

