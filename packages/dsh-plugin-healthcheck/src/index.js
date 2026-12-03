// 本机插件体检：一个 DSH profile 里装着的插件，哪些会在下一次 DSH 升级时挂、
// 哪些根本装不上、哪些落后于 npm 上的最新版本、哪些把 TypeScript 入口直接发了出来。
//
// 为什么是这个工具：生态里被装起来的工具都在「每天都会打开一次」的位置（发现、安装、
// 升级、管理），而交付前才用一次的检查器一年用三次。升级完 DSH 插件挂掉、某个插件
// 装不上——这两个时刻人一定会找工具，而且只有本机能回答「我这台机器上哪几个会挂」。
//
// 判据来源（不是印象）：
//   · engines.dsh 缺失/不匹配 —— 目录的提交门与 12 个 rc.8 兼容性失败里反复出现；
//   · dsh.bundle.patch 缺失或指向不存在的文件 —— 目录第一号打回理由，也是装不上的根因；
//   · 入口文件缺失 / 入口是 .ts —— rc.8 之后 Node 拒绝对 node_modules 做类型剥离；
//   · bin 键与包名不一致 —— `npx <包名>` 会 404；
//   · 版本落后 registry —— 目录自己的 issue 说列出版本最多滞后 24 小时。

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { satisfies, valid, validRange } from 'semver'

/** 规则清单：checked.rules 由它推出，测试断言「跑出来的规则都在这里」。 */
export const RULES = [
  'manifest-unparsable',
  'engines-missing',
  'engines-unparsable',
  'engines-mismatch',
  'bundle-missing',
  'patch-missing',
  'patch-empty',
  'patch-name-mismatch',
  'entry-missing',
  'ts-entry',
  'no-main',
  'bin-name-mismatch',
  'version-behind',
  'not-published',
]

const TS_ENTRY = /\.(?:ts|tsx|mts|cts)$/

// 从 exports 里收集**运行时会加载的**入口。
//
// 第一版把所有字符串都收进来，于是 `"types": "./lib/index.d.ts"` 也被当成入口，
// 本机 10 个插件瞬间全被判「入口是 TypeScript 源码」——`.d.ts` 只是类型声明，Node 从不加载它，
// 也根本不需要类型剥离。误报比漏报更糟：一条会喊狼的闸最后会被关掉。
// 所以：跳过 types 条件、跳过 `.d.ts`。
function exportTargets(value, out = []) {
  if (typeof value === 'string') {
    if (!value.endsWith('.d.ts') && !value.endsWith('.d.mts')) out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) exportTargets(item, out)
  } else if (value && typeof value === 'object') {
    for (const [condition, item] of Object.entries(value)) {
      if (condition === 'types' || condition === 'typings') continue
      exportTargets(item, out)
    }
  }
  return out
}

