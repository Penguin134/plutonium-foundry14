# plutonium-cn-foundry14-v2.19.6 移植说明

本文件记录「把 plutonium-next v2.19.6 转成可导入中文内容的 plutonium-next-cn」这件事的做法、校验结果与已知限制。

---

## 1. 产物

| 项目 | 值 |
| --- | --- |
| 目录 | `plutonium-cn-foundry14-v2.19.6/`（工作区根目录） |
| 文件数 / 体积 | 1 883 个 / 137.8 MB |
| `module.json` | `id = plutonium-cn`，`version = 2.19.6`，语言 `en` + `cn` |
| 汉化覆盖率 | `js/Bundle.js` 中文字符 **9 318**（社区 2.15.6 版为 9 179），中文字符串 **1 108**（社区版 890） |
| 中文数据 | `data/` 共 612 个文件，其中 514 个来自中文 5etools 镜像（含 `ENG_name` 字段） |
| 搜索索引 | `search/index-foundry.json` 已按本版数据重新生成（18 178 条，3.92 MB） |

---

## 2. 社区汉化版的实现原理（逆向结论）

社区版并不是「翻译一遍字符串」那么简单，它的结构是：

1. **`js/Bundle.js` 被拆开重组。** Plu 官方只发布打包后的 `js/Bundle.js`（无源码）。社区用 `patch/index.json` 里的 131 条规则，按「某一行代码」为锚点把 bundle 切成若干段：
   - `5et` 段 → 整段删除，替换为 `import './5et/xxx.js'`；
   - `shared` / `art-js` 段 → 替换为 `import {…} from '../shared/…'`；
   - `fvtt` 段 → 保留在 bundle 内（2.15.6 发行版即如此）。
2. **被 import 的 `js/5et/**` 就是「5etools 中文站」的源码**（`tjliqy/5etools-cn`）。换句话说，Plu 里那部分 5etools 界面代码被换成了中文站的同源文件 —— 这是 UI 汉化的主要来源。
3. **剩下的 fvtt 代码在 bundle 内被就地翻译**（配置项 `name` / `hint` / `help`、通知文本等）。
4. **数据层**：`data/**` 整体换成中文 5etools 数据，并在每条记录上补一个 `ENG_name` 字段；bundle 里相应地把 `ent.name` 改成 `ent.ENG_name`（用于查表、排序、去重）。
5. `lang/cn.json` + `lang/en.json`、`template/*.hbs`（按钮文字）、`shared/SharedConsts.js`（模块 id）各自做小改动。

> 关键结论：**汉化语料并不在公开的 `Plutonium-Parser` 仓库里**（该仓库只有规则与脚本骨架，全部中文加在一起不到 400 字）。真正的中文只存在于社区发行版的 `js/Bundle.js` 里。因此本次移植采取了「以 2.15.6 官方包 ↔ 2.15.6 汉化包做差，再把差集搬到 2.19.6 官方包上」的路线。

---

## 3. 本次移植方法

### 3.1 输入

| 用途 | 来源 |
| --- | --- |
| 目标版本 | `plutonium-foundry14-v2.19.6/plutonium`（官方 2.19.6，内置 5etools 2.37.0） |
| 汉化参照 | `plutonium-cn-foundry14-v2.15.6`（社区 2.15.6，对应 5etools 2.28.x） |
| 中文 5etools 源码/数据 | `tjliqy/5etools-cn` 分支 `cn2.0`，提交 `5cc0bbe2c2b2`（5etools **2.36.0**） |
| 切分规则 | `5eTools-Plutonium-CN/Plutonium-Parser` 的 `patch/index.json` |

### 3.2 步骤

1. **修正规则锚点（9 条）**：官方在 2.15.6 → 2.19.6 之间改了不少首行代码，例如
   `globalThis.Renderer = function () {` → `globalThis.Renderer = class {`、
   `class ListHelpers {` → `class _ListHelpers {`、
   `class _DataLoaderConst {` → `class DataLoaderConst {`，以及 esbuild 重命名后缀变化（`HandlebarsApplicationMixin$l` → `$n` 等）。
   另外 `5et/lootgen/lootgen-render.js` 在新版镜像中已不存在，该规则标记为「不外部化」；`5et/utils-dataloader.js` 同理。
   规则表按**目标 bundle 中锚点的实际行号重新排序**（官方在 2.19.6 里调整过模块顺序）。
2. **切分并重组 `js/Bundle.js`**：51 段外部化为 import（47 个 `5et` + 2 个 `shared` + 4 个 `art-js`），80 段保留内联。
   被外部化的段所定义的顶层符号，若仍被保留代码引用，则把 `Foo$1` 形式重写为 `Foo`（由 import 提供）；补齐了一个漏掉的符号 `BrewUtilRegistry`。
