import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('the mention picker offers authorized MCP services under their own heading', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), contents: `
      import { registerMentions } from './src/client/mentions.ts'
      const sources = []
      const state = { signedIn: true, knowledgeMentionScopeVersion: 1,
        context: { contextId: '0123456789abcdef0123456789abcdef', tenant: 'a', spaces: ['a', 'b'] } }
      const api = {
        state: async () => JSON.stringify(state),
        listKnowledgeBases: async () => JSON.stringify([{ name: '研发知识库', tenant_id: 'a', knowledge_base_id: 'kb-a' }]),
        listMcpServices: async () => JSON.stringify({ data: { services: [
          { name: 'Hologres', service_id: 'holo-1', tenant_id: 'b', tenant_name: '产品空间' },
          { name: '隐藏服务', service_id: 'private', tenant_id: 'hidden' },
        ] } }),
      }
      registerMentions({ get: () => ({ registerSource: source => sources.push(source) }), effect: fn => fn() }, api)
      const input = document.querySelector('input')
      const menu = document.querySelector('[role=listbox]')
      input.addEventListener('input', async () => {
        menu.replaceChildren()
        const query = input.value.slice(1)
        const signal = new AbortController().signal
        for (const source of sources.filter(item => item.trigger === '@')) {
          const candidates = await source.candidates({}, { query, signal, quoted: false })
          if (!candidates.length) continue
          const heading = document.createElement('h2')
          heading.textContent = candidates[0].section
          menu.append(heading)
          for (const candidate of candidates) {
            const button = document.createElement('button')
            button.setAttribute('role', 'option')
            button.textContent = candidate.label
            button.onclick = async () => {
              const picked = await source.onPick({ candidate })
              input.value = '@' + picked.insert.label
              window.sentText = await source.codec.serialize(picked.insert.ref, signal)
              menu.replaceChildren()
            }
            menu.append(button)
          }
        }
        window.renderedQuery = query
      })
    ` },
    bundle: true, write: false, loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<input aria-label="聊天输入"><div role="listbox"></div>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const input = page.getByRole('textbox', { name: '聊天输入' })
  await input.fill('@')
  await page.waitForFunction(() => window.renderedQuery === '')
  await page.getByRole('heading', { name: /知识库/ }).waitFor()
  await page.getByRole('heading', { name: 'OPC MCP' }).waitFor()
  assert.equal(await page.getByRole('option', { name: '隐藏服务' }).count(), 0)
  await input.fill('@Holo')
  await page.waitForFunction(() => window.renderedQuery === 'Holo')
  await page.getByRole('option', { name: 'Hologres（产品空间）' }).click()
  await page.waitForFunction(() => Boolean(window.sentText))
  assert.equal(await input.inputValue(), '@Hologres（产品空间）')
  assert.match(await page.evaluate(() => window.sentText), /\[OPC MCP\]\(opc-mcp:0123456789abcdef0123456789abcdef\/b\/holo-1\)/)
})
