import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { applyPatches } from "../scripts/apply-patches.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OVERLAY_DIR = path.join(REPO_ROOT, "overlay");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "apply-patches.mjs");
const REPO_SLUG = "Penguin134/plutonium-foundry14";

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pf14-patch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function getPatchStatus(report, id) {
  const entry = report.patches.find((p) => p.id === id);
  assert.ok(entry, `Expected patch entry "${id}" in report`);
  return entry.status;
}

function createCommunityFixture(rootDir) {
  const moduleDir = path.join(rootDir, "plutonium-cn");
  const officialDir = path.join(rootDir, "official");

  writeFile(path.join(moduleDir, "css", "main.css"), "/* old community css */\n");
  writeFile(
    path.join(moduleDir, "js", "5et", "filter", "filter-constants.js"),
    [
      'export const EVNT_VALCHANGE = "valchange";',
      "export const PILL_STATE__IGNORE = 0;",
      "export const PILL_STATE__NO = 2;",
      "",
    ].join("\n"),
  );
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import {EVNT_VALCHANGE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
      "export function demo(state) {",
      "\tif (state === PILL_STATE__IGNORE) return EVNT_VALCHANGE;",
      "\treturn PILL_STATE__NO;",
      "}",
      "",
    ].join("\r\n"),
  );
  writeFile(
    path.join(moduleDir, "js", "5et", "render.js"),
    [
      "function renderVehicle() {",
      "\tconst a = getSectionTitle_(船体);",
      "\tconst b = getSectionTitle_(船体);",
      "\treturn `${a}:${b}`;",
      "}",
      "",
    ].join("\n"),
  );
  writeFile(
    path.join(moduleDir, "module.json"),
    JSON.stringify(
      {
        id: "plutonium-cn",
        title: "Plutonium CN",
        version: "2.20.7.cn.1",
        compatibility: { minimum: "13", verified: "13" },
        styles: ["./css/before.css", "./css/main.css", "./css/after.css"],
        relationships: {
          systems: [
            {
              id: "dnd5e",
              type: "system",
              compatibility: { minimum: "4.0.0", verified: "4.3.0" },
            },
          ],
        },
        flags: {
          attributions: "https://raw.githubusercontent.com/5eTools-Plutonium-CN/Plutonium-CN-Next/main/ATTRIBUTIONS.md",
        },
        manifest: "https://example.com/old/module.json",
        download: "https://example.com/old/plutonium-cn.zip",
        url: "https://example.com/old",
        bugs: "https://example.com/old/issues",
        changelog: "https://example.com/old/releases",
      },
      null,
      2,
    ) + "\n",
  );

  writeFile(path.join(officialDir, "css", "main.css"), "/* official v14 css */\n");
  writeFile(
    path.join(officialDir, "css", "main.css.map"),
    '{"version":3,"file":"main.css"}\n',
  );

  const officialManifest = {
    id: "plutonium",
    version: "2.20.7",
    compatibility: { minimum: "14", verified: "14.348" },
    relationships: {
      systems: [
        {
          id: "dnd5e",
          type: "system",
          compatibility: { minimum: "5.0.0", verified: "5.2.0" },
        },
        {
          id: "daggerheart",
          type: "system",
          compatibility: { minimum: "1.0.0", verified: "1.1.0" },
        },
        {
          id: "pf2e",
          type: "system",
          compatibility: { minimum: "7.0.0", verified: "7.2.0" },
        },
        {
          id: "draw-steel",
          type: "system",
          compatibility: { minimum: "0.8.0", verified: "0.9.0" },
        },
      ],
    },
  };

  return { moduleDir, officialDir, officialManifest };
}

