# `Penguin134/plutonium-foundry14` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `d:\DND\Fvtt\plutonium-foundry14` into a lightweight (< 1 MB) Git repository with an idempotent patch pipeline, AST verification gate, dual-track (`community` + real-bundle-calibrated self-contained `official-port`) build system, GitHub Actions CI/Release workflows linked to `Penguin134/plutonium-foundry14`, and an immediately deployed `2.20.7.cn.1.1` build fixing the user's local Foundry VTT module.

**Architecture:** Git tracks only overlays (`overlay/css/patch-rollbox-min.css`), configuration (`upstream.json`, `patch/port-overrides.json`), pure Node ESM scripts (`scripts/**`), tests (`tests/**`), docs, and GitHub Actions workflows. `scripts/build.mjs` fetches cached upstream zips directly from GitHub release URLs, stages `dist/plutonium-cn/` via either the `community` track or the self-contained diff-inferred `official-port` track (with isolated `search/index-foundry.json` regeneration), applies idempotent patches (`scripts/apply-patches.mjs`), packs `dist/plutonium-cn.zip`, and enforces an AST/import/unresolved-diff/zip gate (`scripts/verify.mjs`) before release or local install.

**Tech Stack:** Node.js ESM (`.mjs`, Node 22+ / local v26), `node:test` + `node:assert/strict`, `@babel/parser`, `@babel/traverse`, `tar.exe` (bsdtar on Windows) / `zip`+`unzip` (Ubuntu CI), GitHub Actions (`softprops/action-gh-release@v2`).

