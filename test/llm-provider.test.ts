import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { ReasoningEffortId, ToolCallId, type GenerateOptions, type ImageBlock, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { BENLAI_PROVIDER_ID, BenlaiLlmAdapter } from '../src/host/llm-provider.ts'

test('BenlaiLlmAdapter loads KnowledgeQA models from platform-opc and streams directly to each model gateway', async t => {
  let platformAuth = ''
  let platformChatCalls = 0
  let directAuth = ''
  let directChatBody: Record<string, any> = {}

  const directGateway = createServer(async (req, res) => {
    directAuth = String(req.headers.authorization ?? '')
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      directChatBody = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const events = [
        { choices: [{ index: 0, delta: { reasoning_content: '思考中' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { content: '你好，' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { content: '世界' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"q":' } }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"abc"}' } }] }, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } },
      ]
      for (const evt of events) res.write(`data: ${JSON.stringify(evt)}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(404).end()
  })

  await new Promise<void>(resolve => directGateway.listen(0, '127.0.0.1', resolve))
  const directAddr = directGateway.address()
  assert.ok(directAddr && typeof directAddr !== 'string')
  const directBaseUrl = `http://127.0.0.1:${directAddr.port}/v1`

  const platformServer = createServer((req, res) => {
    platformAuth = String(req.headers.authorization ?? '')
    if (req.method === 'GET' && req.url === '/integration/v1/llm/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        configured: true,
        provider_name: '本来 AI',
        default_public_url: `http://127.0.0.1:${directAddr.port}`,
        models: [
          {
            id: 'm-auto',
            model_name: 'auto',
            name: 'kimi 订阅模型（首选）',
            base_url: directBaseUrl,
            api_key: 'sk-direct-auto',
            context_window: 131072,
            max_tokens: 8192,
            supports_reasoning: true,
            supports_vision: true,
          },
          {
            id: 'm-minimax',
            model_name: 'MiniMax/MiniMax-M3.1-Flash',
            name: '多模态模型（很贵）',
            base_url: directBaseUrl,
            api_key: 'sk-direct-minimax',
            supports_vision: true,
          },
        ],
      }))
      return
    }
    platformChatCalls++
    res.writeHead(500).end()
  })

  await new Promise<void>(resolve => platformServer.listen(0, '127.0.0.1', resolve))
  const platformAddr = platformServer.address()
  assert.ok(platformAddr && typeof platformAddr !== 'string')
  const platformBaseUrl = `http://127.0.0.1:${platformAddr.port}`

  try {
    const imageData = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6lK4AAAAASUVORK5CYII=', 'base64')
    const attachment = {
      attachmentId: 'sha256:fixture' as ImageBlock['attachment']['attachmentId'],
      mediaType: 'image/png',
      bytes: imageData.length,
      width: 1,
      height: 1,
    } satisfies ImageBlock['attachment']
    const readImages: ImageBlock['attachment'][] = []
    const adapter = new BenlaiLlmAdapter({
      baseUrl: () => platformBaseUrl,
      token: async () => 'platform-access-token',
      userId: () => 'emp-001',
      attachments: () => ({
        async readImage(ref) {
          readImages.push(ref)
          return { ref, data: imageData }
        },
      }),
    })

    const count = await adapter.refreshModels()
    assert.equal(count, 2)
    assert.deepEqual(adapter.providerInfo(BENLAI_PROVIDER_ID), { id: BENLAI_PROVIDER_ID, name: '本来 AI' })
    assert.equal(platformAuth, 'Bearer platform-access-token')

    const models = await adapter.listModels(BENLAI_PROVIDER_ID)
    assert.equal(models.length, 2)
    assert.equal(models[0].id, 'm-auto')
    assert.equal(models[0].name, 'kimi 订阅模型（首选）')
    assert.equal(models[1].id, 'm-minimax')
    assert.equal(models[1].name, '多模态模型（很贵）')
    assert.deepEqual(models[1].inputModalities, ['text', 'image'])

    const resolved = await adapter.resolveModel(BENLAI_PROVIDER_ID, 'm-auto')
    assert.equal(resolved.context?.contextWindow, 131072)

    const options = {
      provider: BENLAI_PROVIDER_ID,
      model: 'm-auto',
      system: 'Be helpful.',
      messages: [
        { role: 'user', content: [{ type: 'text', text: '查一下商品' }] },
      ],
      tools: [
        { name: 'lookup', description: 'Lookup item', parameters: { type: 'object', properties: { q: { type: 'string' } } } },
      ],
    } as unknown as GenerateOptions

    const streamed: StreamChunk[] = []
    for await (const chunk of adapter.stream(options)) {
      streamed.push(chunk)
    }

    assert.equal(platformChatCalls, 0)
    assert.equal(directAuth, 'Bearer sk-direct-auto')
    assert.equal(directChatBody.model, 'auto')
    assert.equal(directChatBody.user, 'emp-001')
    assert.equal(directChatBody.stream, true)

    const reasoningEnd = streamed.find(c => c.type === 'block-end' && c.block.type === 'reasoning')
    assert.ok(reasoningEnd && reasoningEnd.type === 'block-end' && reasoningEnd.block.type === 'reasoning')
    assert.equal(reasoningEnd.block.text, '思考中')

    const textEnd = streamed.find(c => c.type === 'block-end' && c.block.type === 'text')
    assert.ok(textEnd && textEnd.type === 'block-end' && textEnd.block.type === 'text')
    assert.equal(textEnd.block.text, '你好，世界')

    const toolEnd = streamed.find(c => c.type === 'block-end' && c.block.type === 'tool-call')
    assert.ok(toolEnd && toolEnd.type === 'block-end' && toolEnd.block.type === 'tool-call')
    assert.equal(toolEnd.block.name, 'lookup')
    assert.equal(toolEnd.block.arguments, '{"q":"abc"}')

    const usage = streamed.find(c => c.type === 'usage')
    assert.ok(usage && usage.type === 'usage')
    assert.equal(usage.usage.inputTokens, 12)
    assert.equal(usage.usage.outputTokens, 8)

    const finish = streamed.at(-1)
    assert.ok(finish && finish.type === 'finish')
    assert.equal(finish.reason.kind, 'tool-calls')

    const run = async (input: GenerateOptions) => {
      for await (const _ of adapter.stream(input)) {}
      return directChatBody
    }
    await t.test('sends user and tool images in multimodal content without interrupting consecutive tool results', async () => {
      const callId = ToolCallId('read-screenshot')
      const otherCallId = ToolCallId('read-metadata')
      const image: ImageBlock = { type: 'image', attachment }
      const payload = await run({
        ...options,
        system: undefined,
        messages: [
          { role: 'user', content: [image, { type: 'text', text: 'Read the screenshot' }] },
          {
            role: 'assistant',
            source: { kind: 'model', provider: BENLAI_PROVIDER_ID, model: 'm-auto' },
            content: [
              { type: 'tool-call', id: callId, name: 'read_image', arguments: '{}' },
              { type: 'tool-call', id: otherCallId, name: 'metadata', arguments: '{}' },
            ],
          },
          { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: 'Tool output' }, image] },
          { role: 'tool', toolCallId: otherCallId, content: [{ type: 'text', text: 'Metadata output' }] },
          { role: 'user', content: [{ ...image, offloaded: true }, { type: 'text', text: 'Use the last screenshot' }] },
        ],
      })
      const imagePart = { type: 'image_url', image_url: { url: `data:image/png;base64,${imageData.toString('base64')}` } }
      assert.deepEqual(payload.messages[0], {
        role: 'user', content: [imagePart, { type: 'text', text: 'Read the screenshot' }],
      })
      assert.deepEqual(payload.messages.slice(2, 4), [
        { role: 'tool', tool_call_id: callId, content: 'Tool output' },
        { role: 'tool', tool_call_id: otherCallId, content: 'Metadata output' },
      ])
      assert.equal(payload.messages[4].role, 'user')
      assert.deepEqual(payload.messages[4].content.filter((part: { type: string }) => part.type === 'image_url'), [imagePart])
      assert.match(payload.messages[5].content, /image omitted to fit request image limits/)
      assert.deepEqual(readImages, [attachment])
    })

    await t.test('advertises only verified reasoning levels and sends the selected level to the model gateway', async () => {
      const minimax = await adapter.resolveModel(BENLAI_PROVIDER_ID, 'm-minimax')
      assert.deepEqual(minimax.reasoning?.efforts.map(effort => effort.id), ['low', 'medium', 'high', 'xhigh', 'max'])
      assert.equal(resolved.reasoning, undefined)
      const payload = await run({ ...options, model: 'm-minimax', reasoningEffort: ReasoningEffortId('xhigh') })
      assert.equal(payload.model, 'MiniMax/MiniMax-M3.1-Flash')
      assert.equal(payload.reasoning_effort, 'xhigh')
      assert.equal((await run({ ...options, model: 'm-minimax' })).reasoning_effort, undefined)
      await assert.rejects(
        run({ ...options, reasoningEffort: ReasoningEffortId('high') }),
        { code: 'UNSUPPORTED_REASONING_EFFORT' },
      )
    })
  } finally {
    await new Promise<void>(resolve => platformServer.close(() => resolve()))
    await new Promise<void>(resolve => directGateway.close(() => resolve()))
  }
})