test("applyPatches applies all 5 patches cleanly on community fixture", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    officialManifest,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
    syncFromOfficial: { css: true, compatibility: true, systems: true },
  });

  assert.equal(report.releaseVersion, "2.20.7.cn.1.1");
  assert.equal(report.track, "community");
  assert.equal(report.repo, REPO_SLUG);

  assert.equal(getPatchStatus(report, "overlay-copy"), "applied");
  assert.equal(getPatchStatus(report, "official-css-sync"), "applied");
  assert.equal(getPatchStatus(report, "pill-state-ignore"), "applied");
  assert.equal(getPatchStatus(report, "render-hull-quote"), "applied");
  assert.equal(getPatchStatus(report, "module-manifest"), "applied");

  // Overlay CSS copied byte-for-byte and hides both rollbox-min button and expanded rollbox panel
  const expectedOverlay = fs.readFileSync(
    path.join(OVERLAY_DIR, "css", "patch-rollbox-min.css"),
  );
  const actualOverlay = fs.readFileSync(
    path.join(moduleDir, "css", "patch-rollbox-min.css"),
  );
  assert.deepEqual(actualOverlay, expectedOverlay);
  const overlayCssText = actualOverlay.toString("utf8");
  assert.match(overlayCssText, /body\s*>\s*button\.rollbox-min/);
  assert.match(overlayCssText, /body\s*>\s*div\.rollbox/);
  assert.match(overlayCssText, /display:\s*none\s*!important;/);
  assert.doesNotMatch(overlayCssText, /@layer\s+\w+\s*\{/);

  // Official CSS synced without touching patch-rollbox-min.css
  assert.equal(
    fs.readFileSync(path.join(moduleDir, "css", "main.css"), "utf8"),
    "/* official v14 css */\n",
  );
  assert.equal(
    fs.readFileSync(path.join(moduleDir, "css", "main.css.map"), "utf8"),
    '{"version":3,"file":"main.css"}\n',
  );

  // Bundle.js patched with sorted specifier and CRLF preserved
  const bundleText = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.ok(
    bundleText.includes(
      'import {EVNT_VALCHANGE, PILL_STATE__IGNORE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
    ),
  );
  assert.ok(bundleText.includes("\r\n"));
  assert.equal(bundleText.replace(/\r\n/g, "").includes("\n"), false);

  // render.js patched for every bare occurrence
  const renderText = fs.readFileSync(
    path.join(moduleDir, "js", "5et", "render.js"),
    "utf8",
  );
  assert.equal(renderText.includes("getSectionTitle_(船体)"), false);
  assert.equal(renderText.match(/getSectionTitle_\("船体"\)/g)?.length, 2);

  // module.json exact fields and tab indentation + trailing newline
  const rawManifest = fs.readFileSync(path.join(moduleDir, "module.json"), "utf8");
  assert.ok(rawManifest.endsWith("\n"));
  assert.ok(rawManifest.includes('\t"id": "plutonium-cn"'));
  const manifest = JSON.parse(rawManifest);

  assert.equal(manifest.id, "plutonium-cn");
  assert.equal(manifest.version, "2.20.7.cn.1.1");
  assert.equal(
    manifest.manifest,
    "https://github.com/Penguin134/plutonium-foundry14/releases/latest/download/module.json",
  );
  assert.equal(
    manifest.download,
    "https://github.com/Penguin134/plutonium-foundry14/releases/download/v2.20.7.cn.1.1/plutonium-cn.zip",
  );
  assert.equal(manifest.url, "https://github.com/Penguin134/plutonium-foundry14");
  assert.equal(
    manifest.bugs,
    "https://github.com/Penguin134/plutonium-foundry14/issues",
  );
  assert.equal(
    manifest.changelog,
    "https://github.com/Penguin134/plutonium-foundry14/releases",
  );
  assert.deepEqual(manifest.styles, [
    "./css/before.css",
    "./css/main.css",
    "./css/patch-rollbox-min.css",
    "./css/after.css",
  ]);
  assert.deepEqual(manifest.compatibility, { minimum: "14", verified: "14.348" });
  assert.deepEqual(manifest.relationships.systems, officialManifest.relationships.systems);
  assert.equal("flags" in manifest, false);
});

test("applyPatches is completely idempotent when run a second time", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  const opts = {
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    officialManifest,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
    syncFromOfficial: { css: true, compatibility: true, systems: true },
  };

  await applyPatches(opts);
  const secondReport = await applyPatches(opts);

  assert.equal(getPatchStatus(secondReport, "overlay-copy"), "already-fixed");
  assert.equal(getPatchStatus(secondReport, "official-css-sync"), "already-fixed");
  assert.equal(getPatchStatus(secondReport, "pill-state-ignore"), "already-fixed");
  assert.equal(getPatchStatus(secondReport, "render-hull-quote"), "already-fixed");
  assert.equal(getPatchStatus(secondReport, "module-manifest"), "already-fixed");

  const bundleText = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  const importLine = bundleText.split(/\r?\n/)[0];
  assert.equal(importLine.match(/PILL_STATE__IGNORE/g)?.length, 1);

  const manifest = JSON.parse(
    fs.readFileSync(path.join(moduleDir, "module.json"), "utf8"),
  );
  assert.equal(
    manifest.styles.filter((s) => s === "./css/patch-rollbox-min.css").length,
    1,
  );
  assert.equal(manifest.relationships.systems.length, 4);
  assert.equal(
    new Set(manifest.relationships.systems.map((s) => s.id)).size,
    4,
  );
});

