import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OpcSettingsPanel } from '../src/client/OpcSettingsPanel.tsx'

test('OpcSettingsPanel omits app domain root input and apps.example.com placeholder', () => {
  const html = renderToStaticMarkup(
    React.createElement(OpcSettingsPanel, {
      api: {} as never,
      onClose: () => {},
    }),
  )
  assert.ok(html.includes('-platform-base'))
  assert.ok(html.includes('-workbench-name'))
  assert.ok(html.includes('-default-port'))
  assert.ok(!html.includes('-domain-root'))
  assert.ok(!html.includes('apps.example.com'))
  assert.ok(!html.includes('应用内网根域名后缀'))
})
