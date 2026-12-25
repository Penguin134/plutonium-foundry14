import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "@babel/parser";
import {
  portOfficial,
  regenerateSearchIndexIsolated,
} from "../scripts/port-official.mjs";

const PARSE_OPTS = {
  sourceType: "module",
  plugins: [
    "jsx",
    "classProperties",
    "optionalChaining",
    "objectRestSpread",
    "importAttributes",
  ],
  errorRecovery: true,
};

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function buildSyntheticPortFixture(t) {
  const root = makeTempDir("pf14-port-test-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const refOfficialDir = path.join(root, "ref-official");
  const refCnDir = path.join(root, "ref-cn");
  const officialDir = path.join(root, "new-official");
  const mirrorDir = path.join(root, "mirror");
  const outDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");
  const overridesPath = path.join(root, "port-overrides.json");

  const refOfficialBundle = [
    "// === bundle header anchor unique 0001 ===",
    'import {EVNT_VALCHANGE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
    "const headerMarkerLineAlpha = 'header-marker-line-alpha-unique';",
    "// src/5et/foo.js",
    "class Foo$1 {",
    "  constructor(label) { this.label = label; }",
    "}",
    "const unusedFooConst$3 = 999;",
    "// end src/5et/foo.js",
    "const afterFooSectionUniqueAnchor = 'after-foo-section-unique-anchor';",
    "export function createFooInstance() {",
    "  return new Foo$1('ok');",
    "}",
    "class UtilFvttMinimumRolesContainer {",
    "  static getMinimumRolesEnum() {",
    "    const roleKeys = Object.keys(CONST.USER_ROLES);",
    "    return roleKeys.map(name => ({",
    "      name: name.toTitleCase(),",
    "      value: CONST.USER_ROLES[name],",
    "    }));",
    "  }",
    "}",
    "const middleUniqueAnchorDivider = 'middle-unique-anchor-divider-001';",
    "export function renderSettingsPanel(ent) {",
    '  const title = "Minimum Role";',
    '  const fallback = "Save Changes";',
    "  const key = ent.name;",
    "  return { title, fallback, key, evt: EVNT_VALCHANGE, no: PILL_STATE__NO };",
    "}",
    "const footerUniqueAnchorMarker = 'footer-unique-anchor-marker-999';",
    "",
  ].join("\n");

  const refCnBundle = [
    "// === bundle header anchor unique 0001 ===",
    'import {EVNT_VALCHANGE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
    "const headerMarkerLineAlpha = 'header-marker-line-alpha-unique';",
    'import {Foo} from "./5et/foo.js";',
    "const afterFooSectionUniqueAnchor = 'after-foo-section-unique-anchor';",
    "export function createFooInstance() {",
    "  return new Foo('ok');",
    "}",
    "class UtilFvttMinimumRolesContainer {",
    "  static getMinimumRolesEnum() {",
    "    function roleToCn(role) {",
    "      switch (role) {",
    '        case "PLAYER": return "玩家";',
    "        default: return role.toTitleCase();",
    "      }",
    "    }",
    "    const roleKeys = Object.keys(CONST.USER_ROLES);",
    "    return roleKeys.map(name => ({",
    "      name: roleToCn(name),",
    "      value: CONST.USER_ROLES[name],",
    "    }));",
    "  }",
    "}",
    "const middleUniqueAnchorDivider = 'middle-unique-anchor-divider-001';",
    "export function renderSettingsPanel(ent) {",
    '  const title = "最低权限";',
    '  const fallback = "保存更改";',
    "  const key = ent.ENG_name;",
    "  return { title, fallback, key, evt: EVNT_VALCHANGE, no: PILL_STATE__NO };",
    "}",
    "const footerUniqueAnchorMarker = 'footer-unique-anchor-marker-999';",
    "",
  ].join("\n");

  // New official shifts line numbers, adds a PILL_STATE__IGNORE reference,
  // refactors `const fallback = "Save Changes";` -> `let fallback = "Save Changes";`
  // so string-literal fallback is exercised, and keeps a comment containing "Minimum Role"
  // plus a shadowed local Foo$1 that must not be rewritten.
  const newOfficialBundle = [
    "// === new official shifted banner line 1 ===",
    "// === new official shifted banner line 2 ===",
    "// === bundle header anchor unique 0001 ===",
    'import {EVNT_VALCHANGE, PILL_STATE__NO} from "./5et/filter/filter-constants.js";',
    "const headerMarkerLineAlpha = 'header-marker-line-alpha-unique';",
    "// src/5et/foo.js",
    "class Foo$1 {",
    "  constructor(label) { this.label = label; }",
    "}",
    "const unusedFooConst$3 = 999;",
    "// end src/5et/foo.js",
    "const afterFooSectionUniqueAnchor = 'after-foo-section-unique-anchor';",
    "export function createFooInstance() {",
    "  return new Foo$1('ok');",
    "}",
    "export function shadowedFooCheck() {",
    "  const Foo$1 = { keepLocal: true };",
    "  return Foo$1;",
    "}",
    "class UtilFvttMinimumRolesContainer {",
    "  static getMinimumRolesEnum() {",
    "    const roleKeys = Object.keys(CONST.USER_ROLES);",
    "    return roleKeys.map(name => ({",
    "      name: name.toTitleCase(),",
    "      value: CONST.USER_ROLES[name],",
    "    }));",
    "  }",
    "}",
    "const middleUniqueAnchorDivider = 'middle-unique-anchor-divider-001';",
    "// comment mentioning \"Minimum Role\" and \"Save Changes\" must stay intact",
    "export function renderSettingsPanel(ent) {",
    '  const title = "Minimum Role";',
    '  let fallback = "Save Changes";',
    "  const key = ent.name;",
    '  const literalMention = "Foo$1";',
    "  return { title, fallback, key, literalMention, evt: EVNT_VALCHANGE, no: PILL_STATE__NO, ignore: PILL_STATE__IGNORE };",
    "}",
    "const footerUniqueAnchorMarker = 'footer-unique-anchor-marker-999';",
    "",
  ].join("\n");

  writeFile(path.join(refOfficialDir, "js", "Bundle.js"), refOfficialBundle);
  writeFile(path.join(refCnDir, "js", "Bundle.js"), refCnBundle);
  writeFile(path.join(officialDir, "js", "Bundle.js"), newOfficialBundle);

  // Module manifests
  writeFile(
    path.join(refCnDir, "module.json"),
    JSON.stringify(
      {
        id: "plutonium-cn",
        title: "Plutonium CN",
        version: "2.20.6",
        compatibility: { minimum: "13", verified: "13" },
        relationships: {
          systems: [{ id: "dnd5e", type: "system", compatibility: { minimum: "4.0.0" } }],
        },
        esmodules: ["./js/Bundle.js"],
      },
      null,
      2,
    ),
  );
  writeFile(
    path.join(officialDir, "module.json"),
    JSON.stringify(
      {
        id: "plutonium",
        title: "Plutonium",
        version: "2.20.7",
        compatibility: { minimum: "14", verified: "14.369" },
        relationships: {
          systems: [
            { id: "dnd5e", type: "system", compatibility: { minimum: "6.0.0" } },
            { id: "pf2e", type: "system", compatibility: { minimum: "7.0.0" } },
          ],
        },
        esmodules: ["./js/Bundle.js"],
      },
      null,
      2,
    ),
  );

  // Local 5et modules in refCnDir and mirrorDir
  writeFile(
    path.join(refCnDir, "js", "5et", "filter", "filter-constants.js"),
    [
      "export const EVNT_VALCHANGE = 'valchange';",
      "export const PILL_STATE__IGNORE = 0;",
      "export const PILL_STATE__NO = 2;",
      "",
    ].join("\n"),
  );
  writeFile(
    path.join(refCnDir, "js", "5et", "foo.js"),
    "export class Foo { constructor(label) { this.label = 'old-cn-' + label; } }\n",
  );
  writeFile(
    path.join(refCnDir, "js", "5et", "cn-only.js"),
    "export const CN_ONLY = true;\n",
  );
  writeFile(
    path.join(mirrorDir, "js", "foo.js"),
    "export class Foo { constructor(label) { this.label = 'mirror-' + label; } }\n",
  );
  writeFile(
    path.join(mirrorDir, "js", "web-only.js"),
    "export const WEB_ONLY = true;\n",
  );

  // Data files: official-new.json only in officialDir; mirrorDir is strictly newer (more bestiary sources).
  writeFile(path.join(officialDir, "data", "official-new.json"), '{"en":"new"}\n');
  writeFile(path.join(officialDir, "data", "spells.json"), '{"lang":"en"}\n');
  writeFile(path.join(refCnDir, "data", "spells.json"), '{"lang":"old-cn"}\n');
  writeFile(
    path.join(refCnDir, "data", "bestiary", "index.json"),
    JSON.stringify({ MM: "bestiary-mm.json" }),
  );
  writeFile(path.join(refCnDir, "data", "bestiary", "bestiary-mm.json"), "{}");
  writeFile(path.join(mirrorDir, "data", "spells.json"), '{"lang":"mirror-cn"}\n');
  writeFile(
    path.join(mirrorDir, "data", "bestiary", "index.json"),
    JSON.stringify({ MM: "bestiary-mm.json", XMM: "bestiary-xmm.json" }),
  );
  writeFile(path.join(mirrorDir, "data", "bestiary", "bestiary-mm.json"), "{}");
  writeFile(path.join(mirrorDir, "data", "bestiary", "bestiary-xmm.json"), "{}");

  // Shared/lang/template/node/package/search metadata
  writeFile(path.join(refCnDir, "lang", "cn.json"), '{"PLU":"中文"}\n');
  writeFile(path.join(refCnDir, "shared", "SharedConsts.js"), 'export const MODULE_ID = "plutonium-cn";\n');
  writeFile(path.join(refCnDir, "template", "btn.hbs"), "<button>确定</button>\n");
  writeFile(path.join(refCnDir, "search", "index-foundry.json"), '[{"n":"fallback"}]\n');
  writeFile(path.join(refCnDir, "package.json"), '{"name":"plutonium-cn","type":"module"}\n');
  writeFile(path.join(refCnDir, "node", "generate-search-index.js"), "// unused when skipped\n");

  writeFile(
    overridesPath,
    JSON.stringify({ spanOverrides: {}, codeChanges: [], skipImports: [] }, null, 2),
  );

  return {
    root,
    refOfficialDir,
    refCnDir,
    officialDir,
    mirrorDir,
    outDir,
    cacheDir,
    overridesPath,
  };
}

test("portOfficial end-to-end synthetic port rewrites symbols, inserts helpers, augments imports, and overlays files cleanly", async (t) => {
  const fx = buildSyntheticPortFixture(t);

  const report = await portOfficial({
    officialDir: fx.officialDir,
    refOfficialDir: fx.refOfficialDir,
    refCnDir: fx.refCnDir,
    mirrorDir: fx.mirrorDir,
    outDir: fx.outDir,
    cacheDir: fx.cacheDir,
    overridesPath: fx.overridesPath,
    regenerateSearchIndex: false,
  });

  assert.equal(report.externalizedSpansMatched, 1);
  assert.equal(report.externalizedSpansTotal, 1);
  assert.ok(report.suffixedRewritesApplied >= 1);
  assert.equal(report.insertedBlocksApplied, 1);
  assert.ok(report.lineTranslationsApplied >= 1);
  assert.ok(report.codeChangesApplied >= 2);
  assert.ok(report.stringFallbackApplied >= 1);
  assert.deepEqual(report.autoAugmentedImports, ["PILL_STATE__IGNORE"]);
  assert.equal(report.searchIndexEntries, null);

  const portedBundle = fs.readFileSync(path.join(fx.outDir, "js", "Bundle.js"), "utf8");
  const ast = parse(portedBundle, PARSE_OPTS);
  assert.equal((ast.errors ?? []).length, 0);

  assert.ok(portedBundle.includes('import {Foo} from "./5et/foo.js";'));
  assert.ok(portedBundle.includes("return new Foo('ok');"));
  // Local shadowed Foo$1 and string literal "Foo$1" stay intact.
  assert.ok(portedBundle.includes("const Foo$1 = { keepLocal: true };"));
  assert.ok(portedBundle.includes('const literalMention = "Foo$1";'));
  // Inserted helper and translated call site.
  assert.ok(portedBundle.includes("function roleToCn(role)"));
  assert.ok(portedBundle.includes("name: roleToCn(name),"));
  // Line dict, code change, and AST string fallback.
  assert.ok(portedBundle.includes('const title = "最低权限";'));
  assert.ok(portedBundle.includes('let fallback = "保存更改";'));
  assert.ok(portedBundle.includes("const key = ent.ENG_name;"));
  // Comment must not be mutated.
  assert.ok(
    portedBundle.includes('// comment mentioning "Minimum Role" and "Save Changes" must stay intact'),
  );
  // Auto-augmented import.
  assert.match(
    portedBundle,
    /import\s*\{[^}]*\bPILL_STATE__IGNORE\b[^}]*\}\s*from\s*"\.\/5et\/filter\/filter-constants\.js";/,
  );

  // Overlay checks for js/5et, mirror JS filtering, and data files.
  assert.match(
    fs.readFileSync(path.join(fx.outDir, "js", "5et", "foo.js"), "utf8"),
    /mirror-/,
  );
  assert.ok(fs.existsSync(path.join(fx.outDir, "js", "5et", "cn-only.js")));
  assert.equal(fs.existsSync(path.join(fx.outDir, "js", "5et", "web-only.js")), false);
  assert.equal(
    fs.readFileSync(path.join(fx.outDir, "data", "official-new.json"), "utf8").trim(),
    '{"en":"new"}',
  );
  assert.equal(
    fs.readFileSync(path.join(fx.outDir, "data", "spells.json"), "utf8").trim(),
    '{"lang":"mirror-cn"}',
  );

  // module.json merges official compatibility and systems while preserving CN identity.
  const manifest = JSON.parse(fs.readFileSync(path.join(fx.outDir, "module.json"), "utf8"));
  assert.equal(manifest.id, "plutonium-cn");
  assert.deepEqual(manifest.compatibility, { minimum: "14", verified: "14.369" });
  assert.deepEqual(manifest.relationships.systems, [
    { id: "dnd5e", type: "system", compatibility: { minimum: "6.0.0" } },
    { id: "pf2e", type: "system", compatibility: { minimum: "7.0.0" } },
  ]);

  assert.equal(fs.existsSync(path.join(fx.outDir, "node_modules")), false);
});