test("applyPatches handles already-fixed upstream fixture and preserves unrelated flags", async (t) => {
  const rootDir = makeTempDir(t);
  const moduleDir = path.join(rootDir, "plutonium-cn");

  writeFile(
    path.join(moduleDir, "js", "5et", "filter", "filter-constants.js"),
    "export const EVNT_VALCHANGE = 'v';\nexport const PILL_STATE__IGNORE = 0;\n",
  );
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    "import {EVNT_VALCHANGE, PILL_STATE__IGNORE} from './5et/filter/filter-constants.js'\nconsole.log(EVNT_VALCHANGE, PILL_STATE__IGNORE);\n",
  );
  writeFile(
    path.join(moduleDir, "js", "5et", "render.js"),
    'const label = getSectionTitle_("船体");\n',
  );
  writeFile(
    path.join(moduleDir, "module.json"),
    JSON.stringify({
      id: "plutonium-cn",
      version: "2.20.7.cn.2",
      styles: ["./css/custom.css"],
      flags: {
        attributions: "https://dead.example/ATTRIBUTIONS.md",
        keepMe: true,
      },
    }),
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.2.1",
    track: "community",
    syncFromOfficial: { css: false, compatibility: false, systems: false },
  });

  assert.equal(getPatchStatus(report, "official-css-sync"), "skipped");
  assert.equal(getPatchStatus(report, "pill-state-ignore"), "already-fixed");
  assert.equal(getPatchStatus(report, "render-hull-quote"), "already-fixed");

  const manifest = JSON.parse(
    fs.readFileSync(path.join(moduleDir, "module.json"), "utf8"),
  );
  assert.deepEqual(manifest.styles, [
    "./css/custom.css",
    "./css/patch-rollbox-min.css",
  ]);
  assert.deepEqual(manifest.flags, { keepMe: true });
});

test("applyPatches skips official-css-sync on official-port track and skips unreferenced PILL_STATE__IGNORE", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    'import {EVNT_VALCHANGE} from "./5et/filter/filter-constants.js";\nconsole.log(EVNT_VALCHANGE);\n',
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    officialManifest,
    repo: REPO_SLUG,
    releaseVersion: "2.20.8.0.1",
    track: "official-port",
    syncFromOfficial: { css: true, compatibility: true, systems: true },
  });

  assert.equal(getPatchStatus(report, "official-css-sync"), "skipped");
  assert.equal(getPatchStatus(report, "pill-state-ignore"), "skipped");
  assert.equal(
    fs.readFileSync(path.join(moduleDir, "css", "main.css"), "utf8"),
    "/* old community css */\n",
  );
});

test("applyPatches rejects invalid releaseVersion, wrong manifest id, and missing import target", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  await assert.rejects(
    () =>
      applyPatches({
        moduleDir,
        overlayDir: OVERLAY_DIR,
        officialDir,
        officialManifest,
        repo: REPO_SLUG,
        releaseVersion: "2.20.8.p1",
        track: "official-port",
      }),
    /Invalid releaseVersion/,
  );

  // Missing filter-constants import statement when PILL_STATE__IGNORE is referenced and exported
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    "export const v = PILL_STATE__IGNORE;\n",
  );
  await assert.rejects(
    () =>
      applyPatches({
        moduleDir,
        overlayDir: OVERLAY_DIR,
        repo: REPO_SLUG,
        releaseVersion: "2.20.7.cn.1.1",
        track: "community",
      }),
    /filter-constants\.js/,
  );

  // Wrong manifest.id
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    'import {EVNT_VALCHANGE, PILL_STATE__IGNORE} from "./5et/filter/filter-constants.js";\nexport const v = PILL_STATE__IGNORE;\n',
  );
  writeFile(
    path.join(moduleDir, "module.json"),
    JSON.stringify({ id: "plutonium", version: "2.20.7" }),
  );
  await assert.rejects(
    () =>
      applyPatches({
        moduleDir,
        overlayDir: OVERLAY_DIR,
        repo: REPO_SLUG,
        releaseVersion: "2.20.7.cn.1.1",
        track: "community",
      }),
    /plutonium-cn/,
  );
});

