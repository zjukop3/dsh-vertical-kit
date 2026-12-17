# dsh-plugin-healthcheck

**这个 profile 里，哪些插件会在下次 DSH 升级时挂。**

## 前置要求

- Node ≥ 22.19（本包只读本机文件，不联网）
- 一个装过插件的 DSH profile：`~/.dsh/profiles/<name>/node_modules`（用 `DSH_HOME` 可改根目录）
- 想知道「会不会挂」，需要给出目标 DSH 版本：`--dsh 0.2.2-rc.5`（不给就只查「装不装得上」）

一条命令，读本机真实状态：

```sh
npx dsh-plugin-healthcheck --dsh 0.2.2-rc.5            # 扫所有 profile
npx dsh-plugin-healthcheck --profile desktop --dsh 0.2.2-rc.5
npx dsh-plugin-healthcheck --json --dsh 0.2.2-rc.5     # 机器可读
npx dsh-plugin-healthcheck --online --dsh 0.2.2-rc.5   # 额外查「落后于 npm 最新版」
```

输出是逐条可操作的事实，不是评分：

```
desktop: 10 个插件，2 个会挂
  error dsh-lsp-actions@0.5.6  engines-mismatch  engines.dsh 是 >=0.1.2-rc.1 <0.2.0，装着的 DSH 是 0.2.2-rc.5
  warn  dsh-purge-community@1.7.25  bin-name-mismatch  bin 的键是 dsh-purge，没有一个是包名——`npx dsh-purge-community` 会 404
```

### 你应该看到

干净时最后一行是 `合计 N 个插件，0 个会挂`，退出码 `0`；有问题时每个问题一行，最后一行给出总数，
退出码 `1`：

```
合计 94 个插件，2 个会挂（目标 DSH 0.2.2-rc.5）
echo $?   # 1
```

退出码：`0` 干净，`1` 有会挂的插件，`2` 用法/读取错误——可以直接接 CI。

## 它判定什么规则

| 问题 | 规则 | 级别 |
|---|---|---|
| 声明支持的 DSH 范围是否包含你在跑的版本 | `engines-mismatch` | error |
| 有没有写 `engines.dsh`（没写就只能靠运气） | `engines-missing` | warn |
| 能不能装：`dsh.bundle.patch` 声明、文件在、挂的是自己 | `bundle-missing` / `patch-missing` / `patch-name-mismatch` | error / warn |
| 入口是否存在、是不是 TypeScript 源码（rc.8 起会被 Node 拒绝） | `entry-missing` / `ts-entry` | error |
| `npx <包名>` 会不会 404 | `bin-name-mismatch` | warn |
| 平台门槛：`dsh.bundle.platforms` 不含本机平台（装配期抛错，装得上也起不来） | `platform-mismatch` | error |
| 落后于「今天装得到的版本」（`--online`） | `version-behind` | warn，附升级命令 |
| npm 上有新版，但还在 pnpm 的 24 小时冷却期里（`--online`） | `version-immature` | info，只说「还等多久」 |
| npm 上根本没有这个包——只能从 git 源装，构建一挂就没人能装（`--online`） | `not-published` | warn |
| 依赖要跑安装脚本、而这个 profile 没批 `allowBuilds`——之后每一次 `dsh plugin add` 都会失败 | `builds-blocked` | warn，附 `pnpm-workspace.yaml` 的修法 |

**不回答「能不能真的跑起来」。** 那是运行时问题，只有跑一次才知道（生态里已有工具在做这件事）。
本工具的取舍是：**装得上、声明兼容、入口正确**这三类问题占实际故障的大头，而且能离线秒判。

## 判据从哪来

- 目录的收录规则（`dsh.bundle.patch` 是第一号打回理由）；
- 生态里公开的 rc.8 兼容性回归：12 个高星插件在 rc.8 上装不上/起不来，根因是未编译的
  TypeScript 入口与构建脚本被 pnpm 11 的 `allowBuilds` 拦住；
- 目录自己的 issue：列出版本最多滞后 24 小时。
- **pnpm 11 的发布冷却期是 24 小时**：实测（2026-12-03，DSH 0.2.2-rc.5 自带 pnpm 11.28.5）
  `pnpm add dsh-mobile-plugin` 装到 `0.5.153`（发布 25.00h），跳过 `0.5.154`（22.14h）；
  `dsh-agent-compare` 落在 `3.4.1`（84.5h），跳过 `3.6.1`（23.2h）。所以在线目标不是
  `dist-tags.latest`，而是「发布满 24 小时的最新版」——否则给出的升级命令当天装不上。

## 一次真实的在线输出

在一个 `--from-default-profile web` 的空 profile 里装了 9 个 npm 上的 dsh 插件后跑
`plugin-healthcheck --profile <name> --dsh 0.2.2-rc.5 --online`（2026-12-03）：
`dsh-context@0.90.0` 报 `version-immature`（npm 0.90.1 发布 7.4h，还差 16.6h），
而不是让它去升一个今天装不到的版本；`dsh-pet@0.4.9` 因为已经发布 18 天，一句话都不说。

## 装进 DSH

```sh
dsh plugin --profile <name> add dsh-plugin-healthcheck
```

装好后同一个诊断也在 `POST /plugin-doctor/api` 上：`{"profile": "/path/to/profile", "dsh": "0.2.2-rc.5"}`。

## 和已有的 dsh-plugin-doctor 有什么区别

npm 上 `dsh-plugin-doctor` 这个位置已经有人占了（Xrainsmile/DSH-Plugin-Doctor，2026-08 起，v0.1.1）。查过之后我才知道，所以这里把它写清楚，而不是假装没有：

|  | 既有 dsh-plugin-doctor | 这个包 |
|---|---|---|
| 形态 | 独立 CLI（`commander` + `tar`/`yaml`/`semver`） | **DSH 插件**：`dsh plugin add` 装得上，并注册 agent 工具 `plugin_healthcheck` |
| 自身声明 | `dsh: {}` 空、无 `engines.dsh` —— 按目录规则它自己不算可安装的 DSH 插件 | `dsh.bundle.patch` + `engines.dsh` 齐全（本工具自己的判据也过） |
| 判据 | 兼容性、安全、隔离安装、回滚 | 只做一件事：**这个 profile 里的插件会不会在下次升级时挂**，判据全部来自 `engines.dsh` 与安装面 |
| 维护 | 最后推送 2026-08-19，0 星，603 次/月下载 | 本仓同仓维护，随判据迭代 |

如果你要的是隔离安装与回滚，用它；要的是「升级前先知道哪几个会挂、并且能被 agent 直接调用」，用这个。

## 诚实边界

- 只认 `engines.dsh` 的**声明**。声明了不支持但实际能跑的插件会被报出来——那是声明错了，值得改。
- 不联网时不检查「落后于 npm 上最新版」。
- 不执行插件代码，不读 registry 的私有信息。

## 遇到问题

诊断结果看着不对（比如它报了一个你认为能跑的插件），把那一行连同 `--json` 输出贴到
[dsh-vertical-kit issues](https://github.com/zjukop3/dsh-vertical-kit/issues)——判据在
`src/index.js` 的 `RULES` 里，一条规则一个用例，改起来很快。

MIT。
