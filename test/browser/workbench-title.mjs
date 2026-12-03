import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('the configured name updates the sidebar, tab, and workbench headings', async t => {
  const bundle = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../..', import.meta.url)),
      loader: 'jsx',
      contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { apply } from './src/client/index.tsx'
        import { WorkbenchNavigation, WorkbenchHome } from './src/client/Workbench.tsx'
        import { setWorkbenchName } from './src/client/workbench-name.ts'

        const ok = value => ({ ok: true, value: JSON.stringify(value) })
        let load
        const config = new Promise(resolve => { load = resolve })
        const tab = createRoot(document.querySelector('#tab'))
        const ctx = {
          get: () => undefined,
          inject: () => {},
          effect: setup => setup(),
          plugin: extension => extension.apply(ctx),
          remote: { $mount: async () => () => {}, opc: { opcConfigGet: () => config } },
          sidebarRightTabs: { register: () => () => {} },
          slots: {
            inject: (_name, setup) => setup(),
            register: (options, Component) => {
              const sidebar = document.querySelector('#sidebar')
              if (options.name === 'sidebar.panellist') {
                sidebar.textContent = typeof options.label === 'function' ? options.label() : options.label
                return () => { sidebar.textContent = '' }
              }
              if (options.name === 'sidebar.right.pane.tab.title') tab.render(<Component />)
              return () => {}
            },
          },
        }
        createRoot(document.querySelector('#panel')).render(
          <><WorkbenchNavigation kind="home" onSelect={() => {}} /><WorkbenchHome onSelect={() => {}} /></>
        )
        window.loadTitle = title => load(ok({ workbench_name: title }))
        window.updateTitle = setWorkbenchName
        await apply(ctx)
      `,
    },
    bundle: true,
    write: false,
    format: 'esm',
    loader: { '.png': 'dataurl', '.woff2': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3000)
  await page.setContent('<div id="sidebar"></div><div id="tab"></div><div id="panel"></div>')
  await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0].text })
  const expectTitles = async name => {
    for (const selector of ['#sidebar', '#tab', '.brand-title', '.opc-home-intro h2']) {
      await page.locator(selector).filter({ hasText: name }).waitFor()
    }
  }
  await expectTitles('本来工作台')
  await page.evaluate(() => window.loadTitle('星辰工作台'))
  await expectTitles('星辰工作台')
  await page.evaluate(() => window.updateTitle('企业工作台'))
  await expectTitles('企业工作台')
  await page.evaluate(() => window.updateTitle(''))
  await expectTitles('本来工作台')
})
