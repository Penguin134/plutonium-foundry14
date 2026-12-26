# plutonium-foundry14

面向 Foundry VTT v14 的 `plutonium-cn` 轻量化补丁叠加与双轨构建发布仓库（Git 跟踪内容严格小于 1 MB）。构建产物保持模块 `"id": "plutonium-cn"` 不变，并将 `module.json` 的更新源指向本仓库，避免在 Foundry 中误点更新后被上游社区包覆盖补丁。

## Foundry VTT 安装链接

在 Foundry VTT 的「安装模块」→「清单 URL」中填入：

```text
https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json
```

## 解决的核心问题

- **隐藏 5etools 残留骰子盒（修复右侧 31px 空栏与展开宽面板）**：通过 `overlay/css/patch-rollbox-min.css` 彻底隐藏未设样式的 `body > button.rollbox-min` 与 `body > div.rollbox`，消除左下角残留箭头与右侧留白/错位面板，并自动注册到 `module.json` 的 `styles`。
- **`js/Bundle.js` 漏导修复**：自动补全 `PILL_STATE__IGNORE`（来自 `./5et/filter/filter-constants.js`）以及 `BrewUtilRegistry`、`ScaleCreatureDamageExpression`、`ScaleCreatureUtils`。
- **战利品图标常量缺失修复**：当 `js/Bundle.js` 引用 `_IMG` 且未声明时，自动补全 `const _IMG = "icons/containers/chest/chest-worn-oak-tan.webp";`。
- **`js/5et/render.js` 语法错误修复**：将裸标识符 `getSectionTitle_(船体)` 修复为 `getSectionTitle_("船体")`。
- **`packs/macros` LevelDB 补全**：从官方同版本包同步 `packs/macros`，并在同步成功后移除旧版 `packs/macros.db`。
- **官方资源与兼容性同步（`community` 轨）**：按 `upstream.json` 开关同步官方 `css/main.css`（及 `.map`）、`compatibility` 与 `relationships.systems`。
- **防误更新覆盖**：将 `manifest`、`download`、`url`、`bugs`、`changelog` 全部重写为 `Penguin134/plutonium-foundry14`。

## 双轨版本策略与单调版本号

遵循 Foundry VTT v14 `common/utils/helpers.mjs` 中 `isNewerVersion(v1, v0)` 的分段比较规则：数字段按数值比较，非数字段按字典序比较，因此 `"cn" > "0"` 且独立修订段保证 `.10 > .9`。

| 轨道 | 版本号格式 | 示例 | 说明 |
| --- | --- | --- | --- |
| `community`（默认） | `X.Y.Z.cn.M.N` | `2.20.7.cn.1.1` | 基于 `5eTools-Plutonium-CN/Plutonium-CN-Next`，叠加官方 CSS/兼容性与全部补丁 |
| `official-port`（应急） | `X.Y.Z.0.N` | `2.20.8.0.1` | 社区断更时，基于 `TheGiddyLimit/plutonium-next` 差分迁移并重建中文搜索索引 |

单调递增示例：

```text
2.20.7.cn.1 < 2.20.7.cn.1.1 < 2.20.7.cn.1.10 < 2.20.8.0.1 < 2.20.8.0.10 < 2.20.8.cn.1.1 < 2.20.9.0.1
```

> **关于 `flags.attributions`**：上游社区仓与官方仓对应的 attributions 链接均已返回 404，`scripts/apply-patches.mjs` 会在构建时自动移除 `flags.attributions`（若 `flags` 对象随后为空，则一并删除）。

## 本地常用命令

环境要求：Node.js `>=22.18.0`。

```bash
# 安装核心依赖（@babel/parser、@babel/traverse）
npm ci

# 运行全部单元测试
npm test

# 按 upstream.json 构建默认社区轨并执行 8 项 verify.mjs 校验 + 打包 zip
npm run build

# 显式指定轨道构建（或传 --release-version 等参数覆盖）
npm run build:community
npm run build:port

# 安全部署 dist/plutonium-cn/ 到本地 Foundry（自动保留 storage/）
npm run install:local
```

构建产物位于 `dist/`（已被 `.gitignore` 忽略）：`dist/plutonium-cn.zip`、`dist/module.json`、`dist/module-foundry14.json`、`dist/patch-report.json`（以及应急轨的 `dist/port-report.json`）。

## GitHub Release 发布方式

`upstream.json` 是单一事实来源（Single Source of Truth）。

### 方式一：修改 `upstream.json` + 推送 `v*` tag

```bash
# 1. 编辑 upstream.json 更新 releaseVersion 与对应上游 tag
# 2. 本地验证
npm test
npm run build

# 3. 提交并打 tag 推送（release.yml 会严格校验 tag === "v" + upstream.json.releaseVersion）
git add upstream.json
git commit -m "chore(release): bump upstream.json to 2.20.7.cn.1.2"
git tag v2.20.7.cn.1.2
git push origin main v2.20.7.cn.1.2
```

### 方式二：GitHub Actions 手动 `workflow_dispatch`

在仓库页面进入 **Actions → Release → Run workflow**，可按需覆盖：

- `release_version`、`track`（`community` / `official-port`）
- `community_tag`、`official_tag`、`ref_community_tag`、`ref_official_tag`
- `prerelease`（标记为预发布）
- `dry_run`（仅运行测试、构建、8 项校验并输出 Release Notes，不提交、不打 tag、不发布）

非 `dry_run` 模式下，工作流会先通过全部测试与 `verify.mjs` 校验，然后才会将变更后的 `upstream.json` 以 `chore(release): bump upstream.json to <releaseVersion> [skip ci]` 提交到 `main`（仅限在 `main` 分支触发时）、确保 `v<releaseVersion>` tag 指向目标提交，并上传 `plutonium-cn.zip`、`module.json`、`module-foundry14.json`。

## 首次推送到 `Penguin134/plutonium-foundry14`

先在 GitHub 创建空仓库 `Penguin134/plutonium-foundry14`（不要勾选初始化 README/LICENSE），然后在本地执行：

```bash
git remote -v
# 若尚未配置 origin，则运行：
# git remote add origin https://github.com/Penguin134/plutonium-foundry14.git

git push -u origin main

# 如需立即触发首个 GitHub Release（以当前 upstream.json 版本为例）：
git tag v2.20.7.cn.1.1
git push origin v2.20.7.cn.1.1
```

## 运维文档

社区轨追更、官方应急轨迁移、`patch/port-overrides.json` 排障与平滑切回说明见 [docs/porting-runbook.md](docs/porting-runbook.md)。