test('WorkOPC tags LiteLLM inference before and after refreshing the key on 403', async () => {
  const seenPlatformHeaders: Record<string, string>[] = []
  const seenGatewayHeaders: Record<string, string>[] = []
  let seenUser = ''
  let gatewayCalls = 0
  let currentKey = 'sk-old'

  const directGateway = createServer(async (req, res) => {
    seenGatewayHeaders.push({
      auth: String(req.headers.authorization ?? ''),
      opcApp: String(req.headers['x-opc-app'] ?? ''),
      tags: String(req.headers['x-litellm-tags'] ?? ''),
    })
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    seenUser = String(body.user ?? '')
    gatewayCalls++
    if (req.headers.authorization === 'Bearer sk-old') {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'model not allowed for key' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  })
  await new Promise<void>(resolve => directGateway.listen(0, '127.0.0.1', resolve))
  const directAddr = directGateway.address()
  assert.ok(directAddr && typeof directAddr !== 'string')

  const platformServer = createServer((req, res) => {
    seenPlatformHeaders.push({
      opcApp: String(req.headers['x-opc-app'] ?? ''),
      tags: String(req.headers['x-litellm-tags'] ?? ''),
    })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      configured: true,
      app: 'workopc',
      default_public_url: `http://127.0.0.1:${directAddr.port}/litellm`,
      wecom_id: 'wx-u1',
      key_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      models: [{
        id: 'm-auto',
        model_name: 'benlai/auto',
        name: 'Auto',
        base_url: `http://127.0.0.1:${directAddr.port}/litellm/v1`,
        api_key: currentKey,
      }],
    }))
  })
  await new Promise<void>(resolve => platformServer.listen(0, '127.0.0.1', resolve))
  const platformAddr = platformServer.address()
  assert.ok(platformAddr && typeof platformAddr !== 'string')

  try {
    const adapter = new BenlaiLlmAdapter({
      baseUrl: () => `http://127.0.0.1:${platformAddr.port}`,
      token: async () => 'platform-access-token',
      hostClientName: 'WorkOPC',
    })
    await adapter.refreshModels()
    currentKey = 'sk-fresh'

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream({ model: 'm-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })) {
      chunks.push(chunk)
    }

    assert.equal(gatewayCalls, 2)
    assert.equal(seenPlatformHeaders[0]?.opcApp, 'workopc')
    assert.equal(seenPlatformHeaders[1]?.opcApp, 'workopc')
    assert.equal(seenGatewayHeaders[0]?.opcApp, 'workopc')
    assert.equal(seenGatewayHeaders[1]?.auth, 'Bearer sk-fresh')
    assert.deepEqual(seenGatewayHeaders.map(headers => headers.tags), ['workopc', 'workopc'])
    assert.deepEqual(seenPlatformHeaders.map(headers => headers.tags), ['', ''])
    assert.equal(seenUser, 'wx-u1')
    assert.ok(chunks.some(c => c.type === 'finish'))
  } finally {
    await new Promise<void>(resolve => platformServer.close(() => resolve()))
    await new Promise<void>(resolve => directGateway.close(() => resolve()))
  }
})

