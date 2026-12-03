import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OpcConfigStore } from '../src/host/opc-config.ts'

test('OpcConfigStore falls back to the configured app domain after clearing or resetting a local override', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-cfg-domain-'))
  try {
    const initial = { appDomainRoot: 'apps.customer.example' }
    const store = new OpcConfigStore(home, initial)
    assert.equal(store.getPayload().default_app_domain_root, initial.appDomainRoot)
    assert.equal(store.getPayload().effective_app_domain_root, initial.appDomainRoot)

    await store.update({ app_default_port: 3000 })
    const upgraded = new OpcConfigStore(home, { appDomainRoot: 'apps.new.example' })
    upgraded.loadSync()
    assert.equal(upgraded.getPayload().effective_app_domain_root, 'apps.new.example')

    await store.update({ app_domain_root: 'apps.team.example' })
    assert.equal(store.getPayload().effective_app_domain_root, 'apps.team.example')
    await store.update({ app_domain_root: '' })
    assert.equal(store.getPayload().effective_app_domain_root, initial.appDomainRoot)
    const reloaded = new OpcConfigStore(home, initial)
    reloaded.loadSync()
    assert.equal(reloaded.getPayload().effective_app_domain_root, initial.appDomainRoot)

    await reloaded.update({ app_domain_root: 'apps.team.example' })
    assert.equal((await reloaded.reset()).config.effective_app_domain_root, initial.appDomainRoot)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
