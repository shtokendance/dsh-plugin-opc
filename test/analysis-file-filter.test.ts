import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { worker } from '../src/host/app-delivery.ts'

async function writeTree(base: string, files: Record<string, string>) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(base, rel)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
  }
}

test('source_overview, inventory, and scan_routes_and_pages ignore hidden dirs, gitignored dirs, and non-code noise while preserving code and configs', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-filter-analysis-'))
  try {
    const source = join(home, 'source')
    const root = join(home, 'job')
    const url = 'http://clean-app.apps.opc.test'
    await writeTree(source, {
      '.gitignore': 'workbench-backups/\ndata/browser-profile/\nonline-preview/\n*.old\n.env\ndata/cache/*\n!data/cache/keep.json\n',
      '.env': 'APP_SECRET=demo-secret\n',
      'package.json': '{"name":"clean-app","main":"server.cjs"}\n',
      'server.cjs': 'const http = require("http");\napp.get("/api/orders", (req, res) => res.json([]));\n',
      'config/app.yaml': 'port: 8080\n',
      'data/cache/keep.json': '{"kept":true}\n',
      'data/cache/junk.bin': 'junk\n',
      'data/browser-profile/Cache/f_00001': 'cache-data\n',
      'workbench-backups/2026-12-01/server.cjs': 'app.get("/api/backup-ghost", (req, res) => res.json([]));\n',
      'online-preview/server.cjs': 'app.get("/api/preview-ghost", (req, res) => res.json([]));\n',
      '.tools/helper.cjs': 'app.get("/api/tool-ghost", (req, res) => res.json([]));\n',
      '.cursor/rules.md': '# rules\n',
      '.next/cache/chunk.js': 'console.log(1)\n',
      '.hidden-dir/dump.txt': 'hidden\n',
      'logs/runtime.log': 'info started\n',
      'notes.old': 'old backup\n',
      'archive.bak': 'bak\n',
      'demo.mp4': 'fake-video\n',
    })

    await worker({ action: 'prepare', root, source, slug: 'clean-app', url, live_directory: true })

    const overview = await worker({ action: 'source_overview', root })
    assert.deepEqual(overview.ignore_files, ['.gitignore'])
    assert.ok(overview.filtered_out)
    assert.ok(overview.filtered_out.total_filtered >= 7)
    assert.ok(overview.filtered_out.suggested_build_exclude.includes('workbench-backups'))
    assert.ok(overview.filtered_out.suggested_build_exclude.includes('data/browser-profile'))
    assert.ok(overview.filtered_out.suggested_build_exclude.includes('online-preview'))

    const inv = await worker({ action: 'inventory', root, start: 1 })
    const paths = (inv.files as { path: string }[]).map(f => f.path)
    assert.ok(paths.includes('server.cjs'))
    assert.ok(paths.includes('package.json'))
    assert.ok(paths.includes('config/app.yaml'))
    assert.ok(paths.includes('.gitignore'))
    assert.ok(paths.includes('.env'))
    assert.ok(paths.includes('data/cache/keep.json'))

    for (const noise of [
      'data/cache/junk.bin',
      'data/browser-profile/Cache/f_00001',
      'workbench-backups/2026-12-01/server.cjs',
      'online-preview/server.cjs',
      '.tools/helper.cjs',
      '.cursor/rules.md',
      '.next/cache/chunk.js',
      '.hidden-dir/dump.txt',
      'logs/runtime.log',
      'notes.old',
      'archive.bak',
      'demo.mp4',
    ]) {
      assert.ok(!paths.includes(noise), `expected noise file to be filtered: ${noise}`)
    }

    assert.equal(await readFile(join(root, 'review', 'source', 'server.cjs'), 'utf8'),
      'const http = require("http");\napp.get("/api/orders", (req, res) => res.json([]));\n')
    await assert.rejects(readFile(join(root, 'review', 'source', 'workbench-backups', '2026-12-01', 'server.cjs')), { code: 'ENOENT' })
    await assert.rejects(readFile(join(root, 'review', 'source', 'data', 'browser-profile', 'Cache', 'f_00001')), { code: 'ENOENT' })
    await assert.rejects(readFile(join(root, 'review', 'source', '.tools', 'helper.cjs')), { code: 'ENOENT' })
    await assert.rejects(readFile(join(root, 'review', 'source', 'logs', 'runtime.log')), { code: 'ENOENT' })
    await assert.rejects(readFile(join(root, 'review', 'source', 'demo.mp4')), { code: 'ENOENT' })

    const envRead = await worker({ action: 'read', root, path: '.env', values_visible: true })
    assert.match(String(envRead.text), /APP_SECRET/)

    const routes = await worker({ action: 'scan_routes_and_pages', root })
    const apiPaths = (routes.apis as { path: string }[]).map(a => a.path)
    assert.ok(apiPaths.includes('/api/orders'))
    assert.ok(!apiPaths.includes('/api/backup-ghost'))
    assert.ok(!apiPaths.includes('/api/preview-ghost'))
    assert.ok(!apiPaths.includes('/api/tool-ghost'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('bundle automatically excludes gitignored noise inside directory build_context even without build_exclude', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-filter-bundle-'))
  try {
    const source = join(home, 'source')
    const root = join(home, 'job')
    const url = 'http://pack-app.apps.opc.test'
    await writeTree(source, {
      '.gitignore': 'workbench-backups/\nlogs/\ndist/\n.env\n',
      '.env': 'APP_MODE=prod\n',
      'Dockerfile': 'FROM node:20-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node", "server.cjs"]\n',
      'server.cjs': 'console.log(process.env.APP_MODE)\n',
      'workbench-backups/snap.json': '{"old":1}\n',
      'logs/app.log': 'log\n',
      'dist/app.js': 'console.log("built")\n',
      '.tools/tool.bin': 'tool\n',
    })

    await worker({ action: 'prepare', root, source, slug: 'pack-app', url, live_directory: true })

    const plan = {
      delivery_format: 1,
      config_format: 1,
      verification_format: 1,
      summary: '打包测试',
      readiness: { outcome: 'ready', reason: 'ready' },
      issues: [],
      unresolved: [],
      decisions: [],
      changes: [],
      skill_markdown: '# Pack App\n',
      contract: {
        schema_version: 1,
        slug: 'pack-app',
        name: 'Pack App',
        description: 'test',
        base_url: url,
        runtime: { language: 'node', version: '20', port: 8080 },
        build_context: ['.'],
        build_exclude: [],
        storage_mounts: [],
        configs: [{ key: 'APP_MODE', description: 'mode', required: false, secret: false, default: '', value_plan: { kind: 'source' }, source: { path: '.env', keys: ['APP_MODE'] } }],
        resources: [],
        apis: [],
        pages: [],
        data_plan: { strategy: 'initialize', summary: 'none', recovery: 'none' },
      },
    }

    await worker({ action: 'bundle', root, revision: 'r1', proposal: plan, sync_to_source: false })
    const archive = join(root, 'r1', 'bundle', 'app.tar')
    const { stdout } = await promisify(execFile)('python3', ['-c',
      'import json, sys, tarfile\nwith tarfile.open(sys.argv[1]) as archive:\n    print(json.dumps(sorted(archive.getnames())))', archive])
    const members = JSON.parse(stdout) as string[]
    assert.ok(members.includes('Dockerfile'))
    assert.ok(members.includes('server.cjs'))
    assert.ok(!members.includes('dist/app.js'))
    assert.ok(!members.includes('.env'))
    assert.ok(!members.includes('workbench-backups/snap.json'))
    assert.ok(!members.includes('logs/app.log'))
    assert.ok(!members.includes('.tools/tool.bin'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('prepare blocks oversized non-data code files and oversized directories with clear Top-5 cleanup guidance', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-filter-limits-'))
  try {
    const codeSrc = join(home, 'code-too-big')
    const codeRoot = join(home, 'job-code')
    await writeTree(codeSrc, {
      'server.cjs': 'console.log(1)\n',
      'oversized.js': 'x'.repeat(2_600_000),
    })
    await assert.rejects(
      worker({ action: 'prepare', root: codeRoot, source: codeSrc, slug: 'big-code', url: 'http://big-code.apps.opc.test', live_directory: true }),
      /oversized\.js.*\.gitignore/s,
    )

    const dataSrc = join(home, 'data-ok')
    const dataRoot = join(home, 'job-data')
    await writeTree(dataSrc, {
      'server.cjs': 'console.log(1)\n',
      'seed.json': '{"items":[' + '"a",'.repeat(700_000) + '"z"]}',
    })
    await worker({ action: 'prepare', root: dataRoot, source: dataSrc, slug: 'data-ok', url: 'http://data-ok.apps.opc.test', live_directory: true })
    assert.ok((await readFile(join(dataRoot, 'review', 'source', 'seed.json'), 'utf8')).includes('items'))

    const manySrc = join(home, 'many-files')
    const manyRoot = join(home, 'job-many')
    const manyTree: Record<string, string> = { 'server.cjs': 'console.log(1)\n' }
    for (let i = 0; i < 1005; i++) {
      manyTree[`dump-dir/f-${i}.txt`] = 'x'
    }
    await writeTree(manySrc, manyTree)
    await assert.rejects(
      worker({ action: 'prepare', root: manyRoot, source: manySrc, slug: 'many-files', url: 'http://many-files.apps.opc.test', live_directory: true }),
      /dump-dir.*1000.*\.gitignore/s,
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('prepare copies clean files to review/source and sync_to_source writes only changes back to original source without touching ignored files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'opc-clean-sync-'))
  try {
    const source = join(home, 'source')
    const root = join(home, 'job')
    const url = 'http://sync-app.apps.opc.test'
    await writeTree(source, {
      '.gitignore': 'workbench-backups/\n',
      'server.cjs': 'console.log("ok")\n',
      'workbench-backups/keep-me.txt': 'original-backup',
    })

    await worker({ action: 'prepare', root, source, slug: 'sync-app', url, live_directory: true })
    assert.equal(await readFile(join(root, 'review', 'source', 'server.cjs'), 'utf8'), 'console.log("ok")\n')
    await assert.rejects(readFile(join(root, 'review', 'source', 'workbench-backups', 'keep-me.txt')), { code: 'ENOENT' })

    const dockerfile = 'FROM node:20-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node", "server.cjs"]\n'
    const plan = {
      delivery_format: 1,
      config_format: 1,
      verification_format: 1,
      summary: 'clean sync',
      readiness: { outcome: 'ready', reason: 'ready' },
      issues: [],
      unresolved: [],
      decisions: [],
      changes: [{ id: 'dockerfile', path: 'Dockerfile', reason: 'add Dockerfile', content: dockerfile }],
      skill_markdown: '# Sync App\n',
      contract: {
        schema_version: 1,
        slug: 'sync-app',
        name: 'Sync App',
        description: 'test',
        base_url: url,
        runtime: { language: 'node', version: '20', port: 8080 },
        build_context: ['.'],
        build_exclude: ['workbench-backups'],
        storage_mounts: [],
        configs: [],
        resources: [],
        apis: [],
        pages: [],
        data_plan: { strategy: 'initialize', summary: 'none', recovery: 'none' },
      },
    }

    await worker({ action: 'bundle', root, revision: 'r1', proposal: plan, sync_to_source: true })
    assert.equal(await readFile(join(source, 'Dockerfile'), 'utf8'), dockerfile)
    assert.equal(await readFile(join(source, 'workbench-backups', 'keep-me.txt'), 'utf8'), 'original-backup')

    const archive = join(root, 'r1', 'bundle', 'app.tar')
    const { stdout } = await promisify(execFile)('python3', ['-c',
      'import json, sys, tarfile\nwith tarfile.open(sys.argv[1]) as archive:\n    print(json.dumps(sorted(archive.getnames())))', archive])
    const members = JSON.parse(stdout) as string[]
    assert.ok(members.includes('Dockerfile'))
    assert.ok(members.includes('server.cjs'))
    assert.ok(!members.some(m => m.includes('workbench-backups')))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