3. **提取汉化语料**：把官方 2.15.6 与汉化 2.15.6 的 `Bundle.js` 做行级对齐（唯一行 + 最长递增子序列），得到
   31 934 个锚点、仅 96 个无法一一对应的区间，进而提取出 **983 条整行翻译** 与 **202 条代码改动**。
4. **套用到 2.19.6**：整行翻译按内容匹配套用；代码改动先用 2.15.6↔2.19.6 的对齐表定位行号，套用 **150** 条；
   剩余条目做字符级回退（**174 个字符串字面量 / 460 处**）。
5. **组装模块**：以官方 2.19.6 为底，覆盖 `js/Bundle.js`、`js/5et/**`（镜像源码）、`data/**`（中文数据覆盖 514 个文件，其余 98 个官方新数据文件保留，例如 `data/foundry-*.json`、`data/ddb-importer/**`、新出的 `*-rwg`）、`lang/**`、`shared/SharedConsts.js`、`template/**`、`node/`、`package.json`；`module.json` 重写为 CN 身份。
6. **重新生成搜索索引**：用社区自带的 `node/generate-search-index.js` + `5etools-utils` 对新数据重新生成（原 2.15.6 的索引已过期）。

### 3.3 校准

为了证明这套流程可靠，先用它在 **2.15.6** 上重跑一遍，再与社区发布的 2.15.6 `js/Bundle.js` 逐行比对：

- 对齐行数 71 869，**完全一致 71 768 行（99.86%）**，仅 101 行不同（多为同一英文串在不同上下文里的多种译法）。

---

## 4. 校验结果

对最终目录 `plutonium-cn-foundry14-v2.19.6` 的自动检查：

| 检查 | 结果 |
| --- | --- |
| `module.json` 必填字段 / 声明路径是否都存在 | 通过 |
| `js/Bundle.js` 语法（@babel/parser，0 报错） | 通过（124 721 行，3.77 MB；为 §7 修复后的行数，修复前 124 711 行） |
| 相对 import 是否都能解析 | 53 条 import，全部可解析（原表记作 54，计数口径更正见 §7.4） |
| 具名 import 是否真的在目标文件里导出 | 16 个具名导入，0 问题 |
| 是否残留未定义的 `Foo$N` 标识符 | 0 |
| `data/**/index.json` 引用的文件是否存在 | 262 条引用全部存在 |
| `data/` 是否确为中文（抽查 `spells-phb` / `bestiary-mm` / `class-wizard` / `items`） | 有中文且带 `ENG_name` |
| 搜索索引 | 由本版数据重新生成成功 |

---

## 5. 与社区 2.15.6 版的差异 / 已知限制

1. **5etools 镜像版本落后一级。** Plu 2.19.6 内置 5etools **2.37.0**，而中文镜像 `cn2.0` 目前是 **2.36.0**（社区做 2.15.6 时同样落后两个小版本：2.28.3 ↔ 2.28.1）。因此被外部化的 45 个 `5et` 段中，有 8 个段的顶层符号在镜像文件里换了位置（共 107 个符号，例如 `IndexableDirectory*`、`ConfigSettingsGroup`）。这些符号没有被保留代码直接引用，但 2.37.0 新增的接口若被保留代码调用，仍有小概率不兼容 —— 这是本方案里**唯一无法静态消除的风险**，建议以实际开团验证。
2. **`lootgen` 与 `utils-dataloader` 两段保持内联。** 新版镜像已不存在 `lootgen/lootgen-render.js`，强行外部化会切错段。代价是这两块 UI 只享受 bundle 内的翻译，不吃镜像的中文。`js/Bundle.js` 因此比社区版略大（3.76 MB ↔ 3.26 MB）。
3. **2.37.0 新增内容未汉化。** 镜像没有的 98 个数据文件（如 `adventure-rwg`、`book-hflott`）按官方英文保留，模块可用但显示英文。
4. **`css/**` 采用官方 2.19.6 版本。** 社区版的 `main.css` 只是比官方旧了一点点（少 7 条规则、多 0 条），并非定制，故未采用。
5. **`packs/` 采用官方格式**（`packs/macros/` LevelDB 目录，与 `module.json` 的 `path: packs/macros` 一致）。社区发行版里同时存在根目录 `macros/` 与 `packs/macros.db`，看起来是打包残留，未沿用。
6. **52 条代码改动未能落到 2.19.6 上**，其中 22 条是 `VetoolsConfig$1 → VetoolsConfig`（已由重组流程自动完成），其余多因官方改写了该行（例如 `<div>Folder Path:</div>` 在新版已不存在）。核心的 `ent.name → ent.ENG_name`（含 `cls.ENG_name ?? cls.name`）已全部套用。
7. `module.json` 的 `attributions` 链接分支由 `master` 修正为 `main`（社区仓库的默认分支）。