test("apply-patches.mjs CLI executes with flags and writes report-out", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);
  const officialManifestPath = path.join(rootDir, "module-foundry14.json");
  const reportOutPath = path.join(rootDir, "reports", "patch-report.json");
  writeFile(officialManifestPath, JSON.stringify(officialManifest));

  await execFileAsync(process.execPath, [
    SCRIPT_PATH,
    "--module-dir",
    moduleDir,
    "--overlay-dir",
    OVERLAY_DIR,
    "--official-dir",
    officialDir,
    "--official-manifest",
    officialManifestPath,
    "--repo",
    REPO_SLUG,
    "--release-version",
    "2.20.7.cn.1.1",
    "--track",
    "community",
    "--sync-official-css",
    "--sync-official-compat",
    "--sync-official-systems",
    "--report-out",
    reportOutPath,
  ]);

  const report = JSON.parse(fs.readFileSync(reportOutPath, "utf8"));
  assert.equal(report.releaseVersion, "2.20.7.cn.1.1");
  assert.equal(getPatchStatus(report, "module-manifest"), "applied");
  assert.equal(getPatchStatus(report, "pill-state-ignore"), "applied");
});

test("applyPatches handles single-quote import without semicolon and official dir without map file", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  fs.unlinkSync(path.join(officialDir, "css", "main.css.map"));
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    "import {PILL_STATE__NO, EVNT_VALCHANGE} from './5et/filter/filter-constants.js'\nexport const x = PILL_STATE__IGNORE;\n",
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    officialManifest,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
    syncFromOfficial: { css: true, compatibility: false, systems: false },
  });

  assert.equal(getPatchStatus(report, "official-css-sync"), "applied");
  assert.equal(getPatchStatus(report, "pill-state-ignore"), "applied");
  assert.equal(
    fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8"),
    "import {EVNT_VALCHANGE, PILL_STATE__IGNORE, PILL_STATE__NO} from './5et/filter/filter-constants.js'\nexport const x = PILL_STATE__IGNORE;\n",
  );
});

test("applyPatches detects PILL_STATE__IGNORE after a side-effect import and later from-string", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir } = createCommunityFixture(rootDir);

  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import "./polyfill.js";',
      'import {EVNT_VALCHANGE} from "./5et/filter/filter-constants.js";',
      "export const x = PILL_STATE__IGNORE;",
      'export const msg = "hello from \'world\'";',
      "",
    ].join("\n"),
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });

  assert.equal(getPatchStatus(report, "pill-state-ignore"), "applied");
  assert.ok(
    fs
      .readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8")
      .includes(
        'import {EVNT_VALCHANGE, PILL_STATE__IGNORE} from "./5et/filter/filter-constants.js";',
      ),
  );
});

