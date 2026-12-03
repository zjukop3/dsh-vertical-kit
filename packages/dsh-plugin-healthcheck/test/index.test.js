import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectPlugin, inspectProfile, RULES } from '../src/index.js'

// 夹具是一个「装好的插件目录」。每个用例只破坏一处，检查对应的那条规则。
function fixture(manifest, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, body)
  }
  return dir
}
const base = {
  name: 'dsh-thing',
  version: '1.0.0',
  main: './dist/index.js',
  engines: { dsh: '>=0.2.2-rc.1 <0.3.0-0' },
  dsh: { bundle: { patch: './cordis.patch.yml' } },
  files: ['dist', 'cordis.patch.yml'],
}
const okFiles = { 'dist/index.js': 'export default 1\n', 'cordis.patch.yml': "- insert:\n    - id: thing\n      name: 'dsh-thing'\n" }

test('一个健康的插件没有任何发现', () => {
  const dir = fixture(base, okFiles)
  try {
    const result = inspectPlugin(dir, '0.2.2-rc.5')
    assert.deepEqual(result.findings, [])
    assert.equal(result.ok, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('engines 缺失/不满足/写坏，三种都被区分开', () => {
  const missing = fixture({ ...base, engines: {} }, okFiles)
  const mismatch = fixture({ ...base, engines: { dsh: '>=0.1.2-rc.1 <0.2.0' } }, okFiles)
  const broken = fixture({ ...base, engines: { dsh: 'not a range' } }, okFiles)
  try {
    assert.ok(inspectPlugin(missing, '0.2.2-rc.5').findings.some(f => f.rule === 'engines-missing'))
    const m = inspectPlugin(mismatch, '0.2.2-rc.5')
    assert.ok(m.findings.some(f => f.rule === 'engines-mismatch' && f.level === 'error'))
    assert.ok(inspectPlugin(broken, '0.2.2-rc.5').findings.some(f => f.rule === 'engines-unparsable'))
    // 同一个插件在它声明支持的版本上是干净的：判据看的是目标版本，不是绝对值。
    assert.ok(!inspectPlugin(mismatch, '0.1.7').findings.some(f => f.rule === 'engines-mismatch'))
  } finally { for (const d of [missing, mismatch, broken]) rmSync(d, { recursive: true, force: true }) }
})

test('装不上：没有 bundle、patch 文件缺失、patch 挂的是别人', () => {
  const noBundle = fixture({ ...base, dsh: {} }, okFiles)
  const noPatch = fixture(base, { 'dist/index.js': '' })
  const wrongName = fixture(base, { 'dist/index.js': '', 'cordis.patch.yml': "- insert:\n    - id: x\n      name: 'someone-else'\n" })
  try {
    assert.ok(inspectPlugin(noBundle, '0.2.2-rc.5').findings.some(f => f.rule === 'bundle-missing' && f.level === 'error'))
    assert.ok(inspectPlugin(noPatch, '0.2.2-rc.5').findings.some(f => f.rule === 'patch-missing' && f.level === 'error'))
    assert.ok(inspectPlugin(wrongName, '0.2.2-rc.5').findings.some(f => f.rule === 'patch-name-mismatch'))
  } finally { for (const d of [noBundle, noPatch, wrongName]) rmSync(d, { recursive: true, force: true }) }
})

test('入口：缺失报错，TypeScript 源码报错，.d.ts 不报', () => {
  const missing = fixture(base, { 'cordis.patch.yml': okFiles['cordis.patch.yml'] })
  const tsSource = fixture({ ...base, main: './src/index.ts' }, { 'src/index.ts': 'export default 1\n', 'cordis.patch.yml': okFiles['cordis.patch.yml'] })
  const typesOnly = fixture({ ...base, exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } } }, okFiles)
  try {
    assert.ok(inspectPlugin(missing, '0.2.2-rc.5').findings.some(f => f.rule === 'entry-missing'))
    assert.ok(inspectPlugin(tsSource, '0.2.2-rc.5').findings.some(f => f.rule === 'ts-entry' && f.level === 'error'))
    // types 条件里的 .d.ts 不是运行时入口——第一版把它当入口，本机 10 个插件全被误判。
    assert.deepEqual(inspectPlugin(typesOnly, '0.2.2-rc.5').findings, [])
  } finally { for (const d of [missing, tsSource, typesOnly]) rmSync(d, { recursive: true, force: true }) }
})

test('bin 的键不是包名 → warn（npx 会 404）', () => {
  const dir = fixture({ ...base, bin: { other: './bin/cli.js' } }, { ...okFiles, 'bin/cli.js': '#!/usr/bin/env node\n' })
  try {
    assert.ok(inspectPlugin(dir, '0.2.2-rc.5').findings.some(f => f.rule === 'bin-name-mismatch' && f.level === 'warn'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('profile 级：只把 dsh-* / 带 dsh 字段的包算作插件，并按规则汇总', () => {
  const profile = mkdtempSync(join(tmpdir(), 'profile-'))
  try {
    mkdirSync(join(profile, 'node_modules', 'dsh-a'), { recursive: true })
    writeFileSync(join(profile, 'node_modules', 'dsh-a', 'package.json'), JSON.stringify({ name: 'dsh-a', version: '1.0.0', main: './dist/index.js' }))
    mkdirSync(join(profile, 'node_modules', 'dsh-a', 'dist'), { recursive: true })
    writeFileSync(join(profile, 'node_modules', 'dsh-a', 'dist', 'index.js'), '')
    mkdirSync(join(profile, 'node_modules', 'lodash'), { recursive: true })
    writeFileSync(join(profile, 'node_modules', 'lodash', 'package.json'), JSON.stringify({ name: 'lodash', version: '4.0.0' }))
    const result = inspectProfile(profile, '0.2.2-rc.5')
    assert.equal(result.counts.plugins, 1, 'lodash 不是 DSH 插件')
    assert.equal(result.counts.broken, 1)
    assert.ok(result.rules.some(row => row.rule === 'bundle-missing'))
    assert.equal(result.ok, false)
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

test('规则清单是导出的，测试断言跑出来的规则都在里面', () => {
  assert.ok(RULES.length >= 10)
  assert.ok(RULES.includes('engines-mismatch'))
  assert.ok(RULES.includes('ts-entry'))
})

test('两条只在特定形状下触发的规则，各补一条沉默用例', () => {
  // no-main：没有 main 也没有 exports 才是 warn；给了 exports 就不该报。
  const withExports = fixture({ ...base, main: undefined, exports: { '.': './dist/index.js' } }, okFiles)
  try {
    assert.ok(!inspectPlugin(withExports, '0.2.2-rc.5').findings.some(f => f.rule === 'no-main'))
    assert.ok(inspectPlugin(withExports, '0.2.2-rc.5').ok)
  } finally { rmSync(withExports, { recursive: true, force: true }) }

  // patch-empty：空 insert 报错；挂了自己就不该报。
  const empty = fixture(base, { 'dist/index.js': '', 'cordis.patch.yml': '- insert: []\n' })
  const mountsSelf = fixture(base, okFiles)
  try {
    assert.ok(inspectPlugin(empty, '0.2.2-rc.5').findings.some(f => f.rule === 'patch-empty'))
    assert.ok(!inspectPlugin(mountsSelf, '0.2.2-rc.5').findings.some(f => f.rule === 'patch-empty'))
  } finally { for (const d of [empty, mountsSelf]) rmSync(d, { recursive: true, force: true }) }
})

// 在线模式：只在 --online 时联网。用 stub fetch 测，不真的打网络。
test('version-behind：装着旧版、npm 有新版 → warn；最新版则不报', async () => {
  const { inspectProfileOnline } = await import('../src/index.js')
  const profile = mkdtempSync(join(tmpdir(), 'profile-online-'))
  const write = (name, version) => {
    const dir = join(profile, 'node_modules', name)
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, main: './dist/index.js', engines: { dsh: '>=0.2.2-rc.1 <0.3.0-0' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(dir, 'dist', 'index.js'), '')
    writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: x\n      name: '${name}'\n`)
  }
  write('dsh-old', '1.0.0')
  write('dsh-current', '2.0.0')
  const fetchImpl = async url => {
    const name = decodeURIComponent(String(url).split('/').slice(-2)[0])
    if (name === 'dsh-old') return { ok: true, status: 200, json: async () => ({ version: '1.2.0' }) }
    if (name === 'dsh-current') return { ok: true, status: 200, json: async () => ({ version: '2.0.0' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  try {
    const result = await inspectProfileOnline(profile, '0.2.2-rc.5', { fetchImpl })
    const behind = result.plugins.find(plugin => plugin.name === 'dsh-old')
    assert.ok(behind.findings.some(f => f.rule === 'version-behind'), JSON.stringify(behind.findings))
    assert.match(behind.findings.find(f => f.rule === 'version-behind').message, /1\.0\.0.*1\.2\.0/)
    assert.ok(!result.plugins.find(plugin => plugin.name === 'dsh-current').findings.some(f => f.rule === 'version-behind'))
    assert.deepEqual(result.rules.map(row => row.rule).sort(), ['version-behind'])
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

test('not-published：npm 上没有这个包 → warn（只有 git 源，构建失败就没人能装）', async () => {
  const { inspectProfileOnline } = await import('../src/index.js')
  const profile = mkdtempSync(join(tmpdir(), 'profile-online2-'))
  try {
    const dir = join(profile, 'node_modules', 'dsh-git-only')
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-git-only', version: '1.0.0', main: './dist/index.js', engines: { dsh: '>=0.2.2-rc.1' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(dir, 'dist', 'index.js'), '')
    writeFileSync(join(dir, 'cordis.patch.yml'), "- insert:\n    - id: x\n      name: 'dsh-git-only'\n")
    const result = await inspectProfileOnline(profile, '0.2.2-rc.5', { fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) })
    assert.ok(result.plugins[0].findings.some(f => f.rule === 'not-published'))
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

test('离线模式不联网：fetch 抛错也不影响结果', async () => {
  const { inspectProfile } = await import('../src/index.js')
  const profile = mkdtempSync(join(tmpdir(), 'profile-offline-'))
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('network should not be touched') }
  try {
    const dir = join(profile, 'node_modules', 'dsh-a')
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-a', version: '1.0.0', main: './dist/index.js', engines: { dsh: '>=0.2.2-rc.1' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(dir, 'dist', 'index.js'), '')
    writeFileSync(join(dir, 'cordis.patch.yml'), "- insert:\n    - id: x\n      name: 'dsh-a'\n")
    const result = inspectProfile(profile, '0.2.2-rc.5')
    assert.deepEqual(result.plugins[0].findings, [])
  } finally {
    globalThis.fetch = original
    rmSync(profile, { recursive: true, force: true })
  }
})