---

## 6. 复现方法

工作区 `_work/` 下是本流程的全部脚本与中间产物（约 617 MB，可整目录删除）：

| 脚本 | 作用 |
| --- | --- |
| `_work/build/scripts/makerules.mjs` | 生成修正后的规则表 `patch/index.fixed.<版本>.json` |
| `_work/build/scripts/cnbuild.mjs` | 切分 `Bundle.js`、外部化 5et/shared/art-js、重写符号引用 |
| `_work/build/scripts/applycn.mjs` | 套用整行翻译 + 代码改动 |
| `_work/build/scripts/applystrings.mjs` | 字符串字面量级翻译补充 |
| `_work/build/scripts/assemble.mjs` | 组装完整模块目录 |
| `_work/build/scripts/verify.mjs` | 发布前自动校验 |
| `_work/align.mjs` `_work/linepairs.mjs` `_work/makedict.mjs` | 从 2.15.6 官/汉两包提取汉化语料 |

典型命令（在 `_work/build` 下）：

```bash
node scripts/makerules.mjs 2.19.6
node scripts/cnbuild.mjs --origin plutonium_origin/js/Bundle.js \
  --rules patch/index.fixed.2.19.6.json \
  --out plutonium-cn/js/Bundle.js --mirror ../../_work/mirror/js --copy-mirror \
  --extra-imports patch/extra-imports.2.19.6.json
node scripts/applycn.mjs --bundle plutonium-cn/js/Bundle.js --dict ../../_work/dict2156-lines.json \
  --code ../../_work/dict2156-codechanges.json --upmap ../../_work/align-up-anchors.json \
  --originbundle plutonium_origin/js/Bundle.js
node scripts/applystrings.mjs --bundle plutonium-cn/js/Bundle.js \
  --dict ../../_work/dict2156-lines.json --pairs ../../_work/linepairs.jsonl
node scripts/assemble.mjs ../../plutonium-cn-foundry14-v2.19.6 \
  ../../plutonium-foundry14-v2.19.6/plutonium ../../plutonium-cn-foundry14-v2.15.6 \
  ../../_work/mirror ./plutonium-cn ../../plutonium-foundry14-v2.15.6/plutonium
```

> 注意：搜索索引重生成需要 `npm install 5etools-utils commander`，完成后请删除 `node_modules`（约 147 MB）。

---

## 7. 移植缺陷修复（2.19.6 交付物，修复后状态）

§4 的自动校验覆盖的是「语法 / import 可解析 / 符号引用」这些**单文件内部**性质，无法发现「汉化包里有、官方包里没有的声明整行丢失」这一类缺陷。本节记录随后用**四套独立基线**（见 §7.4）审计出的 4 处真实缺陷、根因与修复。

### 7.1 修复清单

| # | 位置（修复后行号） | 潜在故障 | 性质 |
| --- | --- | --- | --- |
| 1 | `js/Bundle.js:6021`（定义）/ `:6035`（调用） | `Util.Fvtt.getMinimumRolesEnum()` 内层 `function roleToCn` 定义丢失，只剩调用 → 构建「最低权限」下拉时 `ReferenceError: roleToCn is not defined` | 移植丢失（本版引入） |
| 2 | `js/Bundle.js:55785-55786` / `:55791` | `Charactermancer_OtherProficiencySelect._getRenderedStatic_skillProficiencies()` 里 `cnName` 的 `const` 定义丢失，只剩第 3 处用法 → 渲染专长/技能选择项时 `ReferenceError: cnName is not defined` | 移植丢失（本版引入） |
| 3 | `js/Bundle.js:27`（import） | 保留代码在 `:82636`、`:109851` 引用了 `PILL_STATE__IGNORE`（2.19.6 新增的 filter 状态），但 import 列表没有该符号 → 打开图鉴过滤面板时 `ReferenceError: PILL_STATE__IGNORE is not defined` | 移植丢失（本版引入） |
| 4 | `js/5et/render.js:14649` | `getSectionTitle_(船体)` 是裸标识符（应为字符串 `"船体"`，英文原文 `getSectionTitle_("Hull")`）→ 渲染带 `hull` 的载具/舰船数据块时 `ReferenceError: 船体 is not defined` | **继承自社区镜像的上游缺陷**（CN 2.15.6 同位置同缺陷） |

