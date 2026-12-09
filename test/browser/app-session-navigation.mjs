import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('opening a conversation follows only its active application delivery', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'jsx', contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { Panel } from './src/client/Panel.tsx'
      import { registerAnalysisNavigation } from './src/client/app-analysis-navigation.tsx'
      const session = name => 'session-abcdef01-2345-6789-abcd-' + {
        analyzing: '000000000001', upgrading: '000000000002', failed: '000000000003',
        replaced: '000000000004', verified: '000000000005', ready: '000000000006',
        ordinary: '000000000007', delayed: '000000000008', waiting: '000000000009',
        cancelled: '000000000010', terminalReceipt: '000000000011',
        firstRepair: '000000000012', upgradeRepair: '000000000013', decision: '000000000014',
      }[name]
      const jobs = Object.fromEntries(Object.entries({
        analyzing: { status: 'analyzing', analysisChatActive: true },
        upgrading: { status: 'building', upgrade: true, published: true, version: 2 },
        failed: { status: 'failed', failureStage: 'analysis' },
        replaced: { status: 'analyzing', superseded: true },
        verified: { status: 'verified', version: 2 },
        ready: { status: 'ready' },
        waiting: { status: 'awaiting_page_verification', version: 2 },
        cancelled: { status: 'cancelled' },
        terminalReceipt: { status: 'building', deploymentProgress: { phase: 'succeeded' } },
        firstRepair: { status: 'analyzing', analysis_mode: 'repair', analysisChatActive: true, published: true,
          requestId: 'first-attempt', deploymentProgress: { phase: 'failed', failure_kind: 'startup', retry_safe: true } },
        upgradeRepair: { status: 'analyzing', analysis_mode: 'repair', analysisChatActive: true, upgrade: true, published: true,
          requestId: 'upgrade-attempt', deploymentProgress: { phase: 'restored', retry_safe: true } },
        delayed: { status: 'analyzing', analysisChatActive: true },
        decision: { status: 'review', upgrade: true, proposal: { summary: '核对配置', unresolved: ['请选择运行配置'] } },
      }).map(([name, job]) => [name, {
        id: name, name, slug: ['upgrading', 'decision'].includes(name) ? 'existing-app' : name,
        analysisSessionId: session(name), events: [], url: 'https://fixture.example.test', ...job,
      }]))
      const state = { signedIn: true, loginInProgress: false, context: {
        contextId: 'ctx', applicationContextId: 'app-ctx', subject: 'alice', tenant: 'one', spaces: ['one'],
      } }
      window.opened = []
      window.openedSessions = []
      window.rejectSessionOpen = false
      window.lookups = []
      window.lookupsFinished = []
      window.overrides = {}
      const listeners = new Set()
      let name = 'ordinary', tab = undefined, expanded = false, requestedPage, revision = 0
      let standalone = false, showDecision = false, headerSlot
      const root = createRoot(document.getElementById('app'))
      const getJob = id => ({ ...jobs[id], ...window.overrides[id] })
      const api = {
        async *watchState() { yield JSON.stringify(state) },
        appJobByAnalysisSession: async id => {
          const target = Object.keys(jobs).find(key => session(key) === id)
          window.lookups.push(id)
          if (target === 'delayed') await new Promise(resolve => { window.releaseLookup = resolve })
          window.lookupsFinished.push(id)
          return JSON.stringify(target ? getJob(target) : null)
        },
        appJob: async id => JSON.stringify(getJob(id)),
        appCatalog: async () => JSON.stringify({ apps: [{
          slug: 'existing-app', name: '旧版在线', status: 'running', current_version: 1,
          app_url: 'https://fixture.example.test', can_manage: true,
        }] }),
        appList: async () => JSON.stringify(showDecision ? [getJob('decision')] : []),
        appResources: async () => '{"resources":[]}',
        appModels: async () => '[]',
        appLogs: async () => '{}',
        appVerify: async id => JSON.stringify(getJob(id)),
        listKnowledgeBases: async () => '[]',
      }
      const sidebar = {
        mounted: { getSnapshot: () => name ? session(name) : undefined, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } },
        active: () => tab ? { id: tab } : undefined,
        isExpanded: () => expanded,
        openTab: (kind, options) => {
          window.opened.push([name, kind])
          tab = 'workbench'; expanded = true; requestedPage = options.params.opcPage; revision++
          render()
        },
      }
      const workspace = {
        openSession: id => {
          window.openedSessions.push(id)
          if (window.rejectSessionOpen) throw new Error('fixture cannot open session')
          window.selectConversation(Object.keys(jobs).find(key => session(key) === id))
        },
      }
      const ctx = {
        get: key => key === 'sidebarRight' ? sidebar : key === 'uiWorkspace' ? workspace : undefined,
        effect: callback => callback(),
        slots: {
          inject: (_name, install) => install(),
          register: (options, Component) => { headerSlot = { inject: options.inject, Component } },
        },
      }
      const prepareAnalysisNavigation = registerAnalysisNavigation(ctx, api)
      const render = () => {
        const Header = headerSlot?.Component
        root.render(<>
          {!standalone && name && Header && <Header key={name} {...headerSlot.inject(session(name))} />}
          <Panel key={standalone ? 'main' : name} api={api}
            sessionId={standalone ? 'opc-main-panel' : session(name)}
            requestedPage={standalone ? 'apps' : requestedPage} navigationRevision={revision}
            visible={standalone || (expanded && tab === 'workbench')} prepareAnalysisNavigation={prepareAnalysisNavigation} />
        </>)
      }
      window.selectConversation = (next, pane) => {
        standalone = false
        name = next; tab = pane; expanded = Boolean(pane); requestedPage = undefined
        for (const listener of listeners) listener()
        render()
      }
      window.selectWorkbench = mounted => {
        standalone = true; showDecision = true
        name = mounted; tab = undefined; expanded = false
        for (const listener of listeners) listener()
        render()
      }
      window.selectRightTab = next => { tab = next; expanded = true; render() }
      window.session = session
      render()
    ` },
    bundle: true, write: false, loader: { '.png': 'dataurl', '.woff2': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1120, height: 900 } })
  await page.setContent('<main id="app"></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const select = (name, pane) => page.evaluate(([name, pane]) => window.selectConversation(name, pane), [name, pane])
  const opened = () => page.evaluate(() => window.opened)
  const step = page.locator('[aria-current=step]')
  const afterLookup = async name => {
    await page.waitForFunction(name => window.lookupsFinished.includes(window.session(name)), name, { timeout: 2500 })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }

  await t.test('an active analysis opens step 2 and updates from paused to resumed without reclaiming the list', async () => {
    await select('analyzing')
    await page.locator('.oa-review-shell').waitFor({ timeout: 2500 })
    assert.match(await step.textContent(), /与 AI 改造应用/)
    await page.getByRole('heading', { name: 'AI 正在检查和改造' }).waitFor()
    await page.evaluate(() => { window.overrides.analyzing = {
      status: 'failed', analysisChatActive: false, error: '已停止 AI 分析，原源码和已有回答已保留。',
    } })
    const paused = page.getByRole('dialog').filter({ hasText: '已停止 AI 分析' })
    await paused.getByRole('button', { name: '关闭', exact: true }).first().click()
    await page.getByRole('heading', { name: '应用准备暂停' }).waitFor()
    await page.evaluate(() => { delete window.overrides.analyzing })
    await page.getByRole('heading', { name: 'AI 正在检查和改造' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '让 AI 继续准备' }).count(), 0)
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    await page.getByRole('heading', { name: '应用中心' }).waitFor()
    await page.locator('.opc-header-bar').getByRole('button', { name: '刷新', exact: true }).click()
    await page.getByRole('heading', { name: '应用中心' }).waitFor()
    assert.deepEqual(await opened(), [['analyzing', 'opc-workbench']])
  })

  await t.test('an upgrade opens step 4 while its previous version is online', async () => {
    await select('upgrading', 'workbench')
    await step.waitFor({ timeout: 2500 })
    assert.match(await step.textContent(), /部署与使用/)
    assert.deepEqual((await opened()).at(-1), ['upgrading', 'opc-workbench'])
  })

  await t.test('returning to an active repair restores AI preparation instead of the previous deployment receipt', async () => {
    for (const name of ['firstRepair', 'upgradeRepair']) {
      await select(name, 'workbench')
      await step.waitFor({ timeout: 2500 })
      await select('ordinary', 'workbench')
      await step.waitFor({ state: 'hidden', timeout: 2500 })
      await select(name, 'workbench')
      await step.waitFor({ timeout: 2500 })
      assert.match(await step.textContent(), /与 AI 改造应用/, name)
      assert.equal(await page.getByRole('button', { name: '本次部署日志', exact: true }).count(), 0)
    }
  })

  await t.test('a repaired bundle finished while away opens its pending review', async () => {
    await select('ordinary', 'workbench')
    await step.waitFor({ state: 'hidden', timeout: 2500 })
    await page.evaluate(() => { window.overrides.upgradeRepair = {
      status: 'ready', published: false, analysisChatActive: false, requestId: 'new-attempt', deploymentReviewPending: true,
    } })
    await select('upgradeRepair', 'workbench')
    await step.waitFor({ timeout: 2500 })
    assert.match(await step.textContent(), /与 AI 改造应用/)
    assert.equal(await page.getByRole('button', { name: '本次部署日志', exact: true }).count(), 0)
  })

  await t.test('completed, historical, paused and unrelated conversations keep the current page', async () => {
    const previous = await opened()
    for (const name of ['verified', 'replaced', 'failed', 'cancelled', 'ready', 'waiting', 'terminalReceipt', 'ordinary']) {
      await select(name, 'workbench')
      await afterLookup(name)
      assert.equal(await step.count(), 0)
      assert.deepEqual(await opened(), previous)
    }
  })

  await t.test('a delayed lookup respects a newer conversation or a manual right-tab change', async () => {
    const previous = await opened()
    await select('delayed', 'workbench')
    await page.waitForFunction(() => Boolean(window.releaseLookup))
    await select('ordinary', 'workbench')
    await page.evaluate(() => { window.releaseLookup(); window.releaseLookup = undefined })
    await afterLookup('delayed')
    assert.deepEqual(await opened(), previous)

    await select('delayed', 'workbench')
    await page.waitForFunction(() => Boolean(window.releaseLookup))
    await page.evaluate(() => {
      window.selectRightTab('other')
      window.releaseLookup()
      window.releaseLookup = undefined
    })
    await afterLookup('delayed')
    assert.deepEqual(await opened(), previous)
  })

  await t.test('opening the analysis chat from the standalone workbench restores the same deployment', async () => {
    for (const mounted of ['ordinary', null, 'decision']) {
      await page.evaluate(mounted => { window.openedSessions = []; window.selectWorkbench(mounted) }, mounted)
      await page.getByRole('button', { name: '继续办理', exact: true }).click()
      await page.getByRole('button', { name: '打开左侧分析会话', exact: true }).click()
      await page.waitForFunction(() => window.openedSessions.includes(window.session('decision')), undefined, { timeout: 2000 })
      await page.getByText('请选择运行配置').waitFor({ timeout: 2500 })
      assert.match(await step.textContent(), /与 AI 改造应用/)
      assert.equal(await page.getByRole('button', { name: '打开左侧分析会话', exact: true }).count(), 0)
      assert.deepEqual((await opened()).at(-1), ['decision', 'opc-workbench'])
    }
  })

  await t.test('failure to open the analysis chat gives feedback and keeps the task in view', async () => {
    await page.evaluate(() => { window.rejectSessionOpen = true; window.selectWorkbench('ordinary') })
    await page.getByRole('button', { name: '继续办理', exact: true }).click()
    await page.getByRole('button', { name: '打开左侧分析会话', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '无法打开左侧分析会话' }).waitFor({ timeout: 2500 })
    assert.match(await step.textContent(), /与 AI 改造应用/)
  })

})