/** 一个已安装插件目录体检。dshVersion 是目标 DSH 版本（比如 0.2.2-rc.5）。 */
export function inspectPlugin(pkgDir, dshVersion) {
  const findings = []
  const add = (level, rule, message) => findings.push({ level, rule, line: 0, message })
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
  } catch (error) {
    return { ok: false, name: null, findings: [{ level: 'error', rule: 'manifest-unparsable', line: 0, message: `package.json 读不出来：${String(error.message).slice(0, 80)}` }], errors: 1, warnings: 0 }
  }
  const read = name => (existsSync(join(pkgDir, name)) ? readFileSync(join(pkgDir, name), 'utf8') : null)

  // engines.dsh：缺了就无法判断兼容性；写了但不满足目标版本，就是下次升级会挂的那一类。
  const engines = manifest.engines?.dsh
  if (!engines) {
    add('warn', 'engines-missing', '没有 engines.dsh——不知道这个插件跟哪一版 DSH 兼容，升级时只能靠运气')
  } else if (!validRange(String(engines))) {
    add('warn', 'engines-unparsable', `engines.dsh 「${engines}」不是合法的 semver 范围`)
  } else if (valid(dshVersion) && !satisfies(dshVersion, String(engines), { includePrerelease: true })) {
    add('error', 'engines-mismatch', `engines.dsh 是 ${engines}，装着的 DSH 是 ${dshVersion}——这个插件在声明上就不支持当前版本，升级/运行都可能挂`)
  }

  // 装不装得上：bundle.patch 声明 + 文件在 + patch 挂的是自己（或自己声明的依赖）
  const patch = manifest.dsh?.bundle?.patch
  if (!patch) {
    add('error', 'bundle-missing', '没有 dsh.bundle.patch——`dsh plugin add` 装不上（只声明 dsh.client 不够）')
  } else {
    const text = read(patch)
    if (text === null) {
      add('error', 'patch-missing', `dsh.bundle.patch 指向 ${patch}，但安装目录里没有这个文件`)
    } else {
      const names = [...text.matchAll(/name:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map(match => match[1].trim())
      const deps = new Set(Object.keys(manifest.dependencies ?? {}))
      if (names.length === 0) add('error', 'patch-empty', `${patch} 里没有任何 insert 行`)
      else if (!names.includes(manifest.name) && !names.some(name => deps.has(name))) {
        add('warn', 'patch-name-mismatch', `${patch} 挂的是 ${names.slice(0, 3).join(' / ')}，既不是本包也不是它声明的依赖`)
      }
    }
  }

  // 入口：main 存在且不是 TypeScript 源码（rc.8 之后 Node 不对 node_modules 做类型剥离）
  const main = typeof manifest.main === 'string' ? manifest.main : ''
  const targets = [main, ...exportTargets(manifest.exports)].filter(Boolean)
  if (main === '' && exportTargets(manifest.exports).length === 0) {
    add('warn', 'no-main', '没有 main 也没有 exports——DSH 找不到这个插件的入口')
  }
  for (const target of [...new Set(targets)]) {
    const clean = target.replace(/^\.\//, '')
    if (TS_ENTRY.test(clean)) {
      add('error', 'ts-entry', `入口 ${target} 是 TypeScript 源码——rc.8 起 Node 拒绝对 node_modules 做类型剥离（ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING），会直接崩`)
      continue
    }
    if (clean.includes('*')) continue
    if (!existsSync(join(pkgDir, clean))) add('error', 'entry-missing', `入口 ${target} 在安装目录里不存在——装上了也起不来`)
  }

  // bin：键等于包名，`npx <包名>` 才不 404
  if (manifest.bin && typeof manifest.bin === 'object') {
    const keys = Object.keys(manifest.bin)
    if (keys.length > 0 && !keys.includes(String(manifest.name)) && !keys.includes(String(manifest.name).replace(/^@[^/]+\//, ''))) {
      add('warn', 'bin-name-mismatch', `bin 的键是 ${keys.join(' / ')}，没有一个是包名——\`npx ${manifest.name}\` 会 404`)
    }
  }

  const errors = findings.filter(finding => finding.level === 'error').length
  const order = { error: 0, warn: 1 }
  findings.sort((a, b) => order[a.level] - order[b.level])
  return {
    ok: errors === 0,
    name: manifest.name ?? null,
    version: manifest.version ?? null,
    hasDshField: Boolean(manifest.dsh),
    findings,
    errors,
    warnings: findings.length - errors,
  }
}

/** 列出 profile 的 node_modules 里所有像 DSH 插件的目录（dsh-* 与带 dsh 字段的 @scope/pkg）。 */
export function pluginDirs(profileDir) {
  const modules = join(profileDir, 'node_modules')
  if (!existsSync(modules)) return []
  const out = []
  for (const entry of readdirSync(modules)) {
    const candidates = entry.startsWith('@')
      ? readdirSync(join(modules, entry)).map(name => join(modules, entry, name))
      : [join(modules, entry)]
    for (const dir of candidates) {
      const manifestPath = join(dir, 'package.json')
      if (!existsSync(manifestPath)) continue
      let manifest
      try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      } catch {
        continue
      }
      const looksLikePlugin = String(manifest.name ?? '').startsWith('dsh-') || Boolean(manifest.dsh) || String(entry).startsWith('dsh-')
      if (looksLikePlugin) out.push({ dir, name: manifest.name ?? entry, version: manifest.version ?? '?' })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** 在线：拿 npm 上的最新版。只在 --online 时调用，默认离线。 */
export async function latestVersion(name, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return { status: 'unavailable' }
  try {
    const response = await fetchImpl(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, {
      headers: { accept: 'application/json' },
    })
    if (response.status === 404) return { status: 'not-published' }
    if (!response.ok) return { status: 'unavailable', code: response.status }
    const body = await response.json()
    return { status: 'ok', version: body.version }
  } catch (error) {
    return { status: 'unavailable', error: String(error.message ?? error).slice(0, 60) }
  }
}

// 版本落后：目录自己的 issue 说列出版本最多滞后 24 小时，那是同类问题的另一面。
// 只在 --online 时跑；离线时一个字都不多说。
function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/), pb = String(b).split(/[.+-]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = Number(pa[i]), y = Number(pb[i])
    if (!Number.isNaN(x) && !Number.isNaN(y) && x !== y) return x - y
    if (Number.isNaN(x) || Number.isNaN(y)) { const s = String(pa[i] ?? '0'), t = String(pb[i] ?? '0'); if (s !== t) return s < t ? -1 : 1 }
  }
  return 0
}

/** 体检一个 profile。 */
export function inspectProfile(profileDir, dshVersion) {
  const plugins = []
  for (const entry of pluginDirs(profileDir)) {
    const result = inspectPlugin(entry.dir, dshVersion)
    plugins.push({ ...entry, ...result })
  }
  const broken = plugins.filter(plugin => plugin.errors > 0)
  const rules = new Map()
  for (const plugin of plugins) for (const finding of plugin.findings) rules.set(finding.rule, (rules.get(finding.rule) ?? 0) + 1)
  return {
    profile: profileDir,
    dshVersion,
    plugins,
    counts: { plugins: plugins.length, broken: broken.length, warnings: plugins.reduce((sum, plugin) => sum + plugin.warnings, 0) },
    rules: [...rules].sort((a, b) => b[1] - a[1]).map(([rule, count]) => ({ rule, count })),
    ok: broken.length === 0,
  }
}

/** 在线体检：先跑离线规则，再补一条「落后于 npm 最新版」。 */
export async function inspectProfileOnline(profileDir, dshVersion, options = {}) {
  const result = inspectProfile(profileDir, dshVersion)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  for (const plugin of result.plugins) {
    if (!plugin.name) continue
    const latest = await latestVersion(plugin.name, fetchImpl)
    if (latest.status === 'ok' && plugin.version && compareVersions(plugin.version, latest.version) < 0) {
      plugin.findings.push({ level: 'warn', rule: 'version-behind', line: 0, message: `装着 ${plugin.version}，npm 上是 ${latest.version}——升级：dsh plugin --profile <name> add ${plugin.name}@${latest.version}` })
      plugin.warnings += 1
    } else if (latest.status === 'not-published') {
      plugin.findings.push({ level: 'warn', rule: 'not-published', line: 0, message: 'npm 上没有这个包——它只能从 git 源安装，构建失败时就没人能装' })
      plugin.warnings += 1
    }
  }
  const rules = new Map()
  for (const plugin of result.plugins) for (const finding of plugin.findings) rules.set(finding.rule, (rules.get(finding.rule) ?? 0) + 1)
  result.rules = [...rules].sort((a, b) => b[1] - a[1]).map(([rule, count]) => ({ rule, count }))
  result.counts.warnings = result.plugins.reduce((sum, plugin) => sum + plugin.warnings, 0)
  return result
}

// 只有 CLI 与库，不注册路由。
//
// 第一版我给它加了一条 `POST /plugin-doctor/api`（收一个 profile 路径去扫）。那是错的方向：
// 一个能按请求体里的任意路径读磁盘的端点，收益只是「在 DSH 里也能跑」，代价是多一个
// 本机文件读取面。诊断要读的是**本机 profile**，CLI 已经够了——而且没有 apply 的包不会
// 被 check-suite 当成一条要挂载的路由（dsh-document-check 是同一个先例）。

// 同一个诊断也做成一条 agent 工具：`plugin_healthcheck`。
//
// 为什么要有这一层：诊断的价值出现在两个时刻——「升级完 DSH 插件挂了」「这个装不上」。
// 那两个时刻用户会去问 agent。CLI 要他自己想起来敲命令，工具是模型能自己看见并调用的形状，
// 与 dsh-document-check 的理由相同。只读本机 profile 目录，不联网、不执行插件代码。
export const toolName = 'plugin_healthcheck'

export function toolSpec(defaults = {}) {
  return {
    name: toolName,
    description:
      'Diagnose the plugins installed in a DSH profile: which declare an engines.dsh range that excludes the running version, which cannot install (missing dsh.bundle.patch, missing patch file, missing entry), which ship a TypeScript entry that rc.8+ refuses to strip, and which have a bin key that breaks `npx <package>`. Reads the local profile only — no network, no plugin code executed.',
    parameters: {
      profile: {
        type: 'string',
        description: 'Absolute path to the profile directory (the one holding node_modules), e.g. ~/.dsh/profiles/desktop. Omit to scan every profile under $DSH_HOME/profiles.',
      },
      dsh: {
        type: 'string',
        description: `The DSH version to judge compatibility against, e.g. ${defaults.dshVersion ?? '0.2.2-rc.5'}. Without it, only installability is checked.`,
      },
    },
    async execute(args = {}) {
      const dshVersion = String(args.dsh ?? defaults.dshVersion ?? '0.0.0-unknown')
      const root = String(args.profile ?? defaults.profilesRoot ?? '')
      const targets = args.profile ? [root] : (existsSync(root) ? readdirSync(root).map(name => join(root, name)) : [])
      const results = targets.map(dir => inspectProfile(dir, dshVersion)).filter(result => result.counts.plugins > 0)
      const broken = results.reduce((sum, result) => sum + result.counts.broken, 0)
      return {
        dshVersion,
        profiles: results.map(result => ({
          profile: result.profile,
          plugins: result.counts.plugins,
          broken: result.counts.broken,
          rules: result.rules,
          findings: result.plugins.flatMap(plugin => plugin.findings.map(finding => ({ plugin: plugin.name, version: plugin.version, ...finding }))).slice(0, 40),
        })),
        ok: broken === 0,
        note: broken === 0 ? 'No plugin is predicted to break.' : `${broken} plugin(s) will fail to install or are declared incompatible with ${dshVersion}.`,
      }
    },
  }
}

// 插件加载入口：把上面那条工具注册进 DSH。渲染成 tool 需要宿主提供的 defineTool，
// 所以这里用 apply 时再取，而不是在模块顶层 import（库用法不该被宿主 API 绑住）。
export const name = 'plugin-healthcheck'
export const inject = ['tools']

export function apply(ctx, config = {}) {
  const spec = toolSpec({ dshVersion: config.dshVersion, profilesRoot: config.profilesRoot })
  ctx.tools.register({
    ...spec,
    parameters: Object.fromEntries(Object.entries(spec.parameters).map(([key, value]) => [key, { ...value, required: false }])),
  })
}
