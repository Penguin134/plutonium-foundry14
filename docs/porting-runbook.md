# 追更与迁移运维手册（Porting Runbook）

本手册说明 `plutonium-foundry14` 两条构建轨道的日常操作、故障排查与轨道切换流程。

---

## 1. 日常社区轨（`community`）追更流程

当 `5eTools-Plutonium-CN/Plutonium-CN-Next` 与 `TheGiddyLimit/plutonium-next` 均有对应版本时，保持默认 `community` 轨：

1. 修改 `upstream.json`：
   - `track`: `"community"`
   - `community.tag`: 新的社区 tag（如 `"2.20.8.cn.1"`）
   - `official.tag`: 对应的官方 tag（如 `"v2.20.8"`）
   - `releaseVersion`: 按 `<community.tag>.<rev>` 递增（如 `"2.20.8.cn.1.1"`；同上游仅修补丁时递增 `<rev>`，如 `"2.20.8.cn.1.2"`）
   - 若社区包本身也已验证稳定，建议同步推进 `portFallback.referenceCommunityTag` 和 `portFallback.referenceOfficialTag`，为未来应急轨保留最新基准。
2. 本地验证与安装：

```bash
npm ci
npm test
npm run build
npm run install:local
```

3. 确认 `node scripts/build.mjs` 输出 8/8 `[PASS]` 后提交并发布（方式见 [README.md](../README.md)）：

```bash
git add upstream.json
git commit -m "chore(release): bump upstream.json to 2.20.8.cn.1.1"
git tag v2.20.8.cn.1.1
git push origin main v2.20.8.cn.1.1
```

---

## 2. 社区断更时切入 `official-port` 官方应急轨

当官方 `TheGiddyLimit/plutonium-next` 已发布新版本（例如 `v2.20.8`），而社区中文包尚未跟进时，使用 `official-port` 轨。该轨道通过对齐 `(refOfficial, refCommunity)` 差分推断拆分规则、CN 辅助函数与翻译字典，投影到目标官方版本，并在 `.cache/search-index-tools/` 隔离安装 `5etools-utils` 与 `commander` 重新生成 `search/index-foundry.json`（不会把 `node_modules` 带入 `dist/plutonium-cn.zip`）。

### 2.1 本地构建与验证

不改 `upstream.json` 先试跑：

```bash
node scripts/build.mjs \
  --track official-port \
  --release-version 2.20.8.0.1 \
  --official-tag v2.20.8 \
  --ref-community-tag 2.20.7.cn.1 \
  --ref-official-tag v2.20.7 \
  --mirror-ref cn2.0
```

若已有本地 `5etools-cn` 镜像目录（包含 `js/` 与 `data/`），可改用 `--mirror-dir /path/to/5etools-cn` 跳过远程拉取：

```bash
node scripts/build.mjs \
  --track official-port \
  --release-version 2.20.8.0.1 \
  --official-tag v2.20.8 \
  --ref-community-tag 2.20.7.cn.1 \
  --ref-official-tag v2.20.7 \
  --mirror-dir "D:\path\to\5etools-cn"
```