test('BenlaiLlmAdapter leaves non-LiteLLM routes and DeepSeek Harness requests untagged', async () => {
  let platformHeaders: Record<string, string | string[] | undefined> = {}
  const directRequests: Array<{ headers: Record<string, string | string[] | undefined>; body: Record<string, any> }> = []
  let currentWecomId = 'wx-u2'

  const directGateway = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    directRequests.push({
      headers: req.headers,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
    })
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  })
  await new Promise<void>(resolve => directGateway.listen(0, '127.0.0.1', resolve))
  const directAddr = directGateway.address()
  assert.ok(directAddr && typeof directAddr !== 'string')
  const liteLLMUrl = `http://127.0.0.1:${directAddr.port}/litellm`
  let modelBaseUrl = `${liteLLMUrl}-other/v1`

  const platformServer = createServer((req, res) => {
    platformHeaders = req.headers
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      configured: true,
      app: 'workopc',
      default_public_url: liteLLMUrl,
      wecom_id: currentWecomId,
      key_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      models: [{
        id: 'm-auto',
        model_name: 'benlai/auto',
        name: 'Auto',
        base_url: modelBaseUrl,
        api_key: 'sk-test',
      }],
    }))
  })
  await new Promise<void>(resolve => platformServer.listen(0, '127.0.0.1', resolve))
  const platformAddr = platformServer.address()
  assert.ok(platformAddr && typeof platformAddr !== 'string')

  try {
    const adapter = new BenlaiLlmAdapter({
      baseUrl: () => `http://127.0.0.1:${platformAddr.port}`,
      token: async () => 'platform-access-token',
      hostClientName: 'WorkOPC',
    })

    await adapter.refreshModels()
    assert.equal(platformHeaders['x-opc-app'], 'workopc')
    assert.equal(platformHeaders['x-from'], 'workopc')

    for await (const _ of adapter.stream({ model: 'm-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })) {}
    assert.equal(directRequests.length, 1)
    assert.equal(directRequests[0].body.user, 'wx-u2')
    assert.deepEqual(directRequests[0].body.metadata, { team_id: 'workopc', user_id: 'wx-u2' })
    assert.equal(directRequests[0].headers['x-opc-app'], 'workopc')
    assert.equal(directRequests[0].headers['x-from'], 'workopc')
    assert.equal(directRequests[0].headers['x-team-id'], 'workopc')
    assert.equal(directRequests[0].headers['x-litellm-customer-team-id'], 'workopc')
    assert.equal(directRequests[0].headers['x-user-id'], 'wx-u2')
    assert.equal(directRequests[0].headers['x-litellm-customer-member-id'], 'wx-u2')
    assert.equal(directRequests[0].headers['x-litellm-tags'], undefined)

    currentWecomId = ''
    await adapter.refreshModels()
    for await (const _ of adapter.stream({ model: 'm-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi2' }] }] })) {}
    assert.equal(directRequests.length, 2)
    assert.equal(directRequests[1].body.user, undefined)
    assert.deepEqual(directRequests[1].body.metadata, { team_id: 'workopc' })
    assert.equal(directRequests[1].headers['x-opc-app'], 'workopc')
    assert.equal(directRequests[1].headers['x-from'], 'workopc')
    assert.equal(directRequests[1].headers['x-team-id'], 'workopc')
    assert.equal(directRequests[1].headers['x-litellm-customer-team-id'], 'workopc')
    assert.equal(directRequests[1].headers['x-user-id'], undefined)
    assert.equal(directRequests[1].headers['x-litellm-customer-member-id'], undefined)
    assert.equal(directRequests[1].headers['x-litellm-tags'], undefined)

    modelBaseUrl = `${liteLLMUrl}/v1`
    const harnessAdapter = new BenlaiLlmAdapter({
      baseUrl: () => `http://127.0.0.1:${platformAddr.port}`,
      token: async () => 'platform-access-token',
      hostClientName: 'DeepSeek Harness',
    })
    await harnessAdapter.refreshModels()
    for await (const _ of harnessAdapter.stream({ model: 'm-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi3' }] }] })) {}
    assert.equal(directRequests.length, 3)
    assert.equal(directRequests[2].headers['x-litellm-tags'], undefined)
  } finally {
    await new Promise<void>(resolve => platformServer.close(() => resolve()))
    await new Promise<void>(resolve => directGateway.close(() => resolve()))
  }
})