test("portOfficial respects skipImports and custom codeChanges overrides", async (t) => {
  const fx = buildSyntheticPortFixture(t);
  writeFile(
    fx.overridesPath,
    JSON.stringify(
      {
        spanOverrides: {},
        codeChanges: [{ a: "return { title, fallback, key, literalMention, evt: EVNT_VALCHANGE, no: PILL_STATE__NO, ignore: PILL_STATE__IGNORE };", b: "return { title, fallback, key, literalMention, evt: EVNT_VALCHANGE, no: PILL_STATE__NO, ignore: PILL_STATE__IGNORE, overridden: true };" }],
        skipImports: ["./5et/foo.js"],
      },
      null,
      2,
    ),
  );

  const report = await portOfficial({
    officialDir: fx.officialDir,
    refOfficialDir: fx.refOfficialDir,
    refCnDir: fx.refCnDir,
    mirrorDir: fx.mirrorDir,
    outDir: fx.outDir,
    cacheDir: fx.cacheDir,
    overridesPath: fx.overridesPath,
    regenerateSearchIndex: false,
  });

  assert.equal(report.externalizedSpansTotal, 0);
  assert.equal(report.externalizedSpansMatched, 0);
  const portedBundle = fs.readFileSync(path.join(fx.outDir, "js", "Bundle.js"), "utf8");
  assert.equal(portedBundle.includes('import {Foo} from "./5et/foo.js";'), false);
  assert.ok(portedBundle.includes("overridden: true"));
});

