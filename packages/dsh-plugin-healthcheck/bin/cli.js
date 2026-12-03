#!/usr/bin/env node
// Exit codes: 0 干净, 1 有 error（会挂的插件）, 2 用法或读取错误.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { inspectProfile, inspectProfileOnline } from '../src/index.js'

const argv = process.argv.slice(2)
const flag = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const profilesRoot = join(home, 'profiles')
const dshVersion = flag('--dsh') || process.env.DSH_VERSION || null
// 没给目标版本时用占位版本，engines 那条自然判不出来——CLI 会明说「兼容性未知」。
const target = dshVersion || '0.0.0-unknown'

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write('usage: plugin-healthcheck [--profile <name>|--all] [--dsh <version>] [--online] [--json]\n')
  process.exit(0)
}

try {
  let profiles
  if (flag('--profile')) profiles = [join(profilesRoot, flag('--profile'))]
  else if (existsSync(profilesRoot)) profiles = readdirSync(profilesRoot).map(name => join(profilesRoot, name)).filter(dir => existsSync(join(dir, 'node_modules')))
  else profiles = []

  // --online 才联网：默认离线，因为「升级后哪几个会挂」这个问题不该被网络左右的。
  const run = argv.includes('--online') ? inspectProfileOnline : inspectProfile
  const results = []
  for (const profile of profiles) {
    const result = await run(profile, target)
    if (result.counts.plugins > 0) results.push(result)
  }
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`)
  } else {
    for (const result of results) {
      process.stdout.write(`${result.profile.split('/').pop()}: ${result.counts.plugins} 个插件，${result.counts.broken} 个会挂\n`)
      for (const plugin of result.plugins) {
        for (const finding of plugin.findings) {
          // info 也要打出来：它是「npm 上有新版但今天装不到」的唯一可见出口。
          const label = { error: 'error', warn: 'warn ', info: 'info ' }[finding.level] ?? 'warn '
          process.stdout.write(`  ${label} ${plugin.name}@${plugin.version}  ${finding.rule}  ${finding.message}\n`)
        }
      }
    }
    const total = results.reduce((sum, result) => sum + result.counts.plugins, 0)
    const broken = results.reduce((sum, result) => sum + result.counts.broken, 0)
    process.stdout.write(`\n合计 ${total} 个插件，${broken} 个会挂${dshVersion ? `（目标 DSH ${dshVersion}）` : '（没给 --dsh，只查了装不装得上；兼容性未知）'}\n`)
  }
  const broken = results.reduce((sum, result) => sum + result.counts.broken, 0)
  process.exit(broken > 0 ? 1 : 0)
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exit(2)
}