**Spec:** [design-spec.md](file:///C:/Users/Administrator/.gemini/antigravity/brain/57b471d7-f8cf-4c1e-a02a-f4ee43c1120c/design-spec.md) (copied into repo at `docs/superpowers/specs/2026-12-25-plutonium-foundry14-design.md` in Task 1).

## Global Constraints

- Repository: `Penguin134/plutonium-foundry14`, default branch `main`, local path `d:\DND\Fvtt\plutonium-foundry14`, archive path for prior loose files `d:\DND\Fvtt\plutonium-foundry14-archive`.
- Local Foundry module target: `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`.
- Module identity remains `"id": "plutonium-cn"` (never rename `id`).
- Tracked Git content must stay lightweight (< 1 MB); `.gitignore` excludes `node_modules/`, `.cache/`, `dist/`.
- Main `package.json` `devDependencies` contain ONLY `@babel/parser` and `@babel/traverse`. Isolated `5etools-utils` + `commander` for `official-port` search-index regeneration live strictly under `.cache/search-index-tools/`.
- Foundry v14 monotonic version formats: `community` = `<major>.<minor>.<patch>.cn.<cnRev>.<rev>` (initial: `2.20.7.cn.1.1`), `official-port` = `<major>.<minor>.<patch>.0.<rev>` (calibration: `2.20.7.0.1`), Git tag = `v<releaseVersion>`.
- Direct GitHub release URLs only (no unauthenticated GitHub REST API calls during builds).
- Cross-platform scripts: must work identically on Windows PowerShell 5.1 and Ubuntu Linux (`ubuntu-latest` in GitHub Actions).
- Do NOT execute `git push` automatically unless explicitly requested by the user.

## Review Focus

- **ZIP entry POSIX slashes on Windows**: Zip creation on Windows must emit forward-slash entries (`plutonium-cn/module.json`, never `\`) and a single top-level directory `plutonium-cn/`. Pinned in Task 1 (`tests/archive.test.mjs`).
- **Already-fixed-upstream & double-run patch idempotency**: `apply-patches.mjs` must succeed as a clean `already-fixed` no-op when upstream fixes `PILL_STATE__IGNORE` or `getSectionTitle_("船体")`, and running patches twice must never duplicate `PILL_STATE__IGNORE` or `./css/patch-rollbox-min.css`. Pinned in Task 2 (`tests/apply-patches.test.mjs`).
- **Side-effect globals vs. true missing bindings in `verify.mjs`**: Side-effect-imported `js/5et/*.js` globals (`globalThis.X =`, top-level `class`/`function`/`var`) must not trigger false positives, while missing named imports (`PILL_STATE__IGNORE`) or missing local helpers (`roleToCn`) must fail loudly. Pinned in Task 3 (`tests/verify.test.mjs`).
- **Foundry `storage/` preservation & unverified-dist guard**: `install-local.mjs` must preserve any user files inside `modules/plutonium-cn/storage/` and refuse to modify the Foundry folder if `dist/plutonium-cn/module.json` is absent. Pinned in Task 4 (`tests/install-local.test.mjs`).
- **Cross-track version monotonicity & zero `node_modules` zip leakage**: `2.20.8.0.1 < 2.20.8.0.10 < 2.20.8.cn.1.1` under Foundry v14's exact `isNewerVersion`, and isolated search-index regeneration must never leak `node_modules/` into `dist/plutonium-cn/` or `plutonium-cn.zip`. Pinned in Tasks 1, 3, and 5 (`tests/version.test.mjs`, `tests/verify.test.mjs`, `tests/port-official.test.mjs`).

---

## File Structure Map

| File | Responsibility |
| --- | --- |
| `upstream.json` | Single source of truth for `repo`, `releaseVersion`, `track`, upstream tags/assets, `syncFromOfficial`, `portFallback` |
| `overlay/css/patch-rollbox-min.css` | Verbatim unlayered CSS fix for 31px right-side blank column |
| `patch/port-overrides.json` | Optional manual anchor/code-change overrides for `official-port` |
| `scripts/lib/version.mjs` | Foundry v14 `isNewerVersion`, `validateReleaseVersion`, `expectedTagForVersion` |
| `scripts/lib/archive.mjs` | Cross-platform zip/tar.gz extraction, zip creation, entry listing & entry reading |
| `scripts/lib/fetch.mjs` | Cached direct-URL downloader with redirects and retries |
| `scripts/lib/align.mjs` | Unique-line LIS aligner, gap line-pair extractor, CN-only inserted block extractor, skeleton dictionary builder |
| `scripts/apply-patches.mjs` | Idempotent 5-step patch engine + structured patch report |
| `scripts/verify.mjs` | 8-check static AST, import, unresolved-diff, manifest, search-index, patch & zip gate |
| `scripts/port-official.mjs` | Self-contained diff-inferred official-to-CN porter + isolated `search/index-foundry.json` generator |
| `scripts/build.mjs` | Unified CLI orchestrator for both `community` and `official-port` tracks |
| `scripts/install-local.mjs` | Safe local Foundry VTT deployer preserving `storage/` |
| `.github/workflows/ci.yml` | PR/push build + verify + unit tests |
| `.github/workflows/release.yml` | Tag (`v*`) strict release + `workflow_dispatch` verify-then-commit release |

---

### Task 1: Archive Loose Files, Initialize Git Repo & Build Core Libs (`version.mjs`, `archive.mjs`, `fetch.mjs`)

**Files:**
- Move: `d:\DND\Fvtt\plutonium-foundry14\*` → `d:\DND\Fvtt\plutonium-foundry14-archive\*`
- Create: `.gitignore`, `package.json`, `package-lock.json`, `upstream.json`, `patch/port-overrides.json`, `overlay/css/patch-rollbox-min.css`
- Create: `docs/history/plutonium-cn-port-notes-v2.19.6.md`, `docs/superpowers/specs/2026-12-25-plutonium-foundry14-design.md`, `docs/superpowers/plans/2026-12-25-plutonium-foundry14.md`
- Create: `scripts/lib/version.mjs`, `scripts/lib/archive.mjs`, `scripts/lib/fetch.mjs`
- Test: `tests/version.test.mjs`, `tests/archive.test.mjs`

**Interfaces:**
- Produces `scripts/lib/version.mjs`:
  - `isNewerVersion(v1: string, v0: string) -> boolean` (exact Foundry v14 `helpers.mjs:929-964` logic)
  - `validateReleaseVersion(version: string, track: "community" | "official-port") -> { ok: boolean, error?: string }`
  - `expectedTagForVersion(version: string) -> string` (`"v" + version`)
- Produces `scripts/lib/archive.mjs`:
  - `extractZip(zipPath: string, destDir: string) -> Promise<void>`
  - `extractTarGz(tarGzPath: string, destDir: string) -> Promise<void>`
  - `createZip(sourceDir: string, rootFolderName: string, outZipPath: string) -> Promise<void>` (always emits single root `${rootFolderName}/` with POSIX `/` separators)
  - `listZipEntries(zipPath: string) -> Promise<string[]>`
  - `readZipEntryText(zipPath: string, entryPath: string) -> Promise<string>`
- Produces `scripts/lib/fetch.mjs`:
  - `downloadCached(url: string, cacheFilePath: string, { force?: boolean, retries?: number }?) -> Promise<string>`
  - `fetchJsonCached(url: string, cacheFilePath: string, opts?) -> Promise<object>`

- [ ] **Step 1: Archive loose files, initialize Git repo, install core devDependencies, and seed config/docs/overlay**
  - Move all existing items from `d:\DND\Fvtt\plutonium-foundry14` to `d:\DND\Fvtt\plutonium-foundry14-archive` (verify file count preserved, nothing deleted).
  - Run `git init -b main` and `git remote add origin https://github.com/Penguin134/plutonium-foundry14.git` inside `d:\DND\Fvtt\plutonium-foundry14`.
  - Create `.gitignore` ignoring `node_modules/`, `.cache/`, `dist/`, `*.log`.
  - Create `package.json` (`"name": "plutonium-foundry14"`, `"private": true`, `"type": "module"`, scripts: `test`, `build`, `build:community`, `build:port`, `verify`, `install:local`, `devDependencies`: `@babel/parser`, `@babel/traverse`), run `npm install` to generate `package-lock.json`.
  - Extract `plutonium-cn/css/patch-rollbox-min.css` verbatim from `d:\DND\Fvtt\plutonium-foundry14-archive\plutonium-cn-foundry14-v2.19.6.zip` to `overlay/css/patch-rollbox-min.css` (verify byte count = 2300 B).
  - Copy `plutonium-cn-port-notes.md` to `docs/history/plutonium-cn-port-notes-v2.19.6.md`, and copy design spec & implementation plan into `docs/superpowers/specs/2026-12-25-plutonium-foundry14-design.md` and `docs/superpowers/plans/2026-12-25-plutonium-foundry14.md`.
  - Create `upstream.json` matching Spec §5.2 (`releaseVersion: "2.20.7.cn.1.1"`, `track: "community"`, `community.tag: "2.20.7.cn.1"`, `official.tag: "v2.20.7"`, `portFallback.referenceCommunityTag: "2.20.7.cn.1"`, `portFallback.referenceOfficialTag: "v2.20.7"`, `mirrorRepo: "tjliqy/5etools-cn"`, `mirrorRef: "cn2.0"`, `regenerateSearchIndex: true`) and empty `patch/port-overrides.json` (`{ "spanOverrides": {}, "codeChanges": [], "skipImports": [] }`).

- [ ] **Step 2: Write failing tests `tests/version.test.mjs` and `tests/archive.test.mjs`**
  - `tests/version.test.mjs`:
    - `test("monotonic Foundry v14 ordering across community and official-port tracks")`: assert `isNewerVersion` is `true` for every consecutive pair in `["2.20.7.cn.1", "2.20.7.cn.1.1", "2.20.7.cn.1.2", "2.20.7.cn.1.10", "2.20.7.cn.2.1", "2.20.8", "2.20.8.0.1", "2.20.8.0.10", "2.20.8.cn.1", "2.20.8.cn.1.1", "2.20.9.0.1"]`, and `false` for reverse direction (`isNewerVersion("2.20.8.0.1", "2.20.8.cn.1.1") === false`).
    - `test("validateReleaseVersion enforces track grammar")`: accepts `("2.20.7.cn.1.1", "community")` and `("2.20.8.0.1", "official-port")`; rejects `("2.20.8.p1", "official-port")`, `("2.20.7.cn.1", "community")`, `("v2.20.7.cn.1.1", "community")`.
    - `test("expectedTagForVersion prefixes v")`: `expectedTagForVersion("2.20.7.cn.1.1") === "v2.20.7.cn.1.1"`.
  - `tests/archive.test.mjs`:
    - `test("createZip emits single POSIX root folder and round-trips via extractZip/listZipEntries/readZipEntryText")`: create temp folder with nested `css/patch.css` and `module.json`, zip with root `"plutonium-cn"`, assert every entry from `listZipEntries()` starts with `"plutonium-cn/"` and contains NO `"\\"`, assert `readZipEntryText(zip, "plutonium-cn/module.json")` matches original, assert `extractZip` restores nested files.

- [ ] **Step 3: Run tests to verify they fail**
  - Run: `node --test tests/version.test.mjs tests/archive.test.mjs`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/lib/version.mjs` and `scripts/lib/archive.mjs`).

- [ ] **Step 4: Implement `scripts/lib/version.mjs`, `scripts/lib/archive.mjs`, and `scripts/lib/fetch.mjs`**
  - `scripts/lib/version.mjs`: implement Foundry v14's exact `isNewerVersion` (using `/^-?\d+(\.\d+)?$/` numeric check matching Foundry's `Number.isNumeric`), strict regexes `/^\d+\.\d+\.\d+\.cn\.\d+\.\d+$/` (community) and `/^\d+\.\d+\.\d+\.0\.\d+$/` (official-port), and `expectedTagForVersion`.
  - `scripts/lib/archive.mjs`: cross-platform `spawnFile`/`execFileSync` wrappers — use `tar` (`tar.exe` on Windows / `tar` on Linux) for `extractTarGz`; for `createZip`, stage parent dir with folder `rootFolderName` and use `tar -a -c -f` on Windows (bsdtar writes standard POSIX-slash ZIPs) or `zip -qr` on Linux; for `extractZip`, use `tar -xf` on Windows or `unzip -oq` on Linux; for `listZipEntries` / `readZipEntryText`, use `tar -tf` / `tar -xOf` on Windows or `unzip -Z1` / `unzip -p` on Linux (normalize trailing/leading `./` if any, verify zero backslashes).
  - `scripts/lib/fetch.mjs`: Node built-in `fetch()` with redirect following, 3 retries with exponential backoff, atomic `.part` → rename write into cache path, returning cached file path without network call when present unless `force: true`.

- [ ] **Step 5: Run tests to verify they pass**
  - Run: `node --test tests/version.test.mjs tests/archive.test.mjs`
  - Expected: PASS (all tests pass, 0 failures).

- [ ] **Step 6: Commit**
  - `git add .gitignore package.json package-lock.json upstream.json patch/ overlay/ docs/ scripts/lib/ tests/`
  - `git commit -m "feat: initialize plutonium-foundry14 repo with core version, archive, and fetch libs"`

---

### Task 2: Idempotent Patch Engine (`scripts/apply-patches.mjs`)

**Files:**
- Create: `scripts/apply-patches.mjs`
- Test: `tests/apply-patches.test.mjs`

**Interfaces:**
- Consumes: `scripts/lib/version.mjs` (`validateReleaseVersion`, `expectedTagForVersion`)
- Produces: `applyPatches({ moduleDir: string, overlayDir: string, officialDir?: string, officialManifest?: object, repo: string, releaseVersion: string, track: "community" | "official-port", syncFromOfficial?: { css?: boolean, compatibility?: boolean, systems?: boolean } }) -> Promise<PatchReport>`
  - `PatchReport`: `{ releaseVersion, track, repo, patches: Array<{ id: string, status: "applied" | "already-fixed" | "skipped", detail: string }> }`
  - Also supports direct CLI execution (`node scripts/apply-patches.mjs --module-dir ...`).

- [ ] **Step 1: Write failing test `tests/apply-patches.test.mjs`**
  - Create helper building a minimal temp module dir mimicking community `2.20.7.cn.1`:
    - `module.json` with `id: "plutonium-cn"`, `version: "2.20.7.cn.1"`, `manifest`/`download` pointing to `5eTools-Plutonium-CN`, `styles: ["./css/main.css"]`, `compatibility: { minimum: "14", verified: "14.370", maximum: "14.999" }`, `relationships.systems` with `dnd5e` (`6.1.1`), `dnd4e`, `lancer`.
    - `css/main.css` (`/* old */`), `js/5et/filter/filter-constants.js` (exporting `EVNT_VALCHANGE`, `PILL_STATE__IGNORE`, `PILL_STATE__NO`), `js/Bundle.js` (importing `{EVNT_VALCHANGE, PILL_STATE__NO}` and referencing `PILL_STATE__IGNORE`), `js/5et/render.js` (containing `getSectionTitle_(船体)`).
    - Official fixture dir with `css/main.css` (`/* official 2.20.7 */`), `css/main.css.map`, and `officialManifest` (`14.371`, `dnd5e 6.1.2`, plus `daggerheart`, `pf2e`, `draw-steel`).
  - `test("applies all 5 patches cleanly on community fixture")`: assert `css/patch-rollbox-min.css` copied byte-exact; `css/main.css` matches official; `js/Bundle.js` imports `PILL_STATE__IGNORE`; `js/5et/render.js` has `getSectionTitle_("船体")` and 0 bare `船体`; `module.json` has `id === "plutonium-cn"`, `version === "2.20.7.cn.1.1"`, `manifest === "https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json"`, `download === "https://github.com/Penguin134/plutonium-foundry14/releases/download/v2.20.7.cn.1.1/plutonium-cn.zip"`, `styles` = `["./css/main.css", "./css/patch-rollbox-min.css"]`, `compatibility.verified === "14.371"`, `dnd5e.compatibility.verified === "6.1.2"`, systems includes `daggerheart`/`pf2e`/`draw-steel`, and `flags.attributions` updated (not dead `5eTools-Plutonium-CN` URL).
  - `test("is idempotent on second run and handles already-fixed upstream cleanly")`: run `applyPatches` a second time on the already-patched dir; assert `PILL_STATE__IGNORE` appears only once in the import statement, `./css/patch-rollbox-min.css` appears only once in `styles`, and report marks `pill-state-ignore` and `render-hull-quote` as `"already-fixed"`.
  - `test("rejects invalid releaseVersion for track")`: assert throws when `releaseVersion: "2.20.8.p1"` for `"official-port"`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/apply-patches.test.mjs`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/apply-patches.mjs`).

- [ ] **Step 3: Implement `scripts/apply-patches.mjs`**
  - Validate `releaseVersion` via `validateReleaseVersion(releaseVersion, track)`.
  - Implement recursive overlay copy (`overlay/**` → `moduleDir/**`).
  - Implement official `css/main.css` (+ `.map` if present) sync when `track === "community"` and `syncFromOfficial?.css`.
  - Implement idempotent `PILL_STATE__IGNORE` import patch: verify `filter-constants.js` exports `PILL_STATE__IGNORE`, check if `Bundle.js` references `PILL_STATE__IGNORE`, inspect the `import { ... } from "./5et/filter/filter-constants.js"` line, insert `PILL_STATE__IGNORE` sorted without duplicates if absent, else mark `"already-fixed"`.
  - Implement idempotent `js/5et/render.js` replacement `getSectionTitle_(船体)` → `getSectionTitle_("船体")` (mark `"already-fixed"` if 0 occurrences found and `"船体"` already present).
  - Implement `module.json` rewrite: `version`, `manifest`, `download`, `url`, `bugs`, `changelog`, `styles` (insert `./css/patch-rollbox-min.css` directly after `./css/main.css` if missing), merge `compatibility` and `relationships.systems` when enabled (updating matching system id `dnd5e` and appending new system objects without duplicates), and clean up dead `flags.attributions` URL (omit or point to verified live URL checked in Task 1).

- [ ] **Step 4: Run test to verify it passes**
  - Run: `node --test tests/apply-patches.test.mjs`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add scripts/apply-patches.mjs tests/apply-patches.test.mjs`
  - `git commit -m "feat: add idempotent patch engine for CSS, Bundle.js, render.js, and module.json"`

---

### Task 3: Static Verification Gate (`scripts/verify.mjs`)

**Files:**
- Create: `scripts/verify.mjs`
- Test: `tests/verify.test.mjs`

**Interfaces:**
- Consumes: `scripts/lib/version.mjs` (`validateReleaseVersion`, `expectedTagForVersion`), `scripts/lib/archive.mjs` (`listZipEntries`, `readZipEntryText`), `@babel/parser`, `@babel/traverse`
- Produces: `verifyBuild({ moduleDir: string, overlayDir: string, officialBundlePath?: string, zipPath?: string, expectedRepo: string, expectedVersion: string, expectedTrack: "community" | "official-port" }) -> Promise<{ ok: boolean, checks: Array<{ name: string, ok: boolean, detail: string }>, errors: string[] }>`
  - Also supports CLI execution (`node scripts/verify.mjs ...`), exiting with code `1` when `!result.ok`.

- [ ] **Step 1: Write failing test `tests/verify.test.mjs`**
  - Create helper building a valid synthetic patched module + official baseline + zip (`plutonium-cn/` root, side-effect-imported `./5et/provider.js` declaring `globalThis.ProvidedGlobal = {}` and `class SideEffectClass {}`, named-export `./5et/filter/filter-constants.js` exporting `PILL_STATE__IGNORE`, clean `js/Bundle.js` using `ProvidedGlobal`, `SideEffectClass`, `PILL_STATE__IGNORE`, and Foundry global `game`, clean `js/5et/render.js`, valid `search/index-foundry.json`, matching `overlay/css/patch-rollbox-min.css`).
  - `test("passes valid patched build including side-effect globals and zip")`: assert `res.ok === true` and `res.errors.length === 0`.
  - `test("fails when PILL_STATE__IGNORE is referenced without import")`: remove `PILL_STATE__IGNORE` from import; assert `res.ok === false` and error names `PILL_STATE__IGNORE`.
  - `test("fails when a local helper like roleToCn is referenced without declaration")`: add `roleToCn("gm")` call in `Bundle.js` not in official; assert `res.ok === false` and error names `roleToCn`.
  - `test("fails when bare getSectionTitle_(船体) remains in render.js")`: inject bare `船体`; assert `res.ok === false`.
  - `test("fails when css/patch-rollbox-min.css drifts or module.json points to wrong repo")`: assert `res.ok === false` for each.
  - `test("fails when zip leaks node_modules or search/index-foundry.json is invalid JSON")`: assert `res.ok === false` for each.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/verify.test.mjs`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/verify.mjs`).

- [ ] **Step 3: Implement `scripts/verify.mjs`**
  - Implement all 8 checks from Spec §5.5:
    1. `module.json` validity, `id === "plutonium-cn"`, `validateReleaseVersion(version, expectedTrack)`, `manifest` / `download` match `expectedRepo` + `expectedTagForVersion(expectedVersion)`, `styles` includes `./css/patch-rollbox-min.css`, and all `esmodules`/`styles`/`languages`/`packs` paths exist on disk.
    2. `css/patch-rollbox-min.css` byte-identical to `overlay/css/patch-rollbox-min.css`.
    3. `js/5et/render.js` has 0 occurrences of `getSectionTitle_(船体)`.
    4. `@babel/parser` parses `js/Bundle.js` and `js/5et/render.js` with 0 errors.
    5. All `ImportDeclaration`s in `js/Bundle.js` resolve to files on disk and all named/default specifiers exist as exports (adapted from `_work/debug/audit_imports.mjs`).
    6. Scope-aware unresolved-identifier audit (adapted from `_work/debug/audit_unresolved.mjs`): collect unresolved identifiers in `deliverable` and `official` (if provided), subtract top-level declarations (`var`/`let`/`const`/`function`/`class`) and `globalThis.X =` / `window.X =` assignments in all side-effect-imported modules from `Bundle.js`, and fail if `unresolved(deliverable) \ (unresolved(official) ∪ sideEffectProvided)` is non-empty!
    7. `search/index-foundry.json` parses as valid non-empty JSON.
    8. When `zipPath` provided: `listZipEntries` has single root `plutonium-cn/`, zero backslashes, zero `node_modules/` paths, and `readZipEntryText(zipPath, "plutonium-cn/module.json")` matches `moduleDir/module.json` byte-for-byte.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `node --test tests/verify.test.mjs`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add scripts/verify.mjs tests/verify.test.mjs`
  - `git commit -m "feat: add 8-check AST, import, unresolved-diff, and zip verification gate"`

---

### Task 4: Community-Track Build Orchestrator (`scripts/build.mjs`) & Local Foundry Deployer (`scripts/install-local.mjs`)

**Files:**
- Create: `scripts/build.mjs`, `scripts/install-local.mjs`
- Test: `tests/install-local.test.mjs`

**Interfaces:**
- Consumes: `scripts/lib/fetch.mjs`, `scripts/lib/archive.mjs`, `scripts/lib/version.mjs`, `scripts/apply-patches.mjs`, `scripts/verify.mjs`
- Produces:
  - `scripts/build.mjs`: CLI supporting `--config <path>` (default `upstream.json`), `--track <community|official-port>`, `--release-version <ver>`, `--community-tag <tag>`, `--official-tag <tag>`, `--ref-community-tag <tag>`, `--ref-official-tag <tag>`, `--mirror-ref <ref>`, `--cache-dir <dir>` (default `.cache`), `--dist-dir <dir>` (default `dist`), `--skip-zip`. Produces `dist/plutonium-cn/`, `dist/module.json`, `dist/module-foundry14.json`, `dist/patch-report.json`, and `dist/plutonium-cn.zip` (unless `--skip-zip`).
  - `scripts/install-local.mjs`: `installLocal({ distModuleDir: string, targetDir: string }) -> Promise<{ preservedStorageFiles: number }>` + CLI (`--dist-dir`, `--target-dir`, default target `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`).

- [ ] **Step 1: Write failing test `tests/install-local.test.mjs`**
  - `test("installLocal replaces module files while preserving existing storage/ user files")`: create fake Foundry target dir containing `old-stale.js` and `storage/user-data.json` (`{"keep":true}`), create fake `dist/plutonium-cn/` with `module.json` (`version: "2.20.7.cn.1.1"`) and `css/patch-rollbox-min.css`, run `installLocal`, assert `old-stale.js` removed, `css/patch-rollbox-min.css` installed, and `storage/user-data.json` preserved intact!
  - `test("installLocal refuses to touch target when dist module.json is missing")`: assert throws and leaves target untouched.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/install-local.test.mjs`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/install-local.mjs`).

- [ ] **Step 3: Implement `scripts/install-local.mjs` and `scripts/build.mjs` (community track + hook for official-port)**
  - `scripts/install-local.mjs`: verify `distModuleDir/module.json` exists and parses with `id === "plutonium-cn"`; if `targetDir/storage` exists and is non-empty, back it up to a sibling temp folder; replace `targetDir` cleanly with `distModuleDir`; restore backed-up `storage/` contents over empty `storage/`; clean up temp folder.
  - `scripts/build.mjs`: load `upstream.json`, apply CLI overrides, validate `releaseVersion` against `track`. For `community` track: download cached `Plutonium-CN-Next/<community.tag>/<community.asset>`, official `plutonium-next/<official.tag>/<official.asset>`, and `module-foundry14.json` via direct GitHub release URLs; extract community zip cleanly into `dist/plutonium-cn/` (handling single-root `plutonium-cn/` extraction cleanly) and official zip into `.cache/extracted/official-<tag>/`; invoke `applyPatches(...)`; write `dist/module.json`, `dist/module-foundry14.json`, `dist/patch-report.json`; invoke `createZip` to produce `dist/plutonium-cn.zip`; invoke `verifyBuild(...)` passing `officialBundlePath` from extracted official `v2.20.7`. For `official-port` track: dynamically import `scripts/port-official.mjs` (implemented in Task 5/6).

- [ ] **Step 4: Run unit tests AND real `v2.20.7` community-track end-to-end build**
  - Run: `node --test tests/install-local.test.mjs` → Expected: PASS.
  - Run: `node scripts/build.mjs` (real `2.20.7.cn.1` + official `v2.20.7` download, patch, zip, and full 8-check `verify.mjs`!).
  - Expected: Exit code 0; `dist/plutonium-cn.zip` created; `dist/patch-report.json` shows `patch-rollbox-min.css`, `pill-state-ignore`, `render-hull-quote`, official CSS/compat sync, and `module.json` rewrite all applied; `verify.mjs` passes with 0 parse errors, 0 broken imports, and 0 newly introduced unresolved identifiers vs official `v2.20.7`.

- [ ] **Step 5: Commit**
  - `git add scripts/build.mjs scripts/install-local.mjs tests/install-local.test.mjs`
  - `git commit -m "feat: add community-track build orchestrator and storage-safe local installer"`

---

### Task 5: Self-Contained Alignment Lib (`scripts/lib/align.mjs`) & Official-Port Builder (`scripts/port-official.mjs`)

**Files:**
- Create: `scripts/lib/align.mjs`, `scripts/port-official.mjs`
- Test: `tests/align.test.mjs`, `tests/port-official.test.mjs`

**Interfaces:**
- Consumes: `scripts/lib/archive.mjs`, `@babel/parser`, `@babel/traverse`, `patch/port-overrides.json`
- Produces `scripts/lib/align.mjs`:
  - `alignLines(aLines: string[], bLines: string[], minKeyLen?: number) -> { anchors: Array<[number, number]>, gaps: Array<{ aStart, aEnd, bStart, bEnd, aLen, bLen }> }`
  - `extractEqualGapPairs(aLines: string[], bLines: string[], gaps) -> Array<{ ai: number, bi: number, a: string, b: string }>`
  - `extractInsertedBlocks(aLines: string[], bLines: string[], gaps) -> Array<{ anchorBefore: string, anchorAfter: string, refOfficialLine: number, lines: string[] }>`
  - `buildDictionaries(pairs) -> { lineDict: Map<string, string>, codeChanges: Array<{ ai: number, bi: number, a: string, b: string }>, stringDict: Map<string, string> }`
  - `discoverExternalizedSpans(refOfficialLines: string[], refCnLines: string[], alignment) -> Array<{ refStart: number, refEnd: number, imports: string[], startAnchors: string[], endAnchors: string[], declaredSymbols: string[], suffixedRewrites: Array<{ from: string, to: string }> }>`
- Produces `scripts/port-official.mjs`:
  - `portOfficial({ officialDir: string, refOfficialDir: string, refCnDir: string, mirrorDir: string, outDir: string, cacheDir: string, overridesPath?: string, regenerateSearchIndex?: boolean }) -> Promise<PortReport>`
  - `regenerateSearchIndexIsolated({ moduleDir: string, cacheDir: string }) -> Promise<{ ok: boolean, entryCount: number }>`

- [ ] **Step 1: Write failing tests `tests/align.test.mjs` and `tests/port-official.test.mjs`**
  - `tests/align.test.mjs`:
    - `test("alignLines + discoverExternalizedSpans detects externalized module span, import lines, and $1 suffix rewrite")`: build synthetic `refOfficial` containing an inline module block defining `class Foo$1 {}` and later referencing `Foo$1`, and `refCn` replacing that block with `import {Foo} from "./5et/foo.js";` and rewriting `Foo$1` → `Foo`; assert `discoverExternalizedSpans` finds the span, `imports`, `declaredSymbols: ["Foo"]`, and rewrite `Foo$1 -> Foo`.
    - `test("extractInsertedBlocks captures CN-only helper declaration like function roleToCn")`: build `refOfficial` vs `refCn` where `refCn` inserts a 5-line `function roleToCn(role) { ... }` block between stable anchors; assert `extractInsertedBlocks` captures it with surrounding anchors.
    - `test("buildDictionaries separates string-only translations from code changes")`.
  - `tests/port-official.test.mjs`:
    - `test("portOfficial ports synthetic new-official bundle using ref pair: splits externalized span, translates lines, inserts CN-only helper, auto-augments missing named import, and produces valid bundle")`: synthetic `newOfficial` shifts line numbers, adds a new reference to `PILL_STATE__IGNORE` (exported by `./5et/filter/filter-constants.js`), and keeps the `roleToCn` call site; assert ported `outDir/js/Bundle.js` passes `@babel/parser`, imports `PILL_STATE__IGNORE`, defines `roleToCn`, translates strings, rewrites `Foo$1 -> Foo`, and has 0 `node_modules/` inside `outDir`.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `node --test tests/align.test.mjs tests/port-official.test.mjs`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `scripts/lib/align.mjs` and `scripts/port-official.mjs`**
  - `scripts/lib/align.mjs`: clean ESM library generalizing `_work/align.mjs` + `_work/linepairs.mjs` + `_work/makedict.mjs`, plus `extractInsertedBlocks` (zero-length `aLen === 0 && bLen > 0` gaps whose lines contain `function`/`const`/`let`/`class` declarations referenced later in `refCn`, bounded by nearest non-empty context anchors) and `discoverExternalizedSpans` (scans gaps where `refCn` has `import ...` declarations replacing large `aLen >= 10` blocks in `refOfficial`, parses deleted span with `@babel/parser` to list top-level declared symbols & `$N` suffixed names, and records start/end structural anchor lines).
  - `scripts/port-official.mjs`:
    1. Align `refOfficial` ↔ `refCn` and `refOfficial` ↔ `newOfficial`.
    2. Project each discovered externalized span onto `newOfficial` via the `refOfficial ↔ newOfficial` LIS anchors + boundary signature matching (with optional `patch/port-overrides.json` overrides), replace spans with their `import` lines, and rewrite `$N`-suffixed symbol references for externalized symbols.
    3. Project & apply CN-only inserted helper blocks (`roleToCn`, `cnSkill`, etc.), line-level translations, position-projected code changes (`ent.name -> ent.ENG_name`, etc.), and string-literal fallback translations.
    4. Run AST unresolved-identifier pass against already-imported local modules (`./5et/**`, `../shared/**`, `../art-js/**`): automatically add any missing named import exported by an imported module (e.g. `PILL_STATE__IGNORE`).
    5. Assemble `outDir`: copy `officialDir`, overlay `js/Bundle.js`, copy `js/5et/**` (from `mirrorDir/js` with fallback to `refCnDir/js/5et` for CN-specific files), overlay Chinese `data/**` (from `mirrorDir/data` / `refCnDir/data` while keeping any new official files), copy `lang/**`, `shared/SharedConsts.js`, `template/**`, `node/`, `package.json`, and CN `module.json` template (merging `officialDir/module.json` compatibility & systems).
    6. Implement `regenerateSearchIndexIsolated`: install `5etools-utils` + `commander` once inside `${cacheDir}/search-index-tools/` (`npm install --no-audit --no-fund`), run `node/generate-search-index.js` with `cwd = outDir` and `NODE_PATH = ${cacheDir}/search-index-tools/node_modules` (or lightweight loader hook / ESM resolution via `createRequire` / symlinked temp workspace if `generate-search-index.js` uses ESM `import "5etools-utils"` — NOTE: Node ESM does NOT read `NODE_PATH`! So run `generate-search-index.js` inside a temporary directory OR temporarily link `.cache/search-index-tools/node_modules` ONLY during index generation inside a staging temp dir and copy ONLY `search/index-foundry.json` back into `outDir/search/index-foundry.json`! That guarantees `outDir` NEVER touches `node_modules` at all!).

- [ ] **Step 4: Run unit tests to verify they pass**
  - Run: `node --test tests/align.test.mjs tests/port-official.test.mjs`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add scripts/lib/align.mjs scripts/port-official.mjs tests/align.test.mjs tests/port-official.test.mjs`
  - `git commit -m "feat: implement self-contained diff-inferred official-port builder and isolated search index generator"`

---

### Task 6: Wire `official-port` into `build.mjs` & Calibrate End-to-End on Real `v2.20.6 → v2.20.7` Bundles

**Files:**
- Modify: `scripts/build.mjs` (wire `track === "official-port"` downloading `refCommunityTag`, `refOfficialTag`, `officialTag`, and `mirrorRef` `tar.gz`, calling `portOfficial` → `applyPatches` → `createZip` → `verifyBuild`)
- Modify (as needed by real calibration findings): `scripts/lib/align.mjs`, `scripts/port-official.mjs`, `patch/port-overrides.json`

**Interfaces:**
- Consumes: `scripts/port-official.mjs`, `scripts/apply-patches.mjs`, `scripts/verify.mjs`, `scripts/lib/fetch.mjs`, `scripts/lib/archive.mjs`

- [ ] **Step 1: Wire `official-port` track into `scripts/build.mjs`**
  - Download & extract into `.cache/`:
    - Official target (`official.tag` → `plutonium-foundry14.zip` + `module-foundry14.json`)
    - Reference CN (`portFallback.referenceCommunityTag` → `plutonium-cn.zip`)
    - Reference Official (`portFallback.referenceOfficialTag` → `plutonium-foundry14.zip`)
    - Mirror (`https://github.com/${mirrorRepo}/archive/refs/heads/${mirrorRef}.tar.gz`, or reuse local `--mirror-dir` if supplied).
  - Run `portOfficial` → `applyPatches` → `createZip` → `verifyBuild`.

- [ ] **Step 2: Run real cross-version calibration (`v2.20.6` ref → official `v2.20.7` target)**
  - Run: `node scripts/build.mjs --track official-port --official-tag v2.20.7 --ref-community-tag 2.20.6.cn.1 --ref-official-tag v2.20.6 --release-version 2.20.7.0.1 --dist-dir .cache/calibration-dist`
  - Inspect full output of `portOfficial`, `applyPatches`, and `verifyBuild`:
    - Check parse errors = 0, broken imports = 0, unresolved diff vs official `v2.20.7` = 0, regenerated `search/index-foundry.json` valid & non-empty, zip has single root `plutonium-cn/` and 0 `node_modules/` entries.
    - Cross-check CJK character/string count in `.cache/calibration-dist/plutonium-cn/js/Bundle.js` against real community `2.20.7.cn.1` `js/Bundle.js` (target: ≥ 95% CJK retention).

- [ ] **Step 3: Fix any real-bundle edge cases uncovered during calibration and add regression tests**
  - If calibration exposes any boundary/symbol/ESM-resolution edge case, fix the general mechanism in `scripts/lib/align.mjs` or `scripts/port-official.mjs` (avoiding brittle hardcoded hacks), add a corresponding unit test in `tests/`, and re-run calibration until **all 8 `verify.mjs` checks pass with 0 errors**.

- [ ] **Step 4: Re-run full unit tests + both tracks**
  - Run: `node --test tests/*.test.mjs` → PASS.
  - Run: `node scripts/build.mjs` (community track `2.20.7.cn.1.1`) → PASS.
  - Run: `node scripts/build.mjs --track official-port --official-tag v2.20.7 --ref-community-tag 2.20.6.cn.1 --ref-official-tag v2.20.6 --release-version 2.20.7.0.1 --dist-dir .cache/calibration-dist` → PASS.

- [ ] **Step 5: Commit**
  - `git add scripts/ patch/ tests/`
  - `git commit -m "feat: wire and calibrate official-port track end-to-end on v2.20.6 -> v2.20.7"`

---

### Task 7: GitHub Actions Workflows (`ci.yml`, `release.yml`), Documentation & Local Foundry Deployment

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/release.yml`
- Create: `README.md`, `docs/porting-runbook.md`
- Deploy (local Foundry, outside Git): `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`

- [ ] **Step 1: Create `.github/workflows/ci.yml` and `.github/workflows/release.yml`**
  - `ci.yml`: triggers on `push` & `pull_request` to `main`; runs `actions/checkout@v4`, `actions/setup-node@v4` (Node 22, cache npm), `npm ci`, `npm test`, `node scripts/build.mjs`.
  - `release.yml`:
    - Triggers: `push.tags: ["v*"]` and `workflow_dispatch` (inputs: `release_version`, `track`, `community_tag`, `official_tag`, `ref_community_tag`, `ref_official_tag`, `prerelease`, `dry_run`).
    - Permissions: `contents: write`.
    - On tag push `v*`: strictly validate `github.ref_name === "v" + upstream.json.releaseVersion` (exit 1 on mismatch).
    - On `workflow_dispatch`: if any override inputs are provided, update `upstream.json` in working tree, run `npm test` + `node scripts/build.mjs` (full build + 8-check `verify.mjs`) FIRST; ONLY if verification passes and `dry_run !== true`, commit updated `upstream.json` to `main` with `chore(release): bump upstream.json to <ver> [skip ci]` and create/push tag `v<ver>`.
    - Publish GitHub Release via `softprops/action-gh-release@v2` uploading `dist/plutonium-cn.zip`, `dist/module.json`, `dist/module-foundry14.json`, with structured release notes containing Foundry Manifest URL `https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json`, track, upstream tags, and `dist/patch-report.json` summary.

- [ ] **Step 2: Write `README.md` and `docs/porting-runbook.md`**
  - `README.md`: concise Chinese + technical guide covering:
    - Foundry VTT manifest install URL (`https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json`)
    - What patches are maintained (right-side 31px `.rollbox-min` fix, `PILL_STATE__IGNORE` import, `render.js` `船体` quote, official CSS/compat sync)
    - Local build / verify / install commands (`npm test`, `npm run build`, `npm run install:local`)
    - Two ways to cut a GitHub Release (tag push vs GitHub Actions `workflow_dispatch`)
    - First-time GitHub push commands for `Penguin134/plutonium-foundry14`.
  - `docs/porting-runbook.md`: exact step-by-step operations guide for switching to `official-port` when `Plutonium-CN-Next` stalls, using `patch/port-overrides.json`, and switching smoothly back to `community` once community catches up (explaining monotonic version ordering).

- [ ] **Step 3: Validate YAML syntax, run full verification, and commit**
  - Validate `.github/workflows/ci.yml` and `.github/workflows/release.yml` syntax (parse check via Node/Python PyYAML or strict structure check).
  - Run `npm test` and `node scripts/build.mjs` (producing fresh verified `dist/` for `2.20.7.cn.1.1`).
  - Verify `git status` is clean of `.cache/`, `dist/`, `node_modules/`, and check total tracked repo size (`git ls-files` count & total bytes < 1 MB).
  - `git add .github/ README.md docs/porting-runbook.md`
  - `git commit -m "ci: add GitHub Actions CI/release workflows and documentation"`

- [ ] **Step 4: Deploy verified `2.20.7.cn.1.1` to local Foundry VTT and verify on disk**
  - Run: `node scripts/install-local.mjs`
  - Verify inside `D:\Users\Administrator\AppData\Local\FoundryVTT\Data\modules\plutonium-cn`:
    - `module.json` has `version === "2.20.7.cn.1.1"`, `manifest` & `download` pointing to `Penguin134/plutonium-foundry14`, `styles` includes `./css/patch-rollbox-min.css`.
    - `css/patch-rollbox-min.css` exists and matches `overlay/css/patch-rollbox-min.css`.
    - `js/Bundle.js` imports `PILL_STATE__IGNORE` and `js/5et/render.js` has 0 bare `getSectionTitle_(船体)`.
    - Run `node scripts/verify.mjs` directly against the installed Foundry folder to confirm live deployment passes all static checks!

---

## Self-Review Summary

- **Spec coverage**: Every requirement in `design-spec.md` (§1–§6) maps to a concrete task (archive & git init → Task 1; 5 idempotent patches → Task 2; 8-check verifier → Task 3; community build & local storage-safe install → Task 4; diff-inferred `official-port` + isolated search-index regeneration → Task 5; real `v2.20.6 → v2.20.7` calibration → Task 6; `ci.yml`, `release.yml`, docs, live Foundry deployment → Task 7).
- **Type & interface consistency**: `version.mjs`, `archive.mjs`, `fetch.mjs`, `align.mjs`, `applyPatches`, `verifyBuild`, `portOfficial`, and `installLocal` use consistent parameter names and return shapes across all tasks.
- **Review Focus coverage**: All 5 failure modes have explicit unit/integration tests pinned in their owning tasks.
- **Proportion**: Concise architectural plan with exact interfaces, test assertions, and commands — no bloated full-file code transcripts.
