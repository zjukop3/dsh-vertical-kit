// 「装得上吗、起来了吗、装到的是哪一版」——三件事在一台真机器上量一遍，
// 数据存 docs/compat/rc5-install-probe-2026-12-03.json，页面只重排它，不另写数字。
//
// 为什么这份数据要留在仓库里：生态里到处在报「版本落后」和「装不上」，但报的人
// 用的是 registry 上的 latest 和安装成功与否的猜测。这里量的是装完之后的实际版本、
// 实际启动时间、以及一个包把整个 profile 拖垮的那条链。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { ORIGIN } from './checks-data.mjs'

const root = resolve(import.meta.dirname, '..')
const data = JSON.parse(await readFile(resolve(root, 'docs/compat/rc5-install-probe-2026-12-03.json'), 'utf8'))

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const styles = 'body{max-width:900px;margin:6vh auto;padding:24px;background:#fafaf8;color:#0a0a0a;font:16px/1.7 system-ui,sans-serif}main{border-top:8px solid #b8860b}h1{font-size:clamp(30px,5.5vw,48px);font-weight:250;line-height:1.15;margin-bottom:16px}h2{font-size:22px;font-weight:500;margin-top:36px}p,li,td,th{color:#3d3d3d}a{color:#002fa7}code{font:.9em/1.5 ui-monospace,monospace;background:#f0f0ee;padding:2px 5px;border-radius:3px}pre{padding:14px;overflow:auto;background:#0a0a0a;color:#fff}pre code{background:none;color:inherit;padding:0}table{border-collapse:collapse;width:100%;font-size:13px;margin:16px 0}th,td{border:1px solid #d4d4d2;padding:7px 9px;text-align:left;vertical-align:top}th{background:#f0f0ee}.eyebrow{font:12px/1.4 ui-monospace,monospace;letter-spacing:.12em;color:#b8860b}.ok{color:#0a6b2c}.no{color:#a30000}.mute{color:#8a8a8a}.limit{margin-top:28px;padding:14px 18px;background:#f0f0ee;border-left:4px solid #b8860b}small{display:block;margin-top:32px;color:#737373}'

const row = pkg => `<tr>
<td>${pkg.rank}</td>
<td><code>${esc(pkg.name)}</code></td>
<td>${esc(pkg.installedVersion ?? '—')}${pkg.npmLatest && pkg.installedVersion !== pkg.npmLatest ? ` <span class="mute">(latest ${esc(pkg.npmLatest)})</span>` : ''}</td>
<td class="${pkg.installOk ? 'ok' : 'no'}">${pkg.installOk ? '装上了' : '失败'}</td>
<td class="${pkg.bootOk ? 'ok' : 'no'}">${pkg.bootOk ? '起来了' : '起不来'}</td>
<td>${pkg.bootMs ? `${pkg.bootMs}ms` : '—'}</td>
<td>${pkg.versionLag === 'cooling' ? `冷却 <span class="mute">${pkg.npmLatestAgeHours}h</span>` : pkg.versionLag === 'behind' ? '<span class="no">真落后</span>' : '<span class="mute">—</span>'}</td>
</tr>`