test("regenerateSearchIndexIsolated writes search/index-foundry.json without touching outDir/node_modules", async (t) => {
  const root = makeTempDir("pf14-search-idx-test-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const moduleDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");
  const toolsNm = path.join(cacheDir, "search-index-tools", "node_modules");

  // Fake cached dependencies so no network install is attempted.
  writeFile(
    path.join(toolsNm, "5etools-utils", "package.json"),
    JSON.stringify({ name: "5etools-utils", version: "0.0.0", main: "index.js" }),
  );
  writeFile(
    path.join(toolsNm, "5etools-utils", "index.js"),
    "export const tag = 'fake-utils';\n",
  );
  writeFile(
    path.join(toolsNm, "commander", "package.json"),
    JSON.stringify({ name: "commander", version: "0.0.0", main: "index.js" }),
  );
  writeFile(
    path.join(toolsNm, "commander", "index.js"),
    "export const program = 'fake-commander';\n",
  );

  writeFile(path.join(moduleDir, "package.json"), JSON.stringify({ name: "test-mod", type: "module" }));
  writeFile(path.join(moduleDir, "data", "spells.json"), JSON.stringify([{ name: "火球术" }, { name: "魔导箭" }]));
  writeFile(
    path.join(moduleDir, "node", "generate-search-index.js"),
    [
      'import fs from "node:fs";',
      'import path from "node:path";',
      'import { tag } from "5etools-utils";',
      'import { program } from "commander";',
      'const spells = JSON.parse(fs.readFileSync(path.join("data", "spells.json"), "utf8"));',
      'fs.mkdirSync("search", { recursive: true });',
      'const payload = spells.map(s => ({ n: s.name, tag, program }));',
      'fs.writeFileSync(path.join("search", "index-foundry.json"), JSON.stringify(payload));',
      "",
    ].join("\n"),
  );

  const res = await regenerateSearchIndexIsolated({ moduleDir, cacheDir });
  assert.deepEqual(res, { ok: true, entryCount: 2 });

  const idxPath = path.join(moduleDir, "search", "index-foundry.json");
  assert.ok(fs.existsSync(idxPath));
  const parsed = JSON.parse(fs.readFileSync(idxPath, "utf8"));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].n, "火球术");
  assert.equal(parsed[0].tag, "fake-utils");

  // Clean isolation guarantees.
  assert.equal(fs.existsSync(path.join(moduleDir, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(cacheDir, "search-index-run")), false);
  // Target cached node_modules must remain intact after junction/symlink cleanup.
  assert.ok(fs.existsSync(path.join(toolsNm, "5etools-utils", "index.js")));
});