### 7.2 根因（机制层面）

1. **代码改动字典只覆盖「整行翻译」，不覆盖「新增行」。** `_work/dict2156-codechanges.json` 的每条记录形如 `{ai, bi, a, b}`：`ai` = 官方 2.15.6 `plutonium-foundry14-v2.15.6/plutonium/js/Bundle.js` 的行号，`bi` = 社区汉化 2.15.6 `plutonium-cn-foundry14-v2.15.6/js/Bundle.js` 的行号，`a` / `b` = 该行英文 / 中文文本；`_work/build/scripts/applycn.mjs:60-87` 先把 `ai` 经对齐表映射到 2.19.6 基准行，整行文本等于 `a` 时替换为 `b`，映射失败则在 `applycn.mjs:89-99` 做全文件同行文本回退。
   - 已核对锚点语义：`plutonium-foundry14-v2.15.6/plutonium/js/Bundle.js:70699` = `name: name.toTitleCase(),`，`plutonium-cn-foundry14-v2.15.6/js/Bundle.js:226` = `name: roleToCn(name),`，与字典中 `{"ai": 70699, "bi": 226, "a": "name: name.toTitleCase(),", "b": "name: roleToCn(name),"}` 完全对应。
   - `roleToCn` 在字典中**只作为某条记录的 `b` 出现**；它在汉化包里的**声明**（`plutonium-cn-foundry14-v2.15.6/js/Bundle.js:212` `function roleToCn(role) {`，即交付物 6021-6029 的原始形态）**没有任何记录**。`enSkillToCn` 在字典中出现 **0 次**（缺陷 2 的两行新增同理）。
   - ⇒ 只要「调用行被翻译过（有记录）」而「对应定义是汉化包新增的行（无记录）」，移植结果就是**保留调用、丢掉定义**。缺陷 1、2 均属此类。
2. **外部化段的 import 字符串是写死的。** `js/Bundle.js` 顶部的 `import {…} from "./5et/filter/filter-constants.js";` 来自 `_work/build/patch/index.json:63` 的 `bundle` 字段（`index.fixed.2.19.6.json:63` 同），该字符串沿用 2.15.6 时代文本；2.19.6 保留代码新增了对 `PILL_STATE__IGNORE` 的引用，而流程没有「按引用补齐 import」的机制。缺陷 3 属此类。
3. **镜像 `js/5et/**` 是整文件覆盖，不带行级修正。** 缺陷 4 的行在社区镜像 `plutonium-cn-foundry14-v2.15.6/js/5et/render.js:13952` 就是裸标识符（两代镜像各 1 处），交付物只是原样沿用，与移植流程无关。

### 7.3 修复内容

- 缺陷 1：在 `Util.Fvtt.getMinimumRolesEnum` 内、调用行之前回插 9 行定义（现 6021-6029，与 CN 2.15.6 逐字一致，含其 `default: return role.toTitleCase()` 不写分号的写法）。
- 缺陷 2：在 `_getRenderedStatic_skillProficiencies` 开头回插 `const cnName = Parser.enSkillToCn(name);` 与 `const atb = Parser.skillToAbilityAbv(cnName);`（对应 `plutonium-cn-foundry14-v2.15.6/js/Bundle.js:48283-48290`，仅补一个行尾分号），并把 `if (isPlainText)` 一行的 `name.toTitleCase()` 换成 `cnName`。依赖已核对存在：`js/5et/parser.js:561` `Parser.enSkillToCn` → `js/5et/parser.js:540-559` `Parser.SKILL_TO_CN`；`js/5et/parser.js:511` `Parser.skillToAbilityAbv` 的 `Parser.SKILL_TO_ATB_ABV`（`js/5et/parser.js:490-509`）含中文键，故传入中文名可正常取到属性缩写。
- 缺陷 3：`js/Bundle.js:27` 改为 `import {EVNT_VALCHANGE, PILL_STATE__IGNORE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";`（`js/5et/filter/filter-constants.js:7` 已有 `export const PILL_STATE__IGNORE = 0;`，与官方 2.19.6 内联的 `const PILL_STATE__IGNORE = 0;` 取值一致）。
- 缺陷 4：`js/5et/render.js:14649` 的 `getSectionTitle_(船体)` → `getSectionTitle_("船体")`。
- 交付物 `js/Bundle.js` 最终状态：**124 721 行**（按 `\n` 切分口径，同 §4）、3 958 415 字节、sha256 `bd17b518b519b38636d0a36da884dbfe0a3102b6a26897eeb958d1292e77c3b1`；修复前快照为 `_work/debug/Bundle.before.js`（124 711 行、3 958 112 字节、sha256 `ce941909663e1ccad6b60526a50ff158012164170327ecff04244f9a19d7d85a`）。
- `git diff --no-index -U0 _work/debug/Bundle.before.js plutonium-cn-foundry14-v2.19.6/js/Bundle.js` = **1 file changed, 13 insertions(+), 3 deletions(-)**，4 个 hunk（`:27` import、`:6021` 回插 9 行、`:55785` 回插 2 行、`:55788` 换用 `cnName`），无任何格式噪声。

