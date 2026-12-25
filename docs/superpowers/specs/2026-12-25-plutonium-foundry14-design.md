# Design Spec: `Penguin134/plutonium-foundry14`

Date: 2026-12-25  
Target Repository: `https://github.com/Penguin134/plutonium-foundry14`  
Local Repository Path: `d:\DND\Fvtt\plutonium-foundry14`  
Local Archive Path (previous loose files): `d:\DND\Fvtt\plutonium-foundry14-archive`  
Local Foundry Module Path: `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`

---

## 1. Intent & Why

The user runs a patched Chinese version of Foundry VTT v14's Plutonium module (`id: "plutonium-cn"`). Previously, the local modified `v2.19.6` build still pointed its `module.json` `manifest` URL at `5eTools-Plutonium-CN/Plutonium-CN-Next`. Clicking "Update" in Foundry VTT pulled community release `2.20.7.cn.1`, overwriting local patches and re-introducing previously fixed defects — most visibly a ~31.33px blank column on the right edge of the Foundry UI caused by an unstyled `<button class="rollbox-min">` appended to `<body>`.

Observed upstream cadences:
- **Official (`TheGiddyLimit/plutonium-next`)**: reliable 1–2 week cadence (12 releases in 3 months, currently `v2.20.7` on 2026-12-05).
- **Community CN (`5eTools-Plutonium-CN/Plutonium-CN-Next`)**: unreliable cadence (6-month gap after `v2.15.6` on 2026-05-31, revived `2.20.6.cn.1` on 2026-12-03, caught up to `2.20.7.cn.1` on 2026-12-23).
- **Chinese 5etools mirror (`tjliqy/5etools-cn`, branch `cn2.0`)**: actively maintained.
- *(Note on local Babele resources)*: Local `D:\DND\DND-translations` and `dnd-simplified-chinese-babele-patch` are Foundry Babele compendium translation modules rather than 5etools JS/JSON sources; they operate alongside Plutonium at runtime (complemented by Plutonium `v2.20.6+` Babele importer fixes) while Plutonium's built-in UI/data localization comes from community CN releases + `tjliqy/5etools-cn`.

This project turns `Penguin134/plutonium-foundry14` into a clean, lightweight Git repository (< 1 MB tracked) that:
1. Preserves and automates all personal fixes via an idempotent overlay & patch pipeline.
2. Rewrites `module.json` (`manifest`, `download`, `version`, links) to point exclusively to `Penguin134/plutonium-foundry14` releases so Foundry never overwrites it with community builds again.
3. Implements **both upstream tracks** cleanly and end-to-end:
   - **`community` track (default when community matches official — used for `2.20.7`)**: uses `Plutonium-CN-Next` release + overlays selected official `plutonium-next` updates (`css/main.css`, Foundry/system compatibility) + applies all custom patches.
   - **`official-port` track (self-contained emergency track when official outpaces community)**: automatically ports a newer official `plutonium-next` release using diff-inferred splitting from a reference `(ref-official, ref-cn)` pair + `tjliqy/5etools-cn` mirror + isolated search-index regeneration, calibrated end-to-end on real bundles (`v2.20.6` reference → official `v2.20.7` target) to **0 verification errors**.
4. Automates CI checks and GitHub Release publishing via GitHub Actions, and immediately deploys the verified `2.20.7` patched build into the user's local Foundry VTT folder.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Move prior loose artifacts from `d:\DND\Fvtt\plutonium-foundry14` into `d:\DND\Fvtt\plutonium-foundry14-archive` (zero data loss) and initialize a clean Git repository (`main` branch, `origin = https://github.com/Penguin134/plutonium-foundry14.git`).
- Build an idempotent patch engine (`scripts/apply-patches.mjs`) carrying forward all verified fixes:
  1. Right-side 31px blank column fix (`overlay/css/patch-rollbox-min.css` registered in `module.json`).
  2. Missing `PILL_STATE__IGNORE` import in `js/Bundle.js` (still broken in community `2.20.7.cn.1`).
  3. Bare identifier `getSectionTitle_(船体)` → `getSectionTitle_("船体")` in `js/5et/render.js` (still broken in community `2.20.7.cn.1`).
  4. Syncing official `css/main.css` (and `.map` if present) and official `compatibility` / `relationships.systems` (`14.371`, `dnd5e 6.1.2`, `daggerheart`, `pf2e`, `draw-steel`) when building on the `community` track.
  5. Rewriting `module.json` (`version`, `manifest`, `download`, `url`, `bugs`, `changelog`, `flags.attributions`, `styles`) to link to `Penguin134/plutonium-foundry14`.
