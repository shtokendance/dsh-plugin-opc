import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { AppDelivery } from '../src/host/app-delivery.ts'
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

test('delegated admin taking over remote draft app sets retryAppId and initial deliveryMode without local previousJobId', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-draft-takeover-'))
  try {
    const userSource = join(home, 'my-app')
    await mkdir(userSource, { recursive: true })
    await writeFile(join(userSource, 'server.js'), 'console.log(1)\n', 'utf8')
    const appUrl = 'http://xingzheng.apps.opc.test'
    const { delivery, expected } = createTestDelivery(home, appUrl, async (path) => {
      if (path === '/xingzheng') {
        return {
          id: 'draft-app-uuid-1',
          slug: 'xingzheng',
          name: '行政系统',
          app_url: appUrl,
          status: 'draft',
          current_version: 0,
          can_manage: true,
        }
      }
      return {}
    })

    const created = await delivery.create({
      name: '行政系统',
      slug: 'xingzheng',
      source: userSource,
      upgrade: true,
    }, 's-admin-2', expected)

    assert.equal(created.status, 'draft')
    assert.equal(created.retryAppId, 'draft-app-uuid-1')
    assert.equal(created.deliveryMode, 'initial')
    assert.equal(created.versionNote, '重新部署')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('AppsPanel does not render completed or historical delivery banners above the app list', async () => {
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  const src = await readFile(fileURLToPath(new URL('../src/client/AppsPanel.tsx', import.meta.url)), 'utf8')
  assert.equal(src.includes('linkedHistory'), false)
  assert.equal(src.includes('apps.historicalDelivery'), false)
  assert.equal(src.includes('apps.deliveryCompleted'), false)
})