### 7.4 校验方法与结果（四套独立基线）

| 基线 | 工具 | 结果 |
| --- | --- | --- |
| 交付物 vs **官方 2.19.6**（@babel/traverse 作用域分析） | `_work/debug/audit_unresolved.mjs` | 未解析名：交付物 213 / 官方 272；`unresolved(交付物) \ unresolved(官方)` = **0** |
| **CN 2.15.6** 声明的名字 vs 交付物（声明集合差集） | `_work/debug/audit_decls.mjs` | 差集 **398**，其中被交付物引用者 = **0**；对修复前快照同一脚本给出 **401**，被引用者 = **2**（`cnName`、`roleToCn`，即缺陷 1、2）。401−398 = 本次补上的 3 个声明（`roleToCn` 定义、`cnName`、`PILL_STATE__IGNORE` import 局部名） |
| CN 2.15.6 与官方 2.19.6 **都声明**、交付物缺失的名字 | `_work/debug/audit_3way.mjs` | 仅 2 个：`eleId`、`stored`，且两者在交付物中**零引用**（上游分别是 `document.getElementById` 辅助函数 / actor-id 提取与 `pageFilter` 内的局部变量，交付物对应实现未使用该中间变量）⇒ **非缺陷** |
| **可达模块图全局空洞差集**（不依赖官方包，仅以 CN 2.15.6 为基线） | `_work/lead/graphglobals-cn.mjs`（Lead 独立复核） | CN 2.15.6：`reachable=116 refs=285 provided=850 holes=152`；交付物：`reachable=92 refs=278 provided=909 holes=143`；`NEW HOLES` 仅剩 `WeakMap` ×1（`js/5et/render.js:5412`，JS 内建，误报）⇒ **真实新增空洞 0** |

补充：@babel/parser 0 报错；`node --check`（按 ESM 校验 `js/Bundle.js` 与 `js/5et/render.js`）exit 0；相对 import **53** 条全部可解析、具名/默认导入 0 问题、0 处回退全局。
**§4 计数口径更正**：原表「54 条 import」应为 **53** 条 —— `_work/build/scripts/verify.mjs:45` 用 `/^\s*import\b/` 按行计数，把 `js/Bundle.js` 里一处对象属性 `import: {`（修复后第 8839 行）也算作 import；@babel 的 `ImportDeclaration` 为 53（社区 2.15.6 为 55）。§4 的「124 711 行」是修复前行数，修复后为 124 721 行。

### 7.5 未做 / 遗留

1. **未回灌构建管线**（本次可用写范围只有交付物、`_work/debug/` 与本文件）。重跑 `cnbuild.mjs` 会重新产出缺陷 1-4：`_work/build/plutonium-cn/js/Bundle.js` 中 `roleToCn` 仍只有调用（`:6026`）、`cnName` 仍只有引用（`:55782`）、`PILL_STATE__IGNORE` 仍是 2 处引用且 `:27` import 缺该符号；`_work/build/plutonium-cn/js/5et/render.js:14649` 仍是裸 `船体`。最小回灌建议：
   - `_work/build/patch/index.json:63`（及 `index.fixed.2.19.6.json:63`）的 `bundle` 字段补上 `PILL_STATE__IGNORE`；
   - 给「汉化包新增行」建通道（提取阶段把汉化包独有的整行并入字典，或对已知缺失建白名单插入规则），否则同类缺陷会随上游改行反复出现；
   - 镜像覆盖阶段为 `js/5et/render.js` 的 `船体` 行加一条替换规则。
2. 镜像层其余未解析标识符（`lunr` ×9 @ `js/5et/utils-ui.js`、`NodeFilter` ×3 @ `js/5et/locale.js`、`ClipboardItem` / `CSS` @ `js/5et/utils.js`）在 CN 2.15.6 中**同样存在**，属既有风险，本次**有意不动**以免偏离镜像。
3. `_work/node_modules`（6.7 MiB，mtime 2026-10-11 02:42）、`_work/build/node_modules`（6.7 MiB，2026-10-11 02:38）、`_work/npm-cache`（44.3 MiB，2026-10-12 11:12）均**先于本次修复存在**且位于本次写范围之外，本次**未安装任何依赖**，故未删除（避免影响仍在运行的其他成员/脚本）；确认无人使用后可整目录清理。
4. ~~`plutonium-cn-foundry14-v2.19.6.zip` 是修复之前打的包（不含缺陷 1-4 的修复），已过期~~ ⇒ 已由 Lead 在本次修复后**重新打包并校验**，见 §8.4。