- Build a **self-contained, diff-inferred `official-port` pipeline** (`scripts/port-official.mjs`) with zero hard dependency on `Plutonium-Parser`'s outdated `patch/index.json`, isolated `search/index-foundry.json` regeneration, and **real cross-version calibration** (`2.20.6` ref → official `v2.20.7` target passing `verify.mjs` with 0 errors).
- Build a strict verification gate (`scripts/verify.mjs`) covering manifest integrity, patch presence, AST syntax, full import resolution, scope-aware unresolved-identifier diff against official baseline, search index validity, and zip archive layout.
- Provide GitHub Actions workflows (`ci.yml` and `release.yml`) for automated verification and release publishing.
- Deploy the verified `2.20.7.cn.1.1` build to `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`.

### Non-Goals
- Manually translating new English-only 5etools sourcebooks/adventures.
- Automatically executing `git push` or creating the GitHub repo on the user's behalf (per workspace rules, leave cleanly committed locally with exact push commands unless asked).
- Supporting Foundry VTT v12/v13 packages (Foundry v14 only).

### Anti-Goals
- Committing 146 MB / ~1,974 upstream extracted files, `.cache/`, `dist/`, or `node_modules/` into Git.
- Changing module `id` away from `plutonium-cn` (breaks existing Foundry world settings, flags, macros, and `modules/plutonium-cn/` paths).
- Leaking `node_modules` (including isolated `5etools-utils`) into `dist/plutonium-cn.zip`.
- Allowing `release.yml` to publish an unverified build or leave `main`'s `upstream.json` out of sync with a tagged release.

---

## 3. Constraints & Engineering Calls

- **Cross-platform scripts**: Local Windows (Node.js v26+, `tar.exe`/bsdtar, git) and GitHub Actions `ubuntu-latest` (Node.js 22 LTS, `zip`/`unzip`). All build/patch/port/verify scripts are pure Node ESM (`.mjs`).
- **Foundry VTT v14 Monotonic Version Ordering *(Builder Call — verified against Foundry v14 `common/utils/helpers.mjs:929-964`)***:
  - Foundry's `isNewerVersion(v1, v0)` splits by `.`, compares numerically when both segments pass `Number.isNumeric`, and compares lexicographically (`p1 > p0`) otherwise.
  - **`community` track**: `<communityVersion>.<rev>` — e.g. **`2.20.7.cn.1.1`**, `2.20.7.cn.1.2`, ..., `2.20.7.cn.1.10`.
  - **`official-port` track**: `<officialVersion>.0.<rev>` — e.g. **`2.20.8.0.1`**, `2.20.8.0.2`, ..., `2.20.8.0.10`.
  - **Proven total ordering**:
    `2.20.7.cn.1 < 2.20.7.cn.1.1 < 2.20.7.cn.1.10 < 2.20.7.cn.2.1 < 2.20.8 < 2.20.8.0.1 < 2.20.8.0.10 < 2.20.8.cn.1 < 2.20.8.cn.1.1 < 2.20.9.0.1`
    (Specifically: `"cn" > "0"` allows Foundry to auto-upgrade seamlessly from an emergency `official-port` `2.20.8.0.1` to a later community catch-up `2.20.8.cn.1.1`, and keeping `<rev>` as a separate numeric segment ensures `.10 > .9`!)
  - Git tag format: `v<releaseVersion>` (e.g. `v2.20.7.cn.1.1`).