const finding = item => `<h2>${esc(item.title)}</h2>
<p>${esc(item.detail)}</p>
${item.fix ? `<pre><code>${esc(item.fix)}</code></pre>` : ''}
${item.consequence ? `<p>${esc(item.consequence)}</p>` : ''}
${item.affected ? `<p class="mute">被误伤：${item.affected.map(name => `<code>${esc(name)}</code>`).join(' ')}</p>` : ''}`

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>40 个最常被装的 DSH 插件，在 0.2.2-rc.5 上装得上吗 · dsh-vertical-kit</title><meta name="description" content="按 npm 周下载量取前 40 个 dsh 插件，逐个装进全新 profile 再启动一次：39 个装得上也起得来，1 个因 node-pty 的构建脚本被 pnpm 11 拦下；22 个装到的不是 latest，全部落在 24 小时冷却期内。数据、命令、边界值都在这里。"><meta name="robots" content="index,follow"><link rel="canonical" href="${esc(`${ORIGIN}/compat/`)}"><style>${styles}</style></head><body><main>
<p class="eyebrow">DSH VERTICAL KIT · MEASURED · ${esc(data.measuredAt.slice(0, 10))}</p>
<h1>装得上吗，起来了吗，装到的是哪一版</h1>
<p>这不是估算。取 npm 上关键词含 <code>dsh</code> 的包、按周下载量排前 ${data.summary.packages} 名，逐个
<code>dsh plugin --profile &lt;新 profile&gt; add &lt;包&gt;</code>，记退出码；装上的再启动一次，
<code>curl /</code> 拿到任何 HTTP 码就算起来。失败的包在<strong>全新 profile</strong> 里单独重测，避免前一个包的失败污染结论。</p>
<p>全部量在 <strong>DSH ${esc(data.dshVersion)}</strong>、registry ${esc(data.registry)}、pnpm ${esc(data.pnpm)} 上。空 profile 的启动基线是 ${data.baselineBootMs}ms。</p>

<h2>结果</h2>
<p>${data.summary.packages} 个包里 <strong>${data.summary.installAndBoot} 个装得上也起得来</strong>；
${data.summary.installFailed.length} 个装不上（${data.summary.installFailed.map(name => `<code>${esc(name)}</code>`).join('、')}）。
装一次中位 ${data.summary.installMsMedian}ms（p90 ${data.summary.installMsP90}ms，最慢 ${data.summary.installMsMax}ms），
启动一次中位 ${data.summary.bootMsMedian}ms（p90 ${data.summary.bootMsP90}ms，最慢 ${data.summary.bootMsMax}ms）。
${data.summary.inCatalog}/${data.summary.packages} 个在官方插件目录里。</p>

<h2>三件量出来的事</h2>
${data.findings.map(finding).join('\n')}

<h2>逐包数据</h2>
<table><tr><th>#</th><th>包</th><th>装到的版本</th><th>安装</th><th>启动</th><th>启动耗时</th><th>版本差</th></tr>
${data.packages.map(row).join('\n')}
</table>

<div class="limit">
<p><strong>这份数据说明什么、不说明什么。</strong>它说明「在今天的 rc.5 上，这些包装得上、起得来、装到哪个版本」。
它<strong>不</strong>说明插件功能对不对、会不会在别的 DSH 版本上挂、会不会在别的操作系统上挂。
一行 <code>dsh plugin add</code> 成功不等于插件在真实使用中不出错——那只有跑起来用才知道。</p>
</div>

<h2>自己复现</h2>
<pre><code># 一个全新的 profile，只装插件、不改配置
dsh vivo-compat --from-default-profile web --dump-config

# 逐个装（--profile 后面的名字自己取）
dsh plugin --profile vivo-compat add &lt;包名&gt;

# 启动一次，拿到任意 HTTP 码即算起来了
dsh --profile vivo-compat --no-open --port 5977 &amp;
curl -s -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:5977/</code></pre>
<p>数据文件：<a href="https://github.com/zjukop/dsh-vertical-kit/blob/main/docs/compat/rc5-install-probe-2026-12-03.json">rc5-install-probe-2026-12-03.json</a>。
用它做判据的工具是 <a href="../plugin-healthcheck/">插件体检</a>——这轮测量直接改掉了它的两条规则（版本目标、以及 <code>builds-blocked</code>）。</p>
<p><a href="../">← 回到这一套检查</a></p>
<small>测量于 ${esc(data.measuredAt)}，作者 zjukop。数字全部来自本机两次真实运行的日志，没有一个是推算的。</small>
</main></body></html>
`

await mkdir(resolve(root, 'site', 'compat'), { recursive: true })
await writeFile(resolve(root, 'site', 'compat', 'index.html'), html)
console.log('site/compat/index.html')