---

## 8. Lead 独立复核与重新打包（终验）

§7 的结论由 debugger 单方给出。本节是 Lead 在**冻结交付物**（`js/Bundle.js` sha256 `bd17b518…7c3b1`，3 958 415 B）上用**自己的脚本**独立复跑的结果，覆盖 §7 未触及的三个类别，并完成打包与最终裁定。

### 8.1 修复差异的独立确认

- 亲自复跑 `git diff --no-index -U0 _work/debug/Bundle.before.js plutonium-cn-foundry14-v2.19.6/js/Bundle.js`：**4 hunk / 13 insertions / 3 deletions**，与 §7.3 一致；`_work/debug/Bundle.before.js` = 3 958 112 B、sha256 `ce941909…7d85a`。全文件仅这 4 处 hunk ⇒ **无格式噪声，未全文件重写**。
- 与 CN 2.15.6 参考逐字比对：`roleToCn` 块（CN `plutonium-cn-foundry14-v2.15.6/js/Bundle.js:212-220`）与回插的 9 行**完全一致**（含 `default: return role.toTitleCase()` 不写分号的写法）；`cnName` 两行对应 CN `:48283-48284`，交付物仅多一个行尾分号。
- 交付物实测：`roleToCn` 2 处（`:6021` 定义、`:6035` 调用）；`PILL_STATE__IGNORE` 3 处（`:27` import、`:82636`、`:109851`）；`cnName` 4 处（`:55785`、`:55786`、`:55788`、`:55792`）。
- 口径更正：§7.1 第 2 行写的「`:55791`」应为 **`:55792`**（`return \`<div class="ve-inline-flex-v-center">${Renderer.get().render(\`{@skill ${cnName}}\`)}…\``）。

### 8.2 追加的三套结构性检查（§7 未覆盖的类别）

| # | 被检类别 | 工具 | 结果 |
| --- | --- | --- | --- |
| 1 | **模块求值顺序依赖** —— 镜像 `js/5et/**` 是**零 import** 的普通脚本，靠 `js/Bundle.js` 的 import 顺序提供依赖 | `_work/lead/toplevel2.mjs` | 4 955 处顶层全局读取：4 104 处同模块先声明、851 处 provider 模块先求值、**0 处无更早 provider**；**0 import 环**。判据是 DFS 后序求值序 + 顶层（非函数内）provider。`js/5et/parser.js:3281-3289` 顶层读 `I18nUtil` 安全的原因：`js/Bundle.js:18` `import './5et/locale.js'` 早于 `:19` `import './5et/parser.js'`。<br>（首版 `_work/lead/toplevel.mjs` 用「是否传递 import provider」判定，误报 420 处；该判据对本代码库**无效**，勿再用。） |
| 2 | **成员/API 面漂移** —— 保留代码调用的 5etools 成员是否存在于新镜像（2.37.0 代码 vs 2.36.0 镜像） | `_work/lead/apisurface2.mjs`（单图）+ `_work/lead/apisurface3.mjs`（**差分**：CN 2.15.6 图 vs 交付物图） | 交付物 1 598 处 `Binding.prop` 访问。以 CN 2.15.6 为基线，**移植丢失候选 = 0**。「两边都无」的 26 处继承性项均为 Foundry 内建 `CONST.*`（`CONST.USER_ROLES` 等由 Foundry 提供）、局部变量名冲突，或 §8.3 的继承怪癖。 |
| 3 | **资源引用** | `_work/lead/assets.mjs` | `module.json` 声明资源 6 项 **0 缺失**；bundle 引用的 40 个 `.hbs` **0 缺失**；实装 42 个中有 2 个未被引用（`template/Charactermancer.hbs`、`mod-template/journal/sheet.hbs` —— 官方 2.19.6 与 CN 2.15.6 同样未引用 ⇒ **继承**）。 |

### 8.3 继承性怪癖（与 CN 2.15.6 逐字相同，非本次引入，**有意不动**）