PowerShell 5.1 请将上述多行参数合并为单行或使用反引号 `` ` `` 换行。

确认 8/8 `[PASS]` 且 `dist/port-report.json` 中指标正常后，可将对应字段写回 `upstream.json` 并运行 `npm run build:port` 与 `npm run install:local`。

### 2.2 GitHub Actions `workflow_dispatch`

推荐先执行一次演练（`dry_run: true`），确认 CI 环境构建与校验全绿后再正式发布：

1. 进入 **Actions → Release → Run workflow**（分支选择 `main`）。
2. 填入参数：
   - `track`: `official-port`
   - `release_version`: `2.20.8.0.1`
   - `official_tag`: `v2.20.8`
   - `ref_community_tag`: `2.20.7.cn.1`
   - `ref_official_tag`: `v2.20.7`
   - `dry_run`: 首次勾选 `true`；确认日志与 Release Notes 无误后改为 `false` 正式发布。
3. 正式运行时，`release.yml` 会严格遵循「先测试 + 构建 + 8/8 校验通过，再提交 `upstream.json [skip ci]` 到 `main`、创建并推送 `v2.20.8.0.1` tag、上传 Release 资产」的顺序。

---

## 3. 上游大幅重构时使用 `patch/port-overrides.json` 微调并复验

`patch/port-overrides.json` 默认为空模板：

```json
{
  "spanOverrides": {},
  "codeChanges": [],
  "skipImports": []
}
```

当 `official-port` 构建后 `scripts/verify.mjs` 报错时，按报错项定位：

- **`ast-syntax`**：某段投影后的 `codeChange` 或拆分边界错位，检查 `dist/plutonium-cn/js/Bundle.js` 对应行号。
- **`imports-integrity`**：某个被外置的模块在镜像/参考包中导出签名已变，或错误拆分了不兼容的段。
- **`unresolved-diff`**：新版本中新增了未导出的符号引用，或某个 `$N` 后缀重命名未命中。

### 可用覆盖字段（与 `scripts/port-official.mjs` 一致）

1. **`spanOverrides`**：键可以是参考版 `Bundle.js` 的 `refStart` 行号字符串，或该段内的 import specifier（如 `"./5et/filter/filter-constants.js"`）。支持以下字段：
   - `"skip": true` — 跳过该外置段，保留官方内联代码
   - `"refStart"` / `"refEnd"` — 覆盖参考段行号范围
   - `"imports"` — 覆盖替换用的 `import` 语句数组
   - `"startAnchors"` / `"endAnchors"` — 覆盖边界锚点行数组
2. **`codeChanges`**：手动补充或修正行级替换，每项支持：
   - `"a"`（或 `"from"`）：官方原行（去首尾空白）
   - `"b"`（或 `"to"`）：目标替换行（空字符串表示将该行置空，保留 1-to-1 行号对齐而不删除行索引）
   - `"refLine"`（可选）：参考版行号，在投影位置 ±30 行窗口内匹配最近一处
   - `"all": true`（可选）：替换所有未删除且未修改的匹配行
   - 若同时省略 `refLine` 与 `all`，仅当该行在保留代码中唯一出现时生效
3. **`skipImports`**：字符串数组，包含要跳过的 import 语句全文或 specifier；当某段内全部 import 均命中 `skipImports` 时，该段不会被外置。

示例：

```json
{
  "spanOverrides": {
    "./5et/example/module.js": {
      "skip": true
    }
  },
  "codeChanges": [
    {
      "a": "const foo = bar();",
      "b": "const foo = barCn();",
      "refLine": 12345
    }
  ],
  "skipImports": []
}
```

### 复验命令

修改 `patch/port-overrides.json` 后重跑构建（`.cache/downloads/` 会复用缓存压缩包），并可单独复跑 `verify.mjs`：

```bash
node scripts/build.mjs --track official-port --release-version 2.20.8.0.1 --official-tag v2.20.8 --ref-community-tag 2.20.7.cn.1 --ref-official-tag v2.20.7 --mirror-ref cn2.0

node scripts/verify.mjs --module-dir dist/plutonium-cn --overlay-dir overlay --official-bundle .cache/extracted/official-v2.20.8/plutonium/js/Bundle.js --zip dist/plutonium-cn.zip --repo Penguin134/plutonium-foundry14 --version 2.20.8.0.1 --track official-port
```

全部 8 项输出 `[PASS]` 后，将 `patch/port-overrides.json` 与 `upstream.json` 一并提交（下一轮社区包追平后，可评估清空已不再需要的临时覆盖项）。

---

## 4. 社区恢复更新后平滑切回 `community` 轨

Foundry VTT v14 的 `isNewerVersion(v1, v0)`（位于 `common/utils/helpers.mjs:929-964`，仓库实现见 [scripts/lib/version.mjs](../scripts/lib/version.mjs)）按 `.` 拆分版本号后逐段比较：

- 当对应段都是数字时，按数值比较（因此 `10 > 9`）。
- 至少一侧非数字时，按字符串字典序比较（因此 `"cn" > "0"`）。

因此对同一上游版本 `X.Y.Z`，应急轨任意修订号均严格小于社区轨：

```text
2.20.8.0.1 < 2.20.8.0.2 < 2.20.8.0.10 < 2.20.8.cn.1.1
```

Foundry 客户端可直接识别 `2.20.8.cn.1.1` 为更新版本并自动平滑升级，无需手动卸载或改写版本号。

### 切回步骤

1. 更新 `upstream.json`：
   - `track`: `"community"`
   - `releaseVersion`: `"2.20.8.cn.1.1"`
   - `community.tag`: `"2.20.8.cn.1"`
   - `official.tag`: `"v2.20.8"`
   - 同步更新 `portFallback.referenceCommunityTag` 与 `portFallback.referenceOfficialTag` 为 `"2.20.8.cn.1"` 与 `"v2.20.8"`
2. 如此前为应急轨临时添加过 `patch/port-overrides.json` 覆盖项，切回社区轨后可按需清理并复核（`apply-patches.mjs` 在 `community` 轨不读取 `port-overrides.json`）。
3. 执行 `npm test && npm run build`（PowerShell 5.1 用 `;` 分隔并检查 `$LASTEXITCODE`）确认 8/8 `[PASS]`，再通过推送 `v2.20.8.cn.1.1` tag 或 `workflow_dispatch` 发布。