test("applyPatches repairs missing-5et-imports, lootgen-drop-img, and official-packs-sync idempotently", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir, officialManifest } = createCommunityFixture(rootDir);

  writeFile(
    path.join(moduleDir, "js", "5et", "utils-brew", "utils-brew-registry.js"),
    "export class BrewUtilRegistry {}\n",
  );
  writeFile(
    path.join(
      moduleDir,
      "js",
      "5et",
      "scalecreature",
      "scalecreature-damage-expression.js",
    ),
    "export class ScaleCreatureDamageExpression {}\n",
  );
  writeFile(
    path.join(moduleDir, "js", "5et", "scalecreature", "scalecreature-utils.js"),
    "export class ScaleCreatureUtils {}\n",
  );
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import {EVNT_VALCHANGE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
      "export function demo(state) {",
      "\tif (state === PILL_STATE__IGNORE) return EVNT_VALCHANGE;",
      "\treturn [BrewUtilRegistry, ScaleCreatureDamageExpression, ScaleCreatureUtils, PILL_STATE__NO];",
      "}",
      "class LootGenOutputFvtt {",
      "\tstatic icon() { return { src: _IMG }; }",
      "}",
      "",
    ].join("\n"),
  );

  // Legacy NeDB macros.db present while module.json points to packs/macros
  const manifestPath = path.join(moduleDir, "module.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.packs = [
    {
      name: "macros",
      label: "Macros",
      path: "packs/macros",
      module: "plutonium",
      system: "dnd5e",
      type: "Macro",
    },
  ];
  writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  writeFile(path.join(moduleDir, "packs", "macros.db"), '{"name":"old"}\n');
  writeFile(path.join(officialDir, "packs", "macros", "CURRENT"), "MANIFEST-000002\n");
  writeFile(path.join(officialDir, "packs", "macros", "000005.ldb"), "leveldb-data");

  const opts = {
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    officialManifest,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
    syncFromOfficial: { css: true, compatibility: true, systems: true },
  };

  const first = await applyPatches(opts);
  assert.equal(getPatchStatus(first, "missing-5et-imports"), "applied");
  assert.equal(getPatchStatus(first, "lootgen-drop-img"), "applied");
  assert.equal(getPatchStatus(first, "official-packs-sync"), "applied");

  const patchedBundle = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.ok(
    patchedBundle.includes(
      'import {BrewUtilRegistry} from "./5et/utils-brew/utils-brew-registry.js";',
    ),
  );
  assert.ok(
    patchedBundle.includes(
      'import {ScaleCreatureDamageExpression} from "./5et/scalecreature/scalecreature-damage-expression.js";',
    ),
  );
  assert.ok(
    patchedBundle.includes(
      'import {ScaleCreatureUtils} from "./5et/scalecreature/scalecreature-utils.js";',
    ),
  );
  const imgDecl = 'const _IMG = "icons/containers/chest/chest-worn-oak-tan.webp";';
  const imgIdx = patchedBundle.indexOf(imgDecl);
  const classIdx = patchedBundle.indexOf("class LootGenOutputFvtt");
  assert.ok(imgIdx !== -1 && classIdx !== -1 && imgIdx < classIdx);

  assert.equal(
    fs.readFileSync(path.join(moduleDir, "packs", "macros", "CURRENT"), "utf8"),
    "MANIFEST-000002\n",
  );
  assert.equal(fs.existsSync(path.join(moduleDir, "packs", "macros.db")), false);

  // Double-run idempotency
  const second = await applyPatches(opts);
  assert.equal(getPatchStatus(second, "missing-5et-imports"), "already-fixed");
  assert.equal(getPatchStatus(second, "lootgen-drop-img"), "already-fixed");
  assert.equal(getPatchStatus(second, "official-packs-sync"), "already-fixed");

  const secondBundle = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.equal(secondBundle, patchedBundle);
});

test("applyPatches merges missing-5et-imports into existing specifier import and skips when unused", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir } = createCommunityFixture(rootDir);

  writeFile(
    path.join(moduleDir, "js", "5et", "scalecreature", "scalecreature-utils.js"),
    "export const OTHER_UTIL = 1;\nexport class ScaleCreatureUtils {}\n",
  );
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import {OTHER_UTIL} from "./5et/scalecreature/scalecreature-utils.js";',
      "export const out = [OTHER_UTIL, ScaleCreatureUtils];",
      "",
    ].join("\n"),
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });

  assert.equal(getPatchStatus(report, "missing-5et-imports"), "applied");
  assert.equal(getPatchStatus(report, "lootgen-drop-img"), "skipped");
  assert.equal(getPatchStatus(report, "official-packs-sync"), "skipped");

  const bundle = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.ok(
    bundle.includes(
      'import {OTHER_UTIL, ScaleCreatureUtils} from "./5et/scalecreature/scalecreature-utils.js";',
    ),
  );
  assert.equal(bundle.match(/scalecreature-utils\.js/g)?.length, 1);
});

