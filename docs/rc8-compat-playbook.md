# DSH 插件在 rc.8 之后装不上/起不来：四类根因与各自的修法

这份文档不是猜的。每一类都在本机复现过，或者用 GitHub API 把仓库内容拉下来核对过。
起因是目录里那个 27 条评论的兼容性 issue（awesome-dsh-plugin#2582）：22 个最高星插件里
12 个在 rc.8 上装不上/起不来，10 个正常。

## 一句话结论

**「装不上」几乎总是三件事之一：构建产物没提交、构建脚本被 pnpm 11 的 allowBuilds 拦、
入口指向不存在的东西。**「起不来」更多是运行时 API 变化，静态判不出来。

## 四类根因

### ① 入口指向未提交的构建产物（最常见，也最容易验）

仓库里只有 `src/`，`main` 却写着 `lib/index.js`：

```
bowenliang123/dsh-context   main=lib/index.js   仓库目录：src/ tests/ scripts/ …   没有 lib/
ZSeven-W/dsh-noema          main=…              仓库目录：src/ npm/ scripts/ …       没有 lib/ 也没有 dist/
```

从源码安装（`dsh plugin add github:owner/repo`）之后，`lib/index.js` 不存在 → 启动即崩。
**核对一条命令就够**（不需要装）：

```sh
gh api repos/<owner>/<repo>/contents/ --jq '.[].name'    # 有没有 lib/ 或 dist/
gh api repos/<owner>/<repo>/contents/package.json --jq '.content' | base64 -d | jq -r '.main'
```

三种修法，按推荐度排序：

1. **把构建产物提交进仓库**（`lib/` 或 `dist/`），并在 `files` 里包含它。代价是仓库里多了
   构建产物，收益是「从源码装」这条路径从此不需要构建设备。
2. **发预构建 tarball 到 GitHub Release，并在目录条目里加 `tarball:` 字段** ——目录明确
   支持这条路，专门给「源码装不起来」的插件。目录侧改的是 `data/plugins/<owner>__<repo>.yml`。
3. 加 `"prepare": "tsdown"` 之类的构建脚本。**注意**：pnpm 11 会拦住它，需要用户在自己的
   `pnpm-workspace.yaml` 里加 `allowBuilds` 键；本机实测 `dsh plugin add` 会直接把这句话打出来：

   ```
   dsh: git-hosted plugins build on install via their prepare script, which pnpm blocks
   until allowed — add the exact key pnpm printed above under allowBuilds in
   <profile>/pnpm-workspace.yaml, then re-run
   ```

   这条路对「第一次装的人」不友好：装一个插件要先改一次配置。

### ② 入口是 TypeScript 源码

`main`/`exports` 直接指向 `.ts`。rc.8 起 Node 对 `node_modules` 下的代码不再做类型剥离
（`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`），于是启动即崩。

**注意一个坑（我自己踩过）**：`exports` 里的 `"types": "./lib/index.d.ts"` **不是**运行时入口。
`.d.ts` 只是类型声明，Node 永不加载它。把 types 条件当入口，会把一批完全正常的插件判成坏插件
（本机 10 个插件瞬间全红）。

修法：入口指向已编译的 `.js`；`.d.ts` 只放在 `types` 条件或 `types` 字段里。

### ③ 构建脚本被 allowBuilds 拦（这是安装环境，不是插件缺陷）

见 ①³。要让别人「装上就能用」，就别依赖构建期：提交产物或发 tarball。

### ④ 声明与实际不符（engines.dsh）

```sh
gh api repos/<owner>/<repo>/contents/package.json --jq '.content' | base64 -d | jq '.engines'
```

`engines.dsh` 写 `<0.2.0` 而当前是 `0.2.2-rc.5`，在有些工具眼里就是「不兼容」。缺 `engines.dsh`
则连判断依据都没有。修法：补/更新范围——**声明错了比没写更糟**，因为它会让下游工具把你标红。

## 已验证的修法（2026-12-02，本机跑通，含启动）

拿 `bowenliang123/dsh-context` 做的完整实验，结论是**「构建一次 → 发 tarball」这条路可行**：

```sh
# 1. 仓库里没有 lib/，main 却指向它
curl -sL https://api.github.com/repos/bowenliang123/dsh-context/tarball/HEAD | tar -xz
cd bowenliang123-dsh-context-*/ && jq -r .main package.json      # lib/index.js
ls lib 2>/dev/null || echo '没有 lib/ —— 从源码安装后入口不存在'

# 2. 构建一次（2 分钟）
pnpm install --ignore-scripts && npx tsdown
ls lib        # client.js  index.d.ts  index.js

# 3. 打包 → 装进一个干净的 profile → 启动
pnpm pack                       # dsh-context-0.90.0.tgz
dsh <newprofile> --from-default-profile web --dump-config
dsh plugin --profile <newprofile> add ./dsh-context-0.90.0.tgz     # Done in 837ms
dsh <newprofile> --port 3092 --no-open                             # GET / → 401（服务起来了）
ls ~/.dsh/profiles/<newprofile>/node_modules/dsh-context/lib        # 三个文件都在
```

实测数据：源码树无 `lib/`；构建产出 233 KB；`pnpm install --ignore-scripts` 用了 2 分 11 秒；
装 tarball 用 837 毫秒；启动后 `GET /` 返回 401（= 服务起来了，只是要 token）。

所以给作者的建议顺序是：**发 release tarball + 目录条目加 `tarball:`**（改动落在他自己的发布流程
和目录数据上，不往 git 历史里塞产物），其次才是提交 `lib/`。

## 自查工具

本仓的 `dsh-plugin-healthcheck` 就是按这四类做的：

```sh
npx dsh-plugin-healthcheck --dsh <你在跑的版本>          # 扫本机所有 profile
npx dsh-plugin-healthcheck --profile desktop --json
```

它只读本机 `node_modules`，不联网、不执行插件代码。**它不判断「能不能起来」**——
运行时崩溃只有跑一次才知道。

## 给自己的规矩

- 报「某某插件坏了」之前，先给出：哪一类根因、核对用的命令、以及输出。没有这三样就是猜测。
- 修别人的仓库时，**先看能不能用 `tarball:` 这条路解决**——那个改动落在目录数据上，不需要
  对方仓库的构建环境，也不会把构建产物塞进他的 git 历史。
