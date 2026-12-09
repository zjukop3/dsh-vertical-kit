# 这些包出现在哪里（以及为什么这一页要存在）

影响力不是「发布」这一步，而是「别人在自己的目录里找到你」。这一页记的是事实，不是愿景：
每个目录 / 列表 / 注册表，投了什么、状态如何、结果如何。没写日期的不算存在。

## 已收录

| 目录 | 形式 | 内容 | 状态 |
|---|---|---|---|
| [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) | 每个插件一份 `data/plugins/*.yml` | 36 条（29 个检查 + 5 个 verify-kit 检查 + review-outbox + package-check） | 已合并 |

最后一条 [PR #18341](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18341)（`dsh-plugin-package-check`）
于 2026-11-24 合并，落在 `category: dev`。

`dsh-check-suite` 仍不在其中：它是纯聚合包（该目录第 7 条不收），这是规则，不是遗漏。

## 已提交、等回复

| 目录 | 提交 | 日期 | 内容 |
|---|---|---|---|
| [whyihaveyou/dsh-suite](https://github.com/whyihaveyou/dsh-suite) | [#228](https://github.com/whyihaveyou/dsh-suite/issues/228) | 2026-11-24 | `dsh-document-check`（32 个检查一条工具） |
| [walkinglabs/awesome-deepseek-harness-plugins](https://github.com/walkinglabs/awesome-deepseek-harness-plugins) | [#163](https://github.com/walkinglabs/awesome-deepseek-harness-plugins/issues/163) | 2026-11-24 | `dsh-document-check` |
| [white0dew/awesome-dsh-plugins](https://github.com/white0dew/awesome-dsh-plugins) | [#46](https://github.com/white0dew/awesome-dsh-plugins/issues/46) | 2026-11-24 | `dsh-document-check` |

## 提给上游的意见

| 位置 | 内容 | 日期 |
|---|---|---|
| [awesome-dsh-plugin#18455](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/issues/18455) | `contributing.md` 的规则比实际合并的严格：全量 12,960 份条目里有 91 份按实践写、44 份连示例的行内注释一起抄、3 份是 JSON | 2026-11-24 |
| [awesome-dsh-plugin#18834](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18834) | 上述 issue 的回复（维护者 fkysly：「glad to take a doc PR doing both (1) and (2)」）→ 提了文档 PR：把「CI 自动检查」与「维护者阅读」分开列，示例 YAML 去掉注释，加一行本地自查命令 | 2026-11-25 |

## 修到别人仓库里的东西（2026-12-02 起）

| 位置 | 内容 | 状态 |
|---|---|---|
| [dsh-context#287](https://github.com/bowenliang123/dsh-context/issues/287) | 源码树没有 `lib/`，`main` 却指向它 → 从源码装必然没有入口。附本机实测的完整修法（构建 1.8s、装包 837ms、启动 401） | open |
| [dsh-noema#5](https://github.com/ZSeven-W/dsh-noema/issues/5) | 同一类：`main` 指向未提交的构建产物 | open |
| [awesome-dsh-plugin#2582 评论](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/issues/2582) | 在 27 条评论的兼容性线程里给出 12 个坏插件中的 4 个的静态分类，并指出 `dsh-desktop` 其实是 Electron 应用（`dsh: {}`），不该混进「启动崩溃」 | 已发 |
| [dsh-context#287 更正](https://github.com/bowenliang123/dsh-context/issues/287) | 我的前提错了：作者回「not installable from source, by design」。已公开更正并实测 npm 路径装得上、起得来 | 已被作者关闭，我更正 |
| [awesome-dsh-plugin#2582 第二条评论](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/issues/2582) | 带表格的更正：12 个里 6 个 npm 已发布，逐个装进干净 profile 全部起得来；另外 6 个只有 git 源，四类根因才适用 | 已发 |

## 观察到的竞争

同一个目录里，同类「文档检查」在被别人陆续提交：`dsh-lc-doc-check`、`dsh-gongwen-word-check`、
`dsh-gongwen-flow-check`、`dsh-customs-doc-check`、`dsh-construction-doc-check`、`dsh-pipeline-check`。
它们的共同点是**一个体裁一个包、一个明确的读者**（公文、海关、施工资料）。这一对比说明：
29 个检查横向铺开不如「某一类人一看就知道是自己那份文件」的纵向切入。

## 还没做、也不假装做了的事

- 没有任何外部 issue 或 PR 提到过这些包（采用率 0，2026-11-24）。
- npm 上周下载 14,668 次，时间序列证明是自动化流量（发布当天起爆、之后每天 30–60），不是人。
- 自上而下投放（往 6 个目录批量提交 35 个条目）没做，也不打算做：那是噪音，不是影响力。

## 2026-12-03：一次真实的安装探测，和它改掉的两条规则

40 个按周下载量取的前 40 个 npm `dsh` 包，逐个装进 `--from-default-profile web` 建的空 profile，
再启动一次。数据在 `docs/compat/rc5-install-probe-2026-12-03.json`，页面 `/compat/`。

- **39/40 装得上也起得来**；唯一装不上的是 `dsh-bash-terminal-ts`（`node-pty` 的 postinstall 被 pnpm 11 拦下）。
- **一次 `ERR_PNPM_IGNORED_BUILDS` 会卡死整个 profile**：同一 profile 内接着装 10 个无关包，10/10 失败；
  那 10 个在全新 profile 里 10/10 成功。修法是 profile 的 `pnpm-workspace.yaml` 里 `allowBuilds`。
- **装到的版本不会是 npm 的 latest**：22 个装到的不是 latest，22 个全部落在 24 小时冷却期里，真落后 0 个。
- 我自己刚发的三个版本也装不到（默认路径落到 43 小时前那一版）——作者和用户撞的是同一堵墙。

规则因此改了：`version-behind` 的目标从 `dist-tags.latest` 改成「发布满 24 小时的最新版」，
新增 `version-immature`（info，只说还要等多久）与 `builds-blocked`；顺带修掉 `patch-empty`
对行尾注释的误报（`dsh-pet`，39,830 次/周）。

| 位置 | 内容 | 状态 |
|---|---|---|
| [awesome-dsh-plugin#21964](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21964) | `contributing.md` 加 8 行：发版后 24 小时内装不到自己的版本；原生依赖会卡死整个 profile | CI 通过（check + Submission gate），待合 |
| [awesome-dsh-plugin#21970](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21970) | 收录 `dsh-plugin-healthcheck`（36 个条目里此前没有它） | CI 通过，待合 |
| [awesome-dsh-plugin#2582 第三条评论](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/issues/2582) | 把这次测量接回这条 27 条评论的线程：39/40 可用；「N 个装不上」可能是 1 个根因 + N−1 个受害者 | 已发 |
| npm `dsh-plugin-healthcheck@0.3.1` | 16 条规则，281/281 条双向测试 | 已发 |