- **Foundry Packaging & Manifest URLs**:
  - `plutonium-cn.zip` has a single top-level directory `plutonium-cn/`.
  - `"manifest"`: `"https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json"`
  - `"download"`: `"https://github.com/Penguin134/plutonium-foundry14/releases/download/v<releaseVersion>/plutonium-cn.zip"`
  - Release attaches `plutonium-cn.zip`, `module.json`, and `module-foundry14.json` (identical copy of `module.json`).
  - `"flags.attributions"` *(Builder Call)*: community repo returns 404 on both `main` and `master`; point to official `https://raw.githubusercontent.com/TheGiddyLimit/plutonium-next/master/ATTRIBUTIONS.md` (verified live during build).
- **Direct Release Downloads (No Rate Limits)**: Fetch upstream zips via `https://github.com/<owner>/<repo>/releases/download/<tag>/<asset>` and mirror archive via `https://github.com/tjliqy/5etools-cn/archive/refs/heads/cn2.0.tar.gz` (or pinned commit SHA), avoiding GitHub REST API rate limits.
- **Minimal Core Dependencies & Isolated Search-Index Toolchain *(Builder Call)***:
  - Main `package.json` `devDependencies` contain only `@babel/parser` and `@babel/traverse` for fast `npm ci` in everyday CI and `community` builds.
  - `official-port` builds install `5etools-utils` + `commander` on demand inside `.cache/search-index-tools/` (strictly outside `dist/plutonium-cn/`) and invoke the module's `node/generate-search-index.js` using `NODE_PATH` / module resolution pointing to `.cache/search-index-tools/node_modules`, guaranteeing zero `node_modules` leakage into `dist/plutonium-cn.zip`.
- **`release.yml` Single-Source-of-Truth Contract *(Builder Call)***:
  - `upstream.json` on `main` is always authoritative.
  - **On `push` tag `v*`**: strictly validate `github.ref_name === "v" + upstream.json.releaseVersion` (fail loudly on mismatch).
  - **On `workflow_dispatch`**:
    - If override inputs are omitted: build from `upstream.json` at `HEAD`, verify, tag `v<releaseVersion>` if absent, and publish Release.
    - If override inputs (`release_version`, `track`, `community_tag`, `official_tag`, etc.) are supplied: run full build + `verify.mjs` **before** touching Git; only after verification passes, commit the updated `upstream.json` to `main` with `[skip ci]`, tag that commit `v<releaseVersion>`, and publish the Release.

---

## 4. Approaches Considered

1. **Approach 1 (Selected): Lightweight Patch-Overlay + Dual-Track Build/Release Repo (with Full Calibrated `official-port`)**
   - Tracks only overlays, scripts, `upstream.json`, docs, and workflows (< 1 MB in Git).
   - Default `community` track gives immediate access to community `2.20.7.cn.1` translations + official `v2.20.7` CSS/compat + custom fixes; self-contained `official-port` track guarantees independence if community stalls again.
   - Trade-off: Higher upfront engineering effort for real-bundle calibration of `port-official.mjs`, paid back by zero-bloat Git history and a proven emergency upgrade path.
2. **Approach 2 (Rejected): Full Extracted Module Monorepo (~146 MB / 1,974 files in Git)**
   - Direct editing of all files, but every upstream update bloats Git history by tens of MB and buries personal patches in huge upstream diffs.