- **`Parser.skillOrToolsToCn`**（`js/Bundle.js:57589` `fnDisplay: Parser.skillOrToolsToCn,`）：交付物 **1 处引用 / 0 处定义**；CN 2.15.6 同为 1 处引用（`plutonium-cn-foundry14-v2.15.6/js/Bundle.js:50087`）/ 0 处定义；官方 2.15.6 与 2.19.6 出现 **0** 次 ⇒ 社区汉化改了调用点却未补 helper。该处是**回调引用而非立即调用**，影响限于该下拉框的显示回退，与 roleToCn 的启动即崩不同级。
- **`Parser.SRC_AL_PREFIX`**（`js/Bundle.js:95185` `… || it.source.startsWith(Parser.SRC_AL_PREFIX)`）：**四个包**（交付物 / CN 2.15.6 / 官方 2.19.6 / 官方 2.15.6）都**只出现这 1 次**、均无定义。`String.prototype.startsWith(undefined)` 会把 `undefined` 强制转换为字符串 `"undefined"` 后返回 `false`，**不抛异常** ⇒ 静默失效，非崩溃，且与官方同构。
- 镜像层 `lunr` ×9 / `NodeFilter` ×3 / `ClipboardItem` / `CSS` 见 §7.5.2。

### 8.4 打包（本次完成）

- 交付物 1 883 文件 / 144 462 761 B；无 `*.bak|*.orig|*.tmp|*.before.js|*.linemap.json|*.strings.json|*.codemiss.json` 残留。今日（2026-10-14）仅改动 **2** 个文件：`js/Bundle.js`（缺陷 1-3）与 `js/5et/render.js`（缺陷 4）。
- `module.json`：`id=plutonium-cn`、`version=2.19.6`、`title=Plutonium CN`、`esmodules=./js/Bundle.js`、`styles=./css/main.css`、`languages=en,cn`、`requires=lib-wrapper`、`conflicts=better-rolltables,plutonium`。
- 重打包：`robocopy /E` 全量暂存 → `tar.exe -a -c -f`（bsdtar）。**zip 根目录 = `plutonium-cn/`**，1 977 条目（含 94 个目录条目），38 958 113 B，sha256 `321d6ad5eafb7642b21c9481cac697c971383154a946538efed72d3d998988d5`。
- 校验：zip 内解出 `plutonium-cn/js/Bundle.js` 的 sha256 = `bd17b518…7c3b1`，与交付物**逐一相同**；`plutonium-cn/module.json`、`plutonium-cn/lang/cn.json` 均存在；顶层唯一根为 `plutonium-cn`。
- 打包**未走** `_work/build/scripts/assemble.mjs`（`_work/build/plutonium-cn/` 仍含全部 4 处旧缺陷），直接以当前交付物目录为源。
- Scratch 裁定：`_work/node_modules` 与 `_work/npm-cache` **保留**（`_work/` 整体是 scratch，可随时整目录删除；`_work/build/node_modules` 与构建绑定）。

---

## 9. 界面右侧空白长条：`.rollbox-min` 定位缺失（上游缺陷 + 本地补丁）

### 9.1 现象

启用后右侧边栏整体左移，屏幕最右侧留下一条约 **31.33px** 宽的空白长条。

### 9.2 定位过程与实测数据

用户环境：Foundry **14.369**（Version 14 Stable / build 369）、dnd5e **6.0.6**、**78** 个模组启用、托管于 `https://www.rollforhai.com/`。

关键测量（浏览器 Console，`getBoundingClientRect` / `getComputedStyle`）：

| 项 | 值 | 结论 |
| --- | --- | --- |
| `innerWidth` / `clientWidth` / `scrollbarWidth` | 1526 / 1526 / **0** | 排除滚动条占位 |
| `#interface` | `width = 1494.67px`（另一次窗口下 `1904.67px`） | 恒比视口**少 31.3333px** |
| `#ui-right` | `position:absolute; right:0; width:664px`，右缘与 `#interface` 右缘重合 | 侧栏是在 `#interface` 内贴右，故跟着左移 |
| `#sidebar` / `#sidebar-content` | `348px` / `312px`，`margin-right:0`、`padding-right:0` | 侧栏自身尺寸与被挤压无关 |
| `body` | `display:flex; flex-direction:row`，`width:1936px`，`border-right:0`、`padding-right:0` | **非 Foundry 默认布局**，由第三方模组设置 |
| `body` 直接子元素 | 其中一个为无 id 的 `<button>`，宽度 **31.3333px** | 与缺口宽度完全相等 |

该按钮的 HTML：

```html
<button class="rollbox-min"><span class="glyphicon glyphicon-chevron-up"></span></button>
```

样式：`position:static`、`display:flex`、`width:31.3333px`、`inset:auto`。