test("applyPatches keeps legacy packs/macros.db when module.json still references it", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir, officialDir } = createCommunityFixture(rootDir);

  const manifestPath = path.join(moduleDir, "module.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.packs = [
    { name: "macros", label: "Macros", path: "packs/macros", type: "Macro" },
    { name: "legacy", label: "Legacy", path: "packs/macros.db", type: "Macro" },
  ];
  writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  writeFile(path.join(moduleDir, "packs", "macros.db"), '{"keep":true}\n');
  writeFile(path.join(officialDir, "packs", "macros", "CURRENT"), "MANIFEST-000002\n");

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    officialDir,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });

  assert.equal(getPatchStatus(report, "official-packs-sync"), "applied");
  assert.equal(fs.existsSync(path.join(moduleDir, "packs", "macros", "CURRENT")), true);
  assert.equal(fs.existsSync(path.join(moduleDir, "packs", "macros.db")), true);
});

test("applyPatches uses AST scanning so regex /* literal does not swallow missing imports or PILL_STATE__IGNORE", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir } = createCommunityFixture(rootDir);

  writeFile(
    path.join(moduleDir, "js", "5et", "utils-brew", "utils-brew-registry.js"),
    "export class BrewUtilRegistry {}\n",
  );
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import {EVNT_VALCHANGE} from "./5et/filter/filter-constants.js";',
      'export function normalizeUrl(url) { return url.replace(/^(.*?)\\/*$/, "$1/"); }',
      "export function demo(state) {",
      "\tif (state === PILL_STATE__IGNORE) return [EVNT_VALCHANGE, BrewUtilRegistry];",
      "\treturn null;",
      "}",
      'export function closeMarker() { return "/* not a comment */"; }',
      "",
    ].join("\n"),
  );

  const report = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });

  assert.equal(getPatchStatus(report, "pill-state-ignore"), "applied");
  assert.equal(getPatchStatus(report, "missing-5et-imports"), "applied");
  const patched = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.ok(
    patched.includes(
      'import {EVNT_VALCHANGE, PILL_STATE__IGNORE} from "./5et/filter/filter-constants.js";',
    ),
  );
  assert.ok(
    patched.includes(
      'import {BrewUtilRegistry} from "./5et/utils-brew/utils-brew-registry.js";',
    ),
  );
});

test("applyPatches AST lootgen-drop-img skips this._IMG and comment-only refs, and still inserts top-level _IMG when shadowed locally", async (t) => {
  const rootDir = makeTempDir(t);
  const { moduleDir } = createCommunityFixture(rootDir);

  // Case 1: Only this._IMG and comment-only PILL_STATE__IGNORE -> both skipped.
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'import {EVNT_VALCHANGE} from "./5et/filter/filter-constants.js";',
      "// PILL_STATE__IGNORE should be ignored in comments",
      "export class Box { getImg() { return [this._IMG, EVNT_VALCHANGE]; } }",
      "",
    ].join("\n"),
  );

  const skipReport = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });
  assert.equal(getPatchStatus(skipReport, "pill-state-ignore"), "skipped");
  assert.equal(getPatchStatus(skipReport, "lootgen-drop-img"), "skipped");
  const skippedBundle = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  assert.equal(skippedBundle.includes("const _IMG ="), false);

  // Case 2: Unrelated function-local const _IMG alongside unresolved top-level _IMG reference -> still inserts top-level const _IMG.
  writeFile(
    path.join(moduleDir, "js", "Bundle.js"),
    [
      'export function unrelated() { const _IMG = "x"; return _IMG; }',
      "class LootGenOutputFvtt {",
      "\tstatic icon() { return { src: _IMG }; }",
      "}",
      "export { LootGenOutputFvtt };",
      "",
    ].join("\n"),
  );

  const insertReport = await applyPatches({
    moduleDir,
    overlayDir: OVERLAY_DIR,
    repo: REPO_SLUG,
    releaseVersion: "2.20.7.cn.1.1",
    track: "community",
  });
  assert.equal(getPatchStatus(insertReport, "lootgen-drop-img"), "applied");
  const insertedBundle = fs.readFileSync(path.join(moduleDir, "js", "Bundle.js"), "utf8");
  const imgDecl = 'const _IMG = "icons/containers/chest/chest-worn-oak-tan.webp";';
  const imgIdx = insertedBundle.indexOf(imgDecl);
  const classIdx = insertedBundle.indexOf("class LootGenOutputFvtt");
  assert.ok(imgIdx !== -1 && classIdx !== -1 && imgIdx < classIdx);
});