test("regenerateSearchIndexIsolated cleans up staging directory when generator fails", async (t) => {
  const root = makeTempDir("pf14-search-idx-fail-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const moduleDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");
  const toolsNm = path.join(cacheDir, "search-index-tools", "node_modules");

  writeFile(path.join(toolsNm, "5etools-utils", "package.json"), "{}");
  writeFile(path.join(toolsNm, "commander", "package.json"), "{}");
  writeFile(path.join(moduleDir, "package.json"), JSON.stringify({ name: "test-mod", type: "module" }));
  writeFile(path.join(moduleDir, "data", "spells.json"), "[]");
  writeFile(
    path.join(moduleDir, "node", "generate-search-index.js"),
    'process.stderr.write("boom"); process.exit(1);\n',
  );

  await assert.rejects(
    () => regenerateSearchIndexIsolated({ moduleDir, cacheDir }),
    /generate-search-index\.js/,
  );

  assert.equal(fs.existsSync(path.join(moduleDir, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(cacheDir, "search-index-run")), false);
  assert.ok(fs.existsSync(path.join(toolsNm, "5etools-utils", "package.json")));
});

test("portOfficial handles local name collision, false-anchor replacement block, 3-line span with changed suffix, and stringFallback guards", async (t) => {
  const root = makeTempDir("pf14-port-round1-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const refOfficialDir = path.join(root, "ref-official");
  const refCnDir = path.join(root, "ref-cn");
  const officialDir = path.join(root, "new-official");
  const mirrorDir = path.join(root, "mirror");
  const outDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");

  // Pad lines between unrelated `cnName` and target skill function (>20 lines apart).
  const filler = Array.from({ length: 28 }, (_, idx) => `const fillerPad_${idx} = ${idx};`);

  const refOfficialBundle = [
    "// === round1 header unique anchor ===",
    "const round1HeaderMarkerLine = 'round1-header-marker-line-unique';",
    "class Mini$1 {",
    "  constructor() { this.v = 1; }",
    "}",
    "const afterMiniUniqueAnchorLine = 'after-mini-unique-anchor-line-001';",
    "class ThreeLine$1 {",
    "  value() { return 3; }",
    "}",
    "const afterThreeLineUniqueAnchor = 'after-three-line-unique-anchor-001';",
    "export function useMini() { return [new Mini$1(), new ThreeLine$1()]; }",
    "const beforeSkillUniqueAnchorLine = 'before-skill-unique-anchor-line-001';",
    "function renderSkillOption(name) {",
    "  const atb = Parser.skillToAbilityAbv(name);",
    "  return { name, atb, label: name.toTitleCase() };",
    "}",
    "const afterSkillUniqueAnchorLine = 'after-skill-unique-anchor-line-001';",
    "export function uiCheck(val, map, set, actor) {",
    '  const label = "Save Changes";',
    '  const shortTxt = "ok";',
    '  return { label, shortTxt, val, map, set, actor };',
    "}",
    "const round1FooterMarkerLine = 'round1-footer-marker-line-unique';",
    "",
  ].join("\n");

  const refCnBundle = [
    "// === round1 header unique anchor ===",
    "const round1HeaderMarkerLine = 'round1-header-marker-line-unique';",
    'import {Mini} from "./5et/mini.js"; // externalized',
    "const afterMiniUniqueAnchorLine = 'after-mini-unique-anchor-line-001';",
    'import {ThreeLine} from "./5et/three-line.js";',
    "const afterThreeLineUniqueAnchor = 'after-three-line-unique-anchor-001';",
    "export function useMini() { return [new Mini(), new ThreeLine()]; }",
    "const beforeSkillUniqueAnchorLine = 'before-skill-unique-anchor-line-001';",
    "function renderSkillOption(name) {",
    "  const cnName = Parser.enSkillToCn(name);",
    "  const atb = Parser.skillToAbilityAbv(cnName);",
    "  return { name, atb, label: cnName };",
    "}",
    "const afterSkillUniqueAnchorLine = 'after-skill-unique-anchor-line-001';",
    "export function uiCheck(val, map, set, actor) {",
    '  const label = "保存更改";',
    '  const shortTxt = "好的";',
    '  return { label, shortTxt, val, map, set, actor };',
    "}",
    "const round1FooterMarkerLine = 'round1-footer-marker-line-unique';",
    "",
  ].join("\n");

  // newOfficial introduces:
  // 1) Minimal 3-line span with changed esbuild suffix Mini$1 -> Mini$2.
  // 2) Identical minimal 3-line span ThreeLine$1 (tests findSequenceEnd walking back to startIdx).
  // 3) An unrelated `const cnName = "other";` far outside the ±20 local window.
  // 4) A closer false-anchor block (scoped so module stays valid ESM) matching
  //    `function renderSkillOption(name) {` but NOT matching `replaceLines`.
  // 5) Non-UI contexts for "Save Changes" (===, Map.get, Set.has, includes,
  //    SwitchCase, game.settings.get, Hooks.on, actor.getFlag) plus UI usage + "ok".
  const newOfficialBundle = [
    "// === round1 header unique anchor ===",
    "const round1HeaderMarkerLine = 'round1-header-marker-line-unique';",
    "class Mini$2 {",
    "  constructor() { this.v = 2; }",
    "}",
    "const afterMiniUniqueAnchorLine = 'after-mini-unique-anchor-line-001';",
    "class ThreeLine$1 {",
    "  value() { return 3; }",
    "}",
    "const afterThreeLineUniqueAnchor = 'after-three-line-unique-anchor-001';",
    "export function useMini() { return [new Mini$2(), new ThreeLine$1()]; }",
    "export function unrelatedCnNameHost() {",
    '  const cnName = "unrelated";',
    "  return cnName;",
    "}",
    ...filler,
    "const beforeSkillUniqueAnchorLine = 'before-skill-unique-anchor-line-001';",
    "if (false) {",
    "  function renderSkillOption(name) {",
    "    const completelyDifferent = true;",
    "    return completelyDifferent;",
    "  }",
    "}",
    "function renderSkillOption(name) {",
    "  const atb = Parser.skillToAbilityAbv(name);",
    "  return { name, atb, label: name.toTitleCase() };",
    "}",
    "const afterSkillUniqueAnchorLine = 'after-skill-unique-anchor-line-001';",
    "export function uiCheck(val, map, set, actor) {",
    '  let uiLabel = "Save Changes";',
    '  let shortTxt = "ok";',
    '  const isSame = val === "Save Changes";',
    '  const fromMap = map.get("Save Changes");',
    '  const inSet = set.has("Save Changes");',
    '  const hasSub = val.includes("Save Changes");',
    '  const setting = game.settings.get("mod", "Save Changes");',
    '  const flag = actor.getFlag("mod", "Save Changes");',
    '  Hooks.on("Save Changes", () => {});',
    "  switch (val) {",
    '    case "Save Changes": return uiLabel;',
    "    default: return { uiLabel, shortTxt, isSame, fromMap, inSet, hasSub, setting, flag };",
    "  }",
    "}",
    "const round1FooterMarkerLine = 'round1-footer-marker-line-unique';",
    "",
  ].join("\n");

  writeFile(path.join(refOfficialDir, "js", "Bundle.js"), refOfficialBundle);
  writeFile(path.join(refCnDir, "js", "Bundle.js"), refCnBundle);
  writeFile(path.join(officialDir, "js", "Bundle.js"), newOfficialBundle);
  writeFile(path.join(refCnDir, "js", "5et", "mini.js"), "export class Mini {}\n");
  writeFile(path.join(refCnDir, "js", "5et", "three-line.js"), "export class ThreeLine {}\n");
  writeFile(path.join(refCnDir, "module.json"), JSON.stringify({ id: "plutonium-cn", version: "2.20.6" }));
  writeFile(path.join(officialDir, "module.json"), JSON.stringify({ id: "plutonium", version: "2.20.7" }));

  const report = await portOfficial({
    officialDir,
    refOfficialDir,
    refCnDir,
    mirrorDir,
    outDir,
    cacheDir,
    regenerateSearchIndex: false,
  });

  assert.equal(report.externalizedSpansTotal, 2);
  assert.equal(report.externalizedSpansMatched, 2);
  assert.ok(report.suffixedRewritesApplied >= 2);
  assert.equal(report.insertedBlocksApplied, 1);

  const out = fs.readFileSync(path.join(outDir, "js", "Bundle.js"), "utf8");
  const ast = parse(out, PARSE_OPTS);
  assert.equal((ast.errors ?? []).length, 0);

  // 3-line spans externalized & changed suffix Mini$2 rewritten to Mini.
  assert.ok(out.includes('import {Mini} from "./5et/mini.js"; // externalized'));
  assert.ok(out.includes('import {ThreeLine} from "./5et/three-line.js";'));
  assert.ok(out.includes("export function useMini() { return [new Mini(), new ThreeLine()]; }"));
  assert.equal(out.includes("Mini$2"), false);
  assert.equal(out.includes("ThreeLine$1"), false);

  // Unrelated cnName kept intact, and CN-only adding-replacement applied at the true site (skipping false anchor).
  assert.ok(out.includes('const cnName = "unrelated";'));
  assert.ok(out.includes("const completelyDifferent = true;"));
  assert.ok(out.includes("const cnName = Parser.enSkillToCn(name);"));
  assert.ok(out.includes("const atb = Parser.skillToAbilityAbv(cnName);"));

  // stringFallback translates UI literal only; leaves comparisons, lookups, Hooks, settings, flags, switch case, and short "ok" intact.
  assert.ok(out.includes('let uiLabel = "保存更改";'));
  assert.ok(out.includes('let shortTxt = "ok";'));
  assert.ok(out.includes('const isSame = val === "Save Changes";'));
  assert.ok(out.includes('const fromMap = map.get("Save Changes");'));
  assert.ok(out.includes('const inSet = set.has("Save Changes");'));
  assert.ok(out.includes('const hasSub = val.includes("Save Changes");'));
  assert.ok(out.includes('const setting = game.settings.get("mod", "Save Changes");'));
  assert.ok(out.includes('const flag = actor.getFlag("mod", "Save Changes");'));
  assert.ok(out.includes('Hooks.on("Save Changes", () => {});'));
  assert.ok(out.includes('case "Save Changes": return uiLabel;'));
});

test("portOfficial preserves new adjacent lines around a changed-suffix span without blind LIS swallowing", async (t) => {
  const root = makeTempDir("pf14-port-round2-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const refOfficialDir = path.join(root, "ref-official");
  const refCnDir = path.join(root, "ref-cn");
  const officialDir = path.join(root, "new-official");
  const outDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");

  const refOfficialBundle = [
    "// === round2 header anchor unique line ===",
    "const round2HeaderUniqueLine = 'round2-header-unique-line';",
    "class Mini$1 {",
    "  constructor() { this.v = 1; }",
    "}",
    "const round2AfterUniqueLine = 'round2-after-unique-line';",
    "export function callMini() { return new Mini$1(); }",
    "",
  ].join("\n");

  const refCnBundle = [
    "// === round2 header anchor unique line ===",
    "const round2HeaderUniqueLine = 'round2-header-unique-line';",
    'import {Mini} from "./5et/mini.js";',
    "const round2AfterUniqueLine = 'round2-after-unique-line';",
    "export function callMini() { return new Mini(); }",
    "",
  ].join("\n");

  // New official inserts unrelated statements immediately before and after class Mini$2
  // (including a multi-line function ending with `}` right after Mini$2).
  const newOfficialBundle = [
    "// === round2 header anchor unique line ===",
    "const round2HeaderUniqueLine = 'round2-header-unique-line';",
    "export const addedBeforeMini = 'preserve-me-before';",
    "class Mini$2 {",
    "  constructor() { this.v = 2; }",
    "}",
    "export function addedAfterMini() {",
    "  return 'preserve-me-after';",
    "}",
    "const round2AfterUniqueLine = 'round2-after-unique-line';",
    "export function callMini() { return new Mini$2(); }",
    "",
  ].join("\n");

  writeFile(path.join(refOfficialDir, "js", "Bundle.js"), refOfficialBundle);
  writeFile(path.join(refCnDir, "js", "Bundle.js"), refCnBundle);
  writeFile(path.join(officialDir, "js", "Bundle.js"), newOfficialBundle);
  writeFile(path.join(refCnDir, "js", "5et", "mini.js"), "export class Mini {}\n");
  writeFile(path.join(refCnDir, "module.json"), JSON.stringify({ id: "plutonium-cn", version: "2.20.6" }));
  writeFile(path.join(officialDir, "module.json"), JSON.stringify({ id: "plutonium", version: "2.20.7" }));

  const report = await portOfficial({
    officialDir,
    refOfficialDir,
    refCnDir,
    outDir,
    cacheDir,
    regenerateSearchIndex: false,
  });

  assert.equal(report.externalizedSpansTotal, 1);
  assert.equal(report.externalizedSpansMatched, 1);

  const out = fs.readFileSync(path.join(outDir, "js", "Bundle.js"), "utf8");
  const ast = parse(out, PARSE_OPTS);
  assert.equal((ast.errors ?? []).length, 0);
  assert.ok(out.includes('import {Mini} from "./5et/mini.js";'));
  assert.ok(out.includes("export function callMini() { return new Mini(); }"));
  assert.equal(out.includes("Mini$2"), false);
  assert.ok(out.includes("export const addedBeforeMini = 'preserve-me-before';"));
  assert.ok(out.includes("export function addedAfterMini() {"));
  assert.ok(out.includes("return 'preserve-me-after';"));
});

test("portOfficial rewrites unbound references to erased destructuring aliases and applies unequal-gap CJK blocks", async (t) => {
  const root = makeTempDir("pf14-port-alias-cjk-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const refOfficialDir = path.join(root, "ref-official");
  const refCnDir = path.join(root, "ref-cn");
  const officialDir = path.join(root, "new-official");
  const outDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");

  const refOfficialBundle = [
    "// === alias header anchor unique line ===",
    "const aliasHeaderUniqueLine = 'alias-header-unique-line';",
    "const {HandlebarsApplicationMixin: HandlebarsApplicationMixin$n, ApplicationV2: ApplicationV2$n} = foundry.applications.api;",
    "const aliasBetweenDeclAndClassAnchor = 'alias-between-decl-and-class-anchor';",
    "class AppTaskRunner extends HandlebarsApplicationMixin$n(ApplicationV2$n) {}",
    "const aliasMidAnchorUniqueLine = 'alias-mid-anchor-unique-line';",
    "const welcomeHtml = `<div>",
    "<p>Thank you for using Plutonium!</p>",
    "</div>`;",
    "const aliasTailAnchorUniqueLine = 'alias-tail-anchor-unique-line';",
    "",
  ].join("\n");

  const refCnBundle = [
    "// === alias header anchor unique line ===",
    "const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;",
    "const aliasHeaderUniqueLine = 'alias-header-unique-line';",
    "",
    "const aliasBetweenDeclAndClassAnchor = 'alias-between-decl-and-class-anchor';",
    "// comment shifting gap length so AppTaskRunner is outside equal-gap codeChanges",
    "class AppTaskRunner extends HandlebarsApplicationMixin(ApplicationV2) {}",
    "const aliasMidAnchorUniqueLine = 'alias-mid-anchor-unique-line';",
    "const welcomeHtml = `<div>",
    "<p>感谢使用 Plutonium CN!</p>",
    "<p>本地化补充说明。</p>",
    "</div>`;",
    "const aliasTailAnchorUniqueLine = 'alias-tail-anchor-unique-line';",
    "",
  ].join("\n");

  // New official shifts AppTaskRunner inside an unequal gap AND adds an untouched $9 scope.
  const newOfficialBundle = [
    "// === alias header anchor unique line ===",
    "const aliasHeaderUniqueLine = 'alias-header-unique-line';",
    "const {HandlebarsApplicationMixin: HandlebarsApplicationMixin$n, ApplicationV2: ApplicationV2$n} = foundry.applications.api;",
    "const aliasBetweenDeclAndClassAnchor = 'alias-between-decl-and-class-anchor';",
    "// new comment in official vNext",
    "class AppTaskRunner extends HandlebarsApplicationMixin$n(ApplicationV2$n) {}",
    "const aliasMidAnchorUniqueLine = 'alias-mid-anchor-unique-line';",
    "const welcomeHtml = `<div>",
    "<p>Thank you for using Plutonium!</p>",
    "</div>`;",
    "function keptLocalScope() {",
    "  const {HandlebarsApplicationMixin: HandlebarsApplicationMixin$9, ApplicationV2: ApplicationV2$9} = foundry.applications.api;",
    "  return class LocalApp extends HandlebarsApplicationMixin$9(ApplicationV2$9) {};",
    "}",
    "const aliasTailAnchorUniqueLine = 'alias-tail-anchor-unique-line';",
    "",
  ].join("\n");

  writeFile(path.join(refOfficialDir, "js", "Bundle.js"), refOfficialBundle);
  writeFile(path.join(refCnDir, "js", "Bundle.js"), refCnBundle);
  writeFile(path.join(officialDir, "js", "Bundle.js"), newOfficialBundle);
  writeFile(path.join(refCnDir, "module.json"), JSON.stringify({ id: "plutonium-cn", version: "2.20.6" }));
  writeFile(path.join(officialDir, "module.json"), JSON.stringify({ id: "plutonium", version: "2.20.7" }));

  const report = await portOfficial({
    officialDir,
    refOfficialDir,
    refCnDir,
    outDir,
    cacheDir,
    regenerateSearchIndex: false,
  });

  assert.equal(report.cjkBlocksApplied, 1);
  assert.ok(report.suffixedRewritesApplied >= 2);

  const out = fs.readFileSync(path.join(outDir, "js", "Bundle.js"), "utf8");
  const ast = parse(out, PARSE_OPTS);
  assert.equal((ast.errors ?? []).length, 0);

  assert.ok(out.includes("class AppTaskRunner extends HandlebarsApplicationMixin(ApplicationV2) {}"));
  assert.equal(out.includes("ApplicationV2$n"), false);
  assert.equal(out.includes("HandlebarsApplicationMixin$n"), false);
  // Untouched local $9 declaration and usage must stay intact.
  assert.ok(out.includes("class LocalApp extends HandlebarsApplicationMixin$9(ApplicationV2$9) {}"));
  // Unequal-gap CJK replacement block applied verbatim.
  assert.ok(out.includes("<p>感谢使用 Plutonium CN!</p>"));
  assert.ok(out.includes("<p>本地化补充说明。</p>"));
});

test("portOfficial ignores codeChanges override missing b/to and still honors explicit empty b", async (t) => {
  const fx = buildSyntheticPortFixture(t);
  writeFile(
    fx.overridesPath,
    JSON.stringify(
      {
        spanOverrides: {},
        codeChanges: [
          { a: 'const title = "Minimum Role";' },
          { a: 'const key = ent.name;', b: "" },
        ],
        skipImports: [],
      },
      null,
      2,
    ),
  );

  await portOfficial({
    officialDir: fx.officialDir,
    refOfficialDir: fx.refOfficialDir,
    refCnDir: fx.refCnDir,
    mirrorDir: fx.mirrorDir,
    outDir: fx.outDir,
    cacheDir: fx.cacheDir,
    overridesPath: fx.overridesPath,
    regenerateSearchIndex: false,
  });

  const portedBundle = fs.readFileSync(path.join(fx.outDir, "js", "Bundle.js"), "utf8");
  // Missing b/to must NOT erase the line (so normal line translation still runs).
  assert.ok(portedBundle.includes('const title = "最低权限";'));
  // Explicit b: "" must still erase the target line.
  assert.equal(portedBundle.includes("const key = ent.name;"), false);
  assert.equal(portedBundle.includes("const key = ent.ENG_name;"), false);
});

test("regenerateSearchIndexIsolated counts object x entries and normalizes /img/ media prefixes", async (t) => {
  const root = makeTempDir("pf14-search-idx-obj-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const moduleDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");
  const toolsNm = path.join(cacheDir, "search-index-tools", "node_modules");

  writeFile(path.join(toolsNm, "5etools-utils", "package.json"), "{}");
  writeFile(path.join(toolsNm, "commander", "package.json"), "{}");
  writeFile(path.join(moduleDir, "package.json"), JSON.stringify({ name: "test-mod", type: "module" }));
  writeFile(path.join(moduleDir, "data", "bestiary.json"), "[]");
  writeFile(
    path.join(moduleDir, "node", "generate-search-index.js"),
    [
      'import fs from "node:fs";',
      'import path from "node:path";',
      'fs.mkdirSync("search", { recursive: true });',
      'const payload = {',
      '  x: [',
      '    { n: "Goblin", m: "/img/bestiary/tokens/MM/Goblin.webp" },',
      '    { n: "Fireball", m: "img/spells/fireball.webp" },',
      '  ],',
      '  m: { s: { MM: 0 }, t: { creature: 0 } },',
      '};',
      'fs.writeFileSync(path.join("search", "index-foundry.json"), JSON.stringify(payload));',
      "",
    ].join("\n"),
  );

  const res = await regenerateSearchIndexIsolated({ moduleDir, cacheDir });
  assert.deepEqual(res, { ok: true, entryCount: 2 });

  const parsed = JSON.parse(
    fs.readFileSync(path.join(moduleDir, "search", "index-foundry.json"), "utf8"),
  );
  assert.equal(parsed.x[0].m, "bestiary/tokens/MM/Goblin.webp");
  assert.equal(parsed.x[1].m, "spells/fireball.webp");
});

test("portOfficial keeps newer/equal refCn over older mirror and merges official data index.json entries", async (t) => {
  const root = makeTempDir("pf14-port-mirror-prec-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const refOfficialDir = path.join(root, "ref-official");
  const refCnDir = path.join(root, "ref-cn");
  const officialDir = path.join(root, "new-official");
  const mirrorDir = path.join(root, "mirror");
  const outDir = path.join(root, "out", "plutonium-cn");
  const cacheDir = path.join(root, "cache");

  const minimalBundle = "export const ok = true;\n";
  writeFile(path.join(refOfficialDir, "js", "Bundle.js"), minimalBundle);
  writeFile(path.join(refCnDir, "js", "Bundle.js"), minimalBundle);
  writeFile(path.join(officialDir, "js", "Bundle.js"), minimalBundle);
  writeFile(path.join(refCnDir, "module.json"), JSON.stringify({ id: "plutonium-cn", version: "2.20.6" }));
  writeFile(path.join(officialDir, "module.json"), JSON.stringify({ id: "plutonium", version: "2.20.7" }));

  // refCn has 2 bestiary sources; mirror has only 1 (older).
  writeFile(path.join(officialDir, "js", "5et", "shared.js"), "export const v = 'official';\n");
  writeFile(path.join(refCnDir, "js", "5et", "shared.js"), "export const v = 'refCn-newer';\n");
  writeFile(path.join(mirrorDir, "js", "shared.js"), "export const v = 'mirror-older';\n");
  writeFile(
    path.join(refCnDir, "js", "5et", "render.js"),
    "export const tok = (ent) => Parser.nameToTokenName(ent.ENG_name, {isUrlEncode: false});\n",
  );

  writeFile(
    path.join(officialDir, "data", "bestiary", "index.json"),
    JSON.stringify({ MM: "bestiary-mm.json", NEW207: "bestiary-new207.json" }),
  );
  writeFile(path.join(officialDir, "data", "bestiary", "bestiary-mm.json"), '{"src":"official"}');
  writeFile(path.join(officialDir, "data", "bestiary", "bestiary-new207.json"), '{"src":"new207"}');

  writeFile(
    path.join(refCnDir, "data", "bestiary", "index.json"),
    JSON.stringify({ MM: "bestiary-mm.json", XMM: "bestiary-xmm.json" }),
  );
  writeFile(path.join(refCnDir, "data", "bestiary", "bestiary-mm.json"), '{"src":"refCn"}');
  writeFile(path.join(refCnDir, "data", "bestiary", "bestiary-xmm.json"), '{"src":"refCn-xmm"}');

  writeFile(
    path.join(mirrorDir, "data", "bestiary", "index.json"),
    JSON.stringify({ MM: "bestiary-mm.json" }),
  );
  writeFile(path.join(mirrorDir, "data", "bestiary", "bestiary-mm.json"), '{"src":"mirror"}');

  await portOfficial({
    officialDir,
    refOfficialDir,
    refCnDir,
    mirrorDir,
    outDir,
    cacheDir,
    regenerateSearchIndex: false,
  });

  // Newer/equal refCn must win over older mirror for both js/5et and data.
  assert.match(fs.readFileSync(path.join(outDir, "js", "5et", "shared.js"), "utf8"), /refCn-newer/);
  assert.equal(
    fs.readFileSync(path.join(outDir, "data", "bestiary", "bestiary-mm.json"), "utf8"),
    '{"src":"refCn"}',
  );
  // Merged data/bestiary/index.json must retain official-only NEW207 plus refCn's XMM.
  const mergedIndex = JSON.parse(
    fs.readFileSync(path.join(outDir, "data", "bestiary", "index.json"), "utf8"),
  );
  assert.deepEqual(mergedIndex, {
    MM: "bestiary-mm.json",
    NEW207: "bestiary-new207.json",
    XMM: "bestiary-xmm.json",
  });
  assert.ok(fs.existsSync(path.join(outDir, "data", "bestiary", "bestiary-new207.json")));
  assert.ok(
    fs.readFileSync(path.join(outDir, "js", "5et", "render.js"), "utf8").includes(
      "Parser.nameToTokenName(ent.ENG_name || ent.name,",
    ),
  );
});

test("portOfficial preserves OptionalCallExpression untranslatable args and ignores null codeChanges b value", async (t) => {
  const fx = buildSyntheticPortFixture(t);
  const nextOfficialBundle = fs
    .readFileSync(path.join(fx.officialDir, "js", "Bundle.js"), "utf8")
    .replace(
      "return { title, fallback, key, literalMention, evt: EVNT_VALCHANGE, no: PILL_STATE__NO, ignore: PILL_STATE__IGNORE };",
      [
        'const optFlag = ent?.getFlag("mod", "Save Changes");',
        'const optMap = ent?.map?.get("Save Changes");',
        'const optCls = ent?.el?.classList?.add("Save Changes");',
        "return { title, fallback, key, literalMention, optFlag, optMap, optCls, evt: EVNT_VALCHANGE, no: PILL_STATE__NO, ignore: PILL_STATE__IGNORE };",
      ].join("\n  "),
    );
  writeFile(path.join(fx.officialDir, "js", "Bundle.js"), nextOfficialBundle);
  writeFile(
    fx.overridesPath,
    JSON.stringify(
      {
        spanOverrides: {},
        codeChanges: [
          { a: 'const title = "Minimum Role";', b: null },
        ],
        skipImports: [],
      },
      null,
      2,
    ),
  );

  await portOfficial({
    officialDir: fx.officialDir,
    refOfficialDir: fx.refOfficialDir,
    refCnDir: fx.refCnDir,
    mirrorDir: fx.mirrorDir,
    outDir: fx.outDir,
    cacheDir: fx.cacheDir,
    overridesPath: fx.overridesPath,
    regenerateSearchIndex: false,
  });

  const out = fs.readFileSync(path.join(fx.outDir, "js", "Bundle.js"), "utf8");
  // null replacement must NOT erase the line (so normal translation still applies).
  assert.ok(out.includes('const title = "最低权限";'));
  // Optional chaining calls to untranslatable methods must preserve string keys.
  assert.ok(out.includes('const optFlag = ent?.getFlag("mod", "Save Changes");'));
  assert.ok(out.includes('const optMap = ent?.map?.get("Save Changes");'));
  assert.ok(out.includes('const optCls = ent?.el?.classList?.add("Save Changes");'));
  // Normal UI string literal fallback still runs.
  assert.ok(out.includes('let fallback = "保存更改";'));
});
