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

// 同一条规则，两种说法：0.3.0 起是安装期硬拒绝（exit 1），0.2.x 只是「可能挂」。
// 分不清这两种，用户会以为升级后还能试试。
test('engines-mismatch 的文案随目标版本变：0.3.0 起说「装不上」，0.2.x 说「可能挂」', () => {
  // 同一份 range，在两种目标版本下都不满足，但说法要不同。
  const dir = fixture({ ...base, engines: { dsh: '>=0.1.0-rc.1 <0.2.0' } }, okFiles)
  try {
    const on03 = inspectPlugin(dir, '0.3.0-rc.3').findings.find(f => f.rule === 'engines-mismatch')
    assert.match(on03.message, /安装期直接拒绝/)
    const on02 = inspectPlugin(dir, '0.2.2-rc.5').findings.find(f => f.rule === 'engines-mismatch')
    assert.match(on02.message, /升级/)
    assert.ok(!/安装期直接拒绝/.test(on02.message))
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

// 平台门槛在启动期，不在安装期：装得上但起不来。这条的沉默方向同样重要 ——
// 没有 platforms、或 platforms 含本机平台时，一个字都不该说。
test('dsh.bundle.platforms 不含本机平台 → error；声明了本机平台或没声明则不报', () => {
  const other = process.platform === 'darwin' ? 'linux' : 'darwin'
  const mismatched = fixture({ ...base, dsh: { bundle: { patch: './cordis.patch.yml', platforms: [other] } } }, okFiles)
  const matching = fixture({ ...base, dsh: { bundle: { patch: './cordis.patch.yml', platforms: [process.platform] } } }, okFiles)
  const none = fixture(base, okFiles)
  try {
    const bad = inspectPlugin(mismatched, '0.3.0-rc.3')
    assert.ok(bad.findings.some(f => f.rule === 'platform-mismatch'), JSON.stringify(bad.findings))
    assert.equal(bad.ok, false)
    assert.ok(!inspectPlugin(matching, '0.3.0-rc.3').findings.some(f => f.rule === 'platform-mismatch'))
    assert.ok(!inspectPlugin(none, '0.3.0-rc.3').findings.some(f => f.rule === 'platform-mismatch'))
  } finally { for (const d of [mismatched, matching, none]) rmSync(d, { recursive: true, force: true }) }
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

// patch 的行尾注释：dsh-pet（下载量 39,830/周）的 patch 写的是
// `name: 'dsh-pet'   # 模块名：解析到 lib/index.js`。第一版正则要求值后直接换行，
// 于是把「装得上、跑得起来」的插件判成 patch-empty（error）。
test('patch 里 name 行带行尾注释，不算 patch-empty', () => {
  const dir = fixture(base, { 'dist/index.js': 'export default 1\n', 'cordis.patch.yml': "- insert:\n    - id: dsh-thing\n      name: 'dsh-thing'   # 模块名：解析到 lib/index.js\n" })
  try {
    assert.deepEqual(inspectPlugin(dir, '0.2.2-rc.5').findings, [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// 一个依赖要跑构建脚本、profile 没批 → pnpm 11 会让之后每一次 `dsh plugin add` 都失败。
// 这条规则是唯一能提前说出来的地方：失败本身发生在安装那一刻，退出码 1，没别的线索。
test('builds-blocked：依赖要跑安装脚本而 profile 没批 → warn；批了就沉默', () => {
  const make = allowBuilds => {
    const profile = mkdtempSync(join(tmpdir(), 'profile-builds-'))
    writeFileSync(join(profile, 'pnpm-workspace.yaml'), `packages:\n  - .\n${allowBuilds}`)
    const plugin = join(profile, 'node_modules', 'dsh-thing')
    mkdirSync(join(plugin, 'dist'), { recursive: true })
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ ...base, dependencies: { 'node-pty': '1.2.0' } }))
    writeFileSync(join(plugin, 'dist', 'index.js'), '')
    writeFileSync(join(plugin, 'cordis.patch.yml'), "- insert:\n    - id: dsh-thing\n      name: 'dsh-thing'\n")
    const dep = join(profile, 'node_modules', 'node-pty')
    mkdirSync(dep, { recursive: true })
    writeFileSync(join(dep, 'package.json'), JSON.stringify({ name: 'node-pty', version: '1.2.0', scripts: { postinstall: 'node scripts/post-install.js' } }))
    return profile
  }
  const blocked = make('')
  const allowed = make("\nallowBuilds:\n  node-pty: true\n")
  try {
    const result = inspectProfile(blocked, '0.2.2-rc.5')
    const finding = result.plugins[0].findings.find(f => f.rule === 'builds-blocked')
    assert.ok(finding, JSON.stringify(result.plugins[0].findings))
    assert.match(finding.message, /node-pty/)
    assert.match(finding.message, /allowBuilds/)
    assert.ok(!inspectProfile(allowed, '0.2.2-rc.5').plugins[0].findings.some(f => f.rule === 'builds-blocked'))
  } finally {
    for (const dir of [blocked, allowed]) rmSync(dir, { recursive: true, force: true })
  }
})

// 在线模式：只在 --online 时联网。用 stub fetch 测，不真的打网络。
//
// 2026-12-03 起，在线目标不是 npm 的 latest，而是「发布满 24 小时的最新版」：
// DSH 0.2.2-rc.5 自带的 pnpm 11.28.5 会拒绝安装 24 小时内发布的新版本
// （实测跳过 0.5.154@22.14h，落在 0.5.153@25.00h）。拿 latest 当目标，
// 就会给出一个装不上的升级命令。所以 stub 返回的是整份 packument。
function packument(latest, times) {
  const versions = Object.fromEntries(Object.keys(times).map(version => [version, { name: 'x', version }]))
  return { 'dist-tags': { latest }, versions, time: { created: '2020-01-01T00:00:00.000Z', modified: '2020-01-01T00:00:00.000Z', ...times } }
}
const hoursAgo = hours => new Date(Date.now() - hours * 3600_000).toISOString()

test('version-behind：装着旧版、今天装得到新版 → warn；已经是最新则不报', async () => {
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
    const name = decodeURIComponent(String(url).split('/').slice(-1)[0])
    if (name === 'dsh-old') return { ok: true, status: 200, json: async () => packument('1.2.0', { '1.0.0': hoursAgo(72), '1.2.0': hoursAgo(48) }) }
    if (name === 'dsh-current') return { ok: true, status: 200, json: async () => packument('2.0.0', { '2.0.0': hoursAgo(48) }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  try {
    const result = await inspectProfileOnline(profile, '0.2.2-rc.5', { fetchImpl })
    const behind = result.plugins.find(plugin => plugin.name === 'dsh-old')
    assert.ok(behind.findings.some(f => f.rule === 'version-behind'), JSON.stringify(behind.findings))
    assert.match(behind.findings.find(f => f.rule === 'version-behind').message, /1\.0\.0.*1\.2\.0/)
    assert.equal(behind.warnings, 1)
    assert.ok(!result.plugins.find(plugin => plugin.name === 'dsh-current').findings.some(f => f.rule === 'version-behind'))
    assert.deepEqual(result.rules.map(row => row.rule).sort(), ['version-behind'])
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

// 这条规则的整个存在理由：npm 上确实有新版，但 pnpm 今天不装它。
// 报成 warn 就是一条做不到的升级命令；报成 info 才是「不用忙」。
test('version-immature：新版还在 24 小时冷却期里 → info，不算警告，也不给升级命令', async () => {
  const { inspectProfileOnline } = await import('../src/index.js')
  const profile = mkdtempSync(join(tmpdir(), 'profile-fresh-'))
  const name = 'dsh-fresh'
  const dir = join(profile, 'node_modules', name)
  mkdirSync(join(dir, 'dist'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: './dist/index.js', engines: { dsh: '>=0.2.2-rc.1' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(dir, 'dist', 'index.js'), '')
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: x\n      name: '${name}'\n`)
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => packument('1.1.0', { '1.0.0': hoursAgo(200), '1.1.0': hoursAgo(2) }) })
  try {
    const result = await inspectProfileOnline(profile, '0.2.2-rc.5', { fetchImpl })
    const plugin = result.plugins[0]
    const info = plugin.findings.find(f => f.rule === 'version-immature')
    assert.ok(info, JSON.stringify(plugin.findings))
    assert.equal(info.level, 'info')
    assert.match(info.message, /1\.1\.0/)
    assert.match(info.message, /还要等 2[0-9](\.[0-9])?h/)
    assert.equal(plugin.warnings, 0)
    assert.equal(result.counts.warnings, 0)
    assert.ok(!plugin.findings.some(f => f.rule === 'version-behind'))
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

// 冷却期过完之后，同一个包必须变成真的 version-behind——否则这条规则只会沉默。
test('version-immature 的另一半：冷却期过了就改成 warn', async () => {
  const { installableVersion } = await import('../src/index.js')
  const times = { '1.0.0': hoursAgo(200), '1.1.0': hoursAgo(25) }
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => packument('1.1.0', times) })
  const mature = await installableVersion('dsh-fresh', { fetchImpl })
  assert.equal(mature.version, '1.1.0')
  const young = await installableVersion('dsh-fresh', { fetchImpl, now: Date.parse(times['1.1.0']) + 4 * 3600_000 })
  assert.equal(young.version, '1.0.0')
  assert.equal(young.latest, '1.1.0')
  assert.equal(young.immature, true)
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