3. **Approach 3 (Rejected): Official-Only Upstream + Always-Port**
   - Discards active community proofreading and bug fixes (like `2.20.7.cn.1`'s variant-monster fix) and increases maintenance burden when community is already up to date.

**User Decisions**: Selected **Approach 1**, repository **`Penguin134/plutonium-foundry14`**, and **Option 2** (full self-contained `port-official.mjs` calibrated end-to-end on real bundles).

---

## 5. Architecture & Detailed Design

### 5.1 Repository Structure (`d:\DND\Fvtt\plutonium-foundry14`)

```text
plutonium-foundry14/
├── .github/
│   └── workflows/
│       ├── ci.yml                  # Build + verify (community track) + unit tests on push/PR to main
│       └── release.yml             # Build + verify + pack + GitHub Release on v* tags or workflow_dispatch
├── .gitignore                      # Ignores node_modules/, .cache/, dist/
├── docs/
│   ├── history/
│   │   └── plutonium-cn-port-notes-v2.19.6.md
│   ├── porting-runbook.md          # Operations guide for both tracks & troubleshooting anchor overrides
│   └── superpowers/specs/
│       └── 2026-12-25-plutonium-foundry14-design.md
├── overlay/
│   └── css/
│       └── patch-rollbox-min.css   # Verified unlayered CSS fix for 31px right-side blank column
├── patch/
│   └── port-overrides.json         # Optional anchor/symbol/code overrides for future official-port edge cases
├── scripts/
│   ├── lib/
│   │   ├── archive.mjs             # Cross-platform zip/unzip + zip inspection (bsdtar on Win, zip/unzip on Linux)
│   │   ├── fetch.mjs               # Cached direct-URL downloader with retries & redirects
│   │   ├── align.mjs               # Unique-line LIS aligner, line-pair extraction, skeleton dict & code-change diffing
│   │   └── version.mjs             # Foundry v14 isNewerVersion + releaseVersion grammar validator
│   ├── build.mjs                   # Unified CLI orchestrator (community | official-port -> patch -> verify -> pack)
│   ├── port-official.mjs           # Self-contained diff-inferred official-to-CN porter + isolated search index gen
│   ├── apply-patches.mjs           # Idempotent patch engine (overlay CSS, Bundle.js, render.js, official sync, module.json)
│   ├── verify.mjs                  # Static AST, import, unresolved-diff, manifest, search-index, patch & zip gate
│   └── install-local.mjs           # Safe deploy to local Foundry modules/plutonium-cn (preserves storage/)
├── tests/
│   ├── version.test.mjs            # Monotonic ordering tests mirroring Foundry v14 isNewerVersion
│   ├── apply-patches.test.mjs      # Patch idempotency & module.json rewrite unit tests
│   └── verify.test.mjs             # Negative & positive tests (catches missing import, bare 船体, missing CSS, bad zip)
├── upstream.json                   # Single source of truth for release version, active track, and upstream pins
├── package.json                    # Scripts + @babel/parser & @babel/traverse devDependencies
├── package-lock.json
└── README.md                       # Foundry manifest URL, local build/install guide, release & fallback instructions
```

### 5.2 `upstream.json` Schema

```json
{
  "repo": "Penguin134/plutonium-foundry14",
  "releaseVersion": "2.20.7.cn.1.1",
  "track": "community",
  "community": {
    "repo": "5eTools-Plutonium-CN/Plutonium-CN-Next",
    "tag": "2.20.7.cn.1",
    "asset": "plutonium-cn.zip"
  },
  "official": {
    "repo": "TheGiddyLimit/plutonium-next",
    "tag": "v2.20.7",
    "asset": "plutonium-foundry14.zip",
    "manifestAsset": "module-foundry14.json"
  },
  "syncFromOfficial": {
    "css": true,
    "compatibility": true,
    "systems": true
  },
  "portFallback": {
    "referenceCommunityTag": "2.20.7.cn.1",
    "referenceOfficialTag": "v2.20.7",
    "mirrorRepo": "tjliqy/5etools-cn",
    "mirrorRef": "cn2.0",
    "regenerateSearchIndex": true
  }
}
```

### 5.3 Self-Contained Diff-Inferred Porter (`scripts/port-official.mjs`)

Eliminates hard dependence on `Plutonium-Parser`'s stale `patch/index.json` by learning split rules directly from `(ref-official, ref-cn)`:

1. **Diff-Inferred Externalization Discovery (`ref-official` ↔ `ref-cn`)**:
   - Align `ref-official/js/Bundle.js` with `ref-cn/js/Bundle.js` via `scripts/lib/align.mjs` (unique-line LIS anchors + gap map).
   - Locate every `ImportDeclaration` in `ref-cn/js/Bundle.js` (e.g. the 68 externalized imports in `2.20.7.cn.1` / `2.20.6.cn.1`).
   - For each import (or contiguous group of imports inside a gap where `ref-official` has a large deleted code block `refA[start..end]`):
     - Extract the exact segment boundary signatures (leading/trailing unique structural anchor lines in `ref-official`, top-level symbols declared inside the deleted span, and any esbuild `$N`-suffixed symbol rewrites used outside the span).
     - Project each span onto `new-official/js/Bundle.js` via `align(ref-official, new-official)` (using LIS anchors immediately bracketing the span, refined by boundary-line / declaration-header matching, with optional overrides from `patch/port-overrides.json`).
     - Replace matched spans in `new-official/js/Bundle.js` with the corresponding `import` lines and rewrite `$N`-suffixed references for symbols now supplied by those imports.
2. **Corpus, Code-Change & CN-Only Helper Extraction**:
   - From retained (non-externalized) aligned gaps between `ref-official` and `ref-cn`:
     - Extract unambiguous + frequency-resolved line-level string translations (`skeleton(a) === skeleton(b)`).
     - Extract literal-level fallback string translations.
     - Extract code-change pairs (e.g. `ent.name` → `ent.ENG_name`, `cls.ENG_name ?? cls.name`) projected via `align(ref-official, new-official)`.
     - **Extract CN-only inserted blocks** (gaps where `ref-official` has 0 lines and `ref-cn` inserts helper declarations such as `function roleToCn(...)` or `const cnSkill = ...` immediately anchored by surrounding lines) and project those insertions onto `new-official` — directly eliminating the root cause of v2.19.6 Defects #1 & #2 (`plutonium-cn-port-notes.md` §7.2).
3. **Automatic Named-Import Augmentation**:
   - Parse the resulting `js/Bundle.js` with `@babel/parser` / `@babel/traverse` to check if any unresolved identifier in `js/Bundle.js` is exported by an already-imported `./5et/**`, `../shared/**`, or `../art-js/**` module (such as `PILL_STATE__IGNORE` from `./5et/filter/filter-constants.js`), and automatically append it to that `ImportDeclaration` — directly eliminating the root cause of v2.19.6 Defect #3.
4. **Module Assembly & Mirror Sync**:
   - Base on `new-official`, overlay `js/Bundle.js`, mirror `js/5et/**` (falling back to `ref-cn/js/5et/**` for any CN-specific files absent in mirror), Chinese `data/**` (overlaying mirror/ref-cn Chinese data while preserving any brand-new official English data files), `lang/**`, `shared/SharedConsts.js`, `template/**`, `node/`, `package.json`, and CN `module.json` identity.
5. **Isolated Search Index Regeneration**:
   - When `regenerateSearchIndex` is true, ensure `5etools-utils` + `commander` are installed in `.cache/search-index-tools/`, run `node/generate-search-index.js` with working directory = staged `dist/plutonium-cn/` and `NODE_PATH` pointing to `.cache/search-index-tools/node_modules`, regenerating `search/index-foundry.json` cleanly without placing `node_modules` inside `dist/plutonium-cn/`.
6. **Mandatory Calibration Test for This Delivery**:
   - Run `port-official.mjs` on a **real cross-version pair**: reference `2.20.6.cn.1` + official `v2.20.6` → porting **official `v2.20.7`**, then apply patches (`apply-patches.mjs`) and run `verify.mjs`.
   - Acceptance bar: **0 parse errors, 0 missing/broken imports, 0 newly introduced unresolved identifiers vs official `v2.20.7`, valid regenerated `search/index-foundry.json`, and high CJK translation retention** comparable to `2.20.7.cn.1`.

### 5.4 Patch Engine (`scripts/apply-patches.mjs`)

Idempotent patch steps applied to staged `dist/plutonium-cn/` (works identically for both `community` and `official-port` tracks):
1. Copy all files from `overlay/` into `dist/plutonium-cn/` (`css/patch-rollbox-min.css`).
2. When `track === "community"` and `syncFromOfficial.css`: copy `css/main.css` (and `css/main.css.map` if present) from official matching release into `dist/plutonium-cn/css/`.
3. Ensure `PILL_STATE__IGNORE` is imported from `./5et/filter/filter-constants.js` in `js/Bundle.js` whenever referenced in `js/Bundle.js` and exported by `filter-constants.js`.
4. Replace bare `getSectionTitle_(船体)` with `getSectionTitle_("船体")` in `js/5et/render.js` (idempotent no-op if already quoted).
5. Rewrite `module.json`:
   - `version` = resolved `releaseVersion` (validated by `scripts/lib/version.mjs`).
   - `manifest` = `https://github.com/${repo}/releases/latest/download/module.json`.
   - `download` = `https://github.com/${repo}/releases/download/v${releaseVersion}/plutonium-cn.zip`.
   - `url`, `bugs`, `changelog` pointed to `https://github.com/${repo}` (`/issues`, `/releases`).
   - `styles` ensures `"./css/patch-rollbox-min.css"` immediately follows `"./css/main.css"`.
   - When `syncFromOfficial.compatibility` / `syncFromOfficial.systems`: merge official `compatibility` and `relationships.systems` cleanly.
   - `flags.attributions` pointed to verified official `ATTRIBUTIONS.md`.
6. Emit structured patch report (`dist/patch-report.json` + stdout summary).

### 5.5 Verification Gate (`scripts/verify.mjs`)

Non-zero exit on any failure:
1. `module.json` schema, version grammar, `Penguin134/plutonium-foundry14` URLs, `styles` inclusion, and existence of all referenced `esmodules` / `styles` / `languages` / `packs`.
2. `css/patch-rollbox-min.css` byte-exact match against `overlay/css/patch-rollbox-min.css`.
3. Zero occurrences of bare `getSectionTitle_(船体)` in `js/5et/render.js`.
4. `@babel/parser` 0 syntax errors on `js/Bundle.js` and `js/5et/render.js`.
5. Every `ImportDeclaration` in `js/Bundle.js` resolves to an existing file and every named/default specifier exists as an export in the target module.
6. Scope-aware unresolved-identifier audit (`unresolved(deliverable) \ unresolved(official)` minus symbols provided at top level by side-effect-imported modules) === **0**.
7. `search/index-foundry.json` valid JSON & non-empty.
8. `dist/plutonium-cn.zip` exists, has single top-level root `plutonium-cn/`, contains zero `node_modules/` entries, and zip's `plutonium-cn/module.json` matches `dist/module.json`.

### 5.6 GitHub Actions Workflows

- **`.github/workflows/ci.yml`** (`push` / `pull_request` on `main`): `npm ci` → `npm test` (unit tests) → `node scripts/build.mjs` (community track + full `verify.mjs`).
- **`.github/workflows/release.yml`** (`push` tags `v*` + `workflow_dispatch`):
  - Permissions: `contents: write`.
  - Validates tag vs `upstream.json` on tag push; on `workflow_dispatch` with overrides, builds & verifies first, then commits updated `upstream.json` (`[skip ci]`) and tags `v<releaseVersion>`.
  - Uploads `dist/plutonium-cn.zip`, `dist/module.json`, `dist/module-foundry14.json` to GitHub Release with auto-generated notes including upstream versions, track used, patch summary, and Foundry manifest URL.

---

## 6. Left to the Builder

- Exact CLI argument parsing, log formatting, and helper function signatures inside `scripts/`.
- Parallelizing independent build modules via subagents during implementation (e.g., core patch/verify/CI scripts vs. `port-official.mjs` implementation & calibration).
- Exact structure of `patch/port-overrides.json` (kept minimal/empty if diff-inferred porting succeeds cleanly on `2.20.6 → 2.20.7` without overrides).
- Verifying `https://raw.githubusercontent.com/TheGiddyLimit/plutonium-next/master/ATTRIBUTIONS.md` HTTP 200 status during implementation.