另有两项用于排除的实测：逐个禁用 26 个样式表并读取 `#interface` 宽度，**没有任何一个能恢复 31.33px**（只在 1904.67 ↔ 1906.67 之间跳 ±2px 的 reflow 噪声）；该按钮 `inline style attr = null`。

### 9.3 成因（上游 Pluto 缺陷，**非本移植引入**）

1. [js/5et/render-dice.js:136](plutonium-cn-foundry14-v2.19.6/js/5et/render-dice.js#L136) 创建该按钮（对应官方 2.19.6 `js/Bundle.js:39840`）；
2. [js/5et/render-dice.js:194](plutonium-cn-foundry14-v2.19.6/js/5et/render-dice.js#L194) `veE({ele: document.body}).vee.appends(minRoll).vee.appends(wrpRoll);` —— **直接 append 到 `<body>`**（对应官方 `:39898`）；
3. [js/5et/styleswitch.js:196-212](plutonium-cn-foundry14-v2.19.6/js/5et/styleswitch.js#L196-L212) 给 `<html>` 加 `ve-rollbox-mode--default` / `--right` / `--left`，这是它**唯一的定位钩子**；
4. 但四个包的 `css/` 中 `rollbox` 子串命中数**全部为 0**（交付物 / 官方 2.15.6 / 官方 2.19.6 / 社区 2.15.6）—— `.rollbox-min` 与 `.ve-rollbox-mode--*` 没有任何规则，因此按钮始终 `position:static`，作为 `<body>` 的普通子元素参与文档流；
5. 原生 Foundry 布局下 `body` 是块级容器且 `height:100vh; overflow:hidden`，该按钮落到视口下方被裁掉，故通常不可见；一旦 `body` 被改成 row flex，它就占掉一整列 `31.3333px`，把同为 body 子元素的 `#interface` 挤窄同宽，`#ui-right`（`#interface` 内 `right:0`）随之左移 —— 即用户看到的"侧栏左移 + 右侧空白长条"。

结论：**元素归属 Plutonium（上游缺陷），触发条件是另一个模组把 `body` 设为 `display:flex; flex-direction:row`。** 因四个包行为一致，可确认不是本次移植引入。

### 9.4 修复（已固化进交付物）

新增 [css/patch-rollbox-min.css](plutonium-cn-foundry14-v2.19.6/css/patch-rollbox-min.css)（2 300 B），并在 `module.json` 的 `styles` 中登记（`main.css` 之后）：

```json
"styles": ["./css/main.css", "./css/patch-rollbox-min.css"]
```

要点：

- `body > button.rollbox-min { position: fixed !important; left: 0; bottom: 0; z-index: 60; width: auto; flex: none; … }` —— 脱离文档流，不再参与 `body` 的 flex 尺寸计算；
- `html.ve-rollbox-mode--right body > button.rollbox-min { left: auto; right: 0; }` —— 接回 `StyleSwitcher` 的"右侧"模式语义（默认/左侧 → 左下角）；
- 刻意**不使用 `@layer`**：未分层声明优先于任何 `@layer` 规则，可稳定压制第三方模组投进 `@layer modules` 的同类声明；
- **不改 `main.css`**，保持其与官方 2.19.6 逐字节一致（跨版本 diff 仍然干净）。

### 9.5 未采纳 / 提醒

- 未采用 `body > .rollbox-min { display: none !important; }`（虽最省事，但会失去"点开骰子盒"的入口）。
- **真正的触发源不是本模组**：某个第三方模组把 `body` 设成 `display:flex; flex-direction:row`。定位办法：逐个 `stylesheet.disabled = true` 并读取 `getComputedStyle(document.body).display`，被禁用后该值变化的那个即是元凶；关掉它可在不依赖本补丁的情况下消除该交互。
- 建议上报上游（`TheGiddyLimit/plutonium-next`）：缺失的应是 `.rollbox-min` 在三种 `ve-rollbox-mode--*` 下的定位规则。

### 9.6 重新打包（本节变更后的产物）

- 交付物 **1 884 文件** / 144 465 094 B（较 §8.4 多出新增的 `css/patch-rollbox-min.css`，`module.json` 增一行 `styles`）。
- zip：**38 959 737 B**，sha256 `7055f7ab4c7c18738decaa63aa6618f1efbbbbba4c9f2d1485411d36fdf45ef5`，1 978 条目，顶层唯一根 `plutonium-cn/`。
- 校验：包内 `plutonium-cn/module.json`、`plutonium-cn/css/patch-rollbox-min.css`、`plutonium-cn/js/Bundle.js` 的 sha256 与工作区交付物**逐一相同**。
- §8.4 记录的 `38 958 113 B / sha256 321d6ad5…` 是**本补丁之前**的产物，已被本节取代。
