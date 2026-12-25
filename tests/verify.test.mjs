import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createZip } from "../scripts/lib/archive.mjs";
import { verifyBuild } from "../scripts/verify.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERIFY_SCRIPT = path.join(REPO_ROOT, "scripts", "verify.mjs");

const EXPECTED_REPO = "Penguin134/plutonium-foundry14";
const EXPECTED_VERSION = "2.20.7.cn.1.1";
const EXPECTED_TRACK = "community";
const EXPECTED_TAG = `v${EXPECTED_VERSION}`;

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function buildValidFixture(t) {
  const tmp = makeTempDir("pf14-verify-test-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const moduleDir = path.join(tmp, "dist", "plutonium-cn");
  const overlayDir = path.join(tmp, "overlay");
  const officialBundlePath = path.join(tmp, "official", "js", "Bundle.js");
  const zipPath = path.join(tmp, "dist", "plutonium-cn.zip");

  const rollboxCss = ".rollbox-min { padding-right: 0 !important; }\n";
  writeFile(path.join(overlayDir, "css", "patch-rollbox-min.css"), rollboxCss);
  writeFile(path.join(moduleDir, "css", "patch-rollbox-min.css"), rollboxCss);
  writeFile(path.join(moduleDir, "css", "main.css"), "/* main */\n");

  const manifest = {
    id: "plutonium-cn",
    title: "Plutonium CN",
    version: EXPECTED_VERSION,
    manifest: `https://github.com/${EXPECTED_REPO}/releases/latest/download/module.json`,
    download: `https://github.com/${EXPECTED_REPO}/releases/download/${EXPECTED_TAG}/plutonium-cn.zip`,
    esmodules: ["./js/Bundle.js"],
    styles: ["./css/main.css", "./css/patch-rollbox-min.css"],
    languages: [{ lang: "zh-CN", name: "Chinese", path: "./lang/cn.json" }],
    packs: [{ name: "actors", label: "Actors", path: "./packs/actors", type: "Actor" }],
  };
  writeFile(path.join(moduleDir, "module.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFile(path.join(moduleDir, "lang", "cn.json"), JSON.stringify({ PLUTONIUM: "Plutonium" }));
  fs.mkdirSync(path.join(moduleDir, "packs", "actors"), { recursive: true });
  writeFile(path.join(moduleDir, "packs", "actors", "0001.ldb"), "stub");

  // Named-export module (with default + named + global fallback trap).
  writeFile(
    path.join(moduleDir, "js", "5et", "filter", "filter-constants.js"),
    [
      "export const EVNT_VALCHANGE = 'valchange';",
      "export const PILL_STATE__IGNORE = 0;",
      "export default function defaultFilter() { return true; }",
      "globalThis.GlobalOnlyTrap = 42;",
      "",
    ].join("\n"),
  );

  // Re-export module for export * handling.
  writeFile(
    path.join(moduleDir, "js", "5et", "reexport-target.js"),
    "export const REEXPORTED_VAL = 'ok';\n",
  );
  writeFile(
    path.join(moduleDir, "js", "5et", "reexport.js"),
    'export * from "./reexport-target.js";\n',
  );

  // Side-effect provider declaring globals, top-level class/var/function, and transitive side-effect import.
  writeFile(
    path.join(moduleDir, "js", "5et", "sub-provider.js"),
    [
      "globalThis.TransitiveGlobal = () => 'ok';",
      "export function subHelper() { return 1; }",
      "",
    ].join("\n"),
  );
  writeFile(
    path.join(moduleDir, "js", "5et", "provider.js"),
    [
      'import "./sub-provider.js";',
      'import { EVNT_VALCHANGE } from "./filter/filter-constants.js";',
      "globalThis.ProvidedGlobal = { event: EVNT_VALCHANGE };",
      "window.WindowGlobal = true;",
      'Object.defineProperty(globalThis, "DefinedGlobal", { value: 1 });',
      "class SideEffectClass {}",
      "function sideEffectFn() { return 1; }",
      "var sideEffectVar = 2;",
      "",
    ].join("\n"),
  );

  writeFile(
    path.join(moduleDir, "js", "5et", "render.js"),
    [
      "export function getSectionTitle_(name) { return name; }",
      'export const hullTitle = getSectionTitle_("船体");',
      "",
    ].join("\n"),
  );

  const bundleSource = [
    'import "./5et/provider.js";',
    'import defaultFilter, { EVNT_VALCHANGE, PILL_STATE__IGNORE } from "./5et/filter/filter-constants.js";',
    'import { REEXPORTED_VAL } from "./5et/reexport.js";',
    "export function run() {",
    "  return {",
    "    filter: defaultFilter(),",
    "    evt: EVNT_VALCHANGE,",
    "    pill: PILL_STATE__IGNORE,",
    "    reexp: REEXPORTED_VAL,",
    "    provided: ProvidedGlobal,",
    "    win: WindowGlobal,",
    "    defined: DefinedGlobal,",
    "    trans: TransitiveGlobal(),",
    "    cls: new SideEffectClass(),",
    "    fn: sideEffectFn(),",
    "    v: sideEffectVar,",
    "    gm: game.user.isGM,",
    "  };",
    "}",
    "",
  ].join("\n");
  writeFile(path.join(moduleDir, "js", "Bundle.js"), bundleSource);

  // Official bundle shares Foundry global `game` (so it cancels out in unresolved diff).
  writeFile(
    officialBundlePath,
    [
      "export function run() {",
      "  return { gm: game.user.isGM };",
      "}",
      "",
    ].join("\n"),
  );

  writeFile(
    path.join(moduleDir, "search", "index-foundry.json"),
    JSON.stringify([{ n: "Fireball", s: "PHB" }]),
  );

  return { tmp, moduleDir, overlayDir, officialBundlePath, zipPath, manifest, bundleSource };
}

async function packZip(fixture) {
  await createZip(fixture.moduleDir, "plutonium-cn", fixture.zipPath);
  return fixture.zipPath;
}

function baseOpts(fixture) {
  return {
    moduleDir: fixture.moduleDir,
    overlayDir: fixture.overlayDir,
    officialBundlePath: fixture.officialBundlePath,
    zipPath: fixture.zipPath,
    expectedRepo: EXPECTED_REPO,
    expectedVersion: EXPECTED_VERSION,
    expectedTrack: EXPECTED_TRACK,
  };
}

function getCheck(result, name) {
  return result.checks.find((c) => c.name === name);
}

test("passes valid patched build including side-effect globals and zip", async (t) => {
  const fixture = buildValidFixture(t);
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, true, `Expected ok=true, got errors: ${res.errors.join("; ")}`);
  assert.equal(res.errors.length, 0);
  assert.equal(res.checks.length, 8);
  for (const check of res.checks) {
    assert.equal(check.ok, true, `Check "${check.name}" failed: ${check.detail}`);
  }
});

test("fails when PILL_STATE__IGNORE is referenced without import", async (t) => {
  const fixture = buildValidFixture(t);
  const brokenBundle = fixture.bundleSource.replace(
    'import defaultFilter, { EVNT_VALCHANGE, PILL_STATE__IGNORE } from "./5et/filter/filter-constants.js";',
    'import defaultFilter, { EVNT_VALCHANGE } from "./5et/filter/filter-constants.js";',
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), brokenBundle);
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "unresolved-diff").ok, false);
  assert.ok(
    res.errors.some((e) => e.includes("PILL_STATE__IGNORE")),
    `Expected error mentioning PILL_STATE__IGNORE, got: ${res.errors.join(" | ")}`,
  );
});

test("fails when a local helper like roleToCn is referenced without declaration", async (t) => {
  const fixture = buildValidFixture(t);
  const brokenBundle = fixture.bundleSource.replace(
    "gm: game.user.isGM,",
    'gm: roleToCn("gm"),',
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), brokenBundle);
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "unresolved-diff").ok, false);
  assert.ok(
    res.errors.some((e) => e.includes("roleToCn")),
    `Expected error mentioning roleToCn, got: ${res.errors.join(" | ")}`,
  );
});

test("fails when bare getSectionTitle_(船体) remains in render.js", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "js", "5et", "render.js"),
    [
      "export function getSectionTitle_(name) { return name; }",
      "export const hullTitle = getSectionTitle_(船体);",
      "",
    ].join("\n"),
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "render-hull-quote").ok, false);
});

test("fails when css/patch-rollbox-min.css drifts from overlay", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "css", "patch-rollbox-min.css"),
    ".rollbox-min { padding-right: 31px; }\n",
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "overlay-css").ok, false);
});

test("fails when module.json manifest points to wrong repo", async (t) => {
  const fixture = buildValidFixture(t);
  const badManifest = {
    ...fixture.manifest,
    manifest: "https://github.com/other-org/wrong-repo/releases/latest/download/module.json",
  };
  writeFile(
    path.join(fixture.moduleDir, "module.json"),
    `${JSON.stringify(badManifest, null, 2)}\n`,
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "manifest").ok, false);
});

test("fails when zip leaks node_modules", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "node_modules", "pkg", "index.js"),
    "export default 1;\n",
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "zip-archive").ok, false);
  assert.ok(
    res.errors.some((e) => e.includes("node_modules")),
    `Expected error mentioning node_modules, got: ${res.errors.join(" | ")}`,
  );
});

test("fails when search/index-foundry.json is invalid JSON", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(path.join(fixture.moduleDir, "search", "index-foundry.json"), "{ invalid json");
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "search-index").ok, false);
});

test("fails imports-integrity when named import only exists as globalThis assignment", async (t) => {
  const fixture = buildValidFixture(t);
  const badBundle = fixture.bundleSource.replace(
    'import defaultFilter, { EVNT_VALCHANGE, PILL_STATE__IGNORE } from "./5et/filter/filter-constants.js";',
    'import defaultFilter, { EVNT_VALCHANGE, PILL_STATE__IGNORE, GlobalOnlyTrap } from "./5et/filter/filter-constants.js";',
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), badBundle);
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "imports-integrity").ok, false);
  assert.ok(
    res.errors.some((e) => e.includes("GlobalOnlyTrap")),
    `Expected error mentioning GlobalOnlyTrap, got: ${res.errors.join(" | ")}`,
  );
});

test("fails ast-syntax on syntax error in Bundle.js", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), "export function broken( { }\n");
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "ast-syntax").ok, false);
});

test("bails cleanly on recoverable syntax error in Bundle.js without cascading import/unresolved noise", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "js", "Bundle.js"),
    [
      'import { missing } from "./does-not-exist.js";',
      "return bogusAfterError;",
      "",
    ].join("\n"),
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(res.checks.length, 8);
  assert.equal(getCheck(res, "ast-syntax").ok, false);
  assert.equal(getCheck(res, "imports-integrity").ok, false);
  assert.match(getCheck(res, "imports-integrity").detail, /parse error/i);
  assert.doesNotMatch(getCheck(res, "imports-integrity").detail, /module not found/i);
  assert.equal(getCheck(res, "unresolved-diff").ok, false);
  assert.match(getCheck(res, "unresolved-diff").detail, /parse error/i);
  assert.doesNotMatch(getCheck(res, "unresolved-diff").detail, /bogusAfterError/);
});

test("skips optional unresolved-diff and zip-archive checks when omitted", async (t) => {
  const fixture = buildValidFixture(t);
  const res = await verifyBuild({
    moduleDir: fixture.moduleDir,
    overlayDir: fixture.overlayDir,
    expectedRepo: EXPECTED_REPO,
    expectedVersion: EXPECTED_VERSION,
    expectedTrack: EXPECTED_TRACK,
  });
  assert.equal(res.ok, true, `Expected ok=true, got errors: ${res.errors.join("; ")}`);
  assert.equal(res.checks.length, 8);
  assert.match(getCheck(res, "unresolved-diff").detail, /skipped/i);
  assert.match(getCheck(res, "zip-archive").detail, /skipped/i);
});

test("collects transitive side-effect top-level declarations even when reached via named import first", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "js", "5et", "deep-side-effect.js"),
    "class DeepSideEffectClass {}\n",
  );
  writeFile(
    path.join(fixture.moduleDir, "js", "5et", "shared-provider.js"),
    [
      'import "./deep-side-effect.js";',
      "export const sharedVal = 1;",
      "class SharedTopClass {}",
      "",
    ].join("\n"),
  );
  writeFile(
    path.join(fixture.moduleDir, "js", "5et", "first-importer.js"),
    'import { sharedVal } from "./shared-provider.js";\nexport const firstVal = sharedVal;\n',
  );
  writeFile(
    path.join(fixture.moduleDir, "js", "5et", "provider.js"),
    [
      'import "./first-importer.js";',
      'import "./shared-provider.js";',
      'import "./sub-provider.js";',
      'import { EVNT_VALCHANGE } from "./filter/filter-constants.js";',
      "globalThis.ProvidedGlobal = { event: EVNT_VALCHANGE };",
      "window.WindowGlobal = true;",
      'Object.defineProperty(globalThis, "DefinedGlobal", { value: 1 });',
      "class SideEffectClass {}",
      "function sideEffectFn() { return 1; }",
      "var sideEffectVar = 2;",
      "",
    ].join("\n"),
  );
  const nextBundle = fixture.bundleSource.replace(
    "v: sideEffectVar,",
    "v: sideEffectVar,\n    deep: new DeepSideEffectClass(),\n    shared: new SharedTopClass(),",
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), nextBundle);
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, true, `Expected ok=true, got errors: ${res.errors.join("; ")}`);
});

test("ignores standard Web-platform globals in unresolved-diff while still catching missing module bindings", async (t) => {
  const fixture = buildValidFixture(t);
  const withWebGlobals = fixture.bundleSource.replace(
    "gm: game.user.isGM,",
    [
      "gm: game.user.isGM,",
      'enc: new TextEncoder().encode("龙"),',
      "dec: new TextDecoder().decode(new Uint8Array([65])),",
    ].join("\n    "),
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), withWebGlobals);
  await packZip(fixture);

  const passRes = await verifyBuild(baseOpts(fixture));
  assert.equal(passRes.ok, true, `Expected ok=true, got errors: ${passRes.errors.join("; ")}`);
  assert.equal(getCheck(passRes, "unresolved-diff").ok, true);

  const withMissingBindings = withWebGlobals.replace(
    "gm: game.user.isGM,",
    [
      "gm: game.user.isGM,",
      'brew: BrewUtilRegistry.getBrewUtil("brew"),',
      "img: _IMG,",
      'role: roleToCn("gm"),',
    ].join("\n    "),
  );
  writeFile(path.join(fixture.moduleDir, "js", "Bundle.js"), withMissingBindings);
  await packZip(fixture);

  const failRes = await verifyBuild(baseOpts(fixture));
  assert.equal(failRes.ok, false);
  const unresolvedDetail = getCheck(failRes, "unresolved-diff").detail;
  assert.equal(getCheck(failRes, "unresolved-diff").ok, false);
  assert.match(unresolvedDetail, /\bBrewUtilRegistry\b/);
  assert.match(unresolvedDetail, /\b_IMG\b/);
  assert.match(unresolvedDetail, /\broleToCn\b/);
  assert.doesNotMatch(unresolvedDetail, /\bTextEncoder\b/);
  assert.doesNotMatch(unresolvedDetail, /\bTextDecoder\b/);
});

function writeStoredZip(zipPath, entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const crc = zlib.crc32(dataBuf) >>> 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.writeFileSync(zipPath, Buffer.concat([...localParts, centralBuf, eocd]));
}

test("fails when search/index-foundry.json object has empty x array", async (t) => {
  const fixture = buildValidFixture(t);
  writeFile(
    path.join(fixture.moduleDir, "search", "index-foundry.json"),
    JSON.stringify({ x: [], m: {} }),
  );
  await packZip(fixture);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "search-index").ok, false);
  assert.match(getCheck(res, "search-index").detail, /empty/i);
});

test("fails when zip contains a path-traversal '..' entry segment", async (t) => {
  const fixture = buildValidFixture(t);
  const manifestBytes = fs.readFileSync(path.join(fixture.moduleDir, "module.json"));
  writeStoredZip(fixture.zipPath, [
    { name: "plutonium-cn/module.json", data: manifestBytes },
    { name: "plutonium-cn/../evil.js", data: "export default 1;\n" },
  ]);

  const res = await verifyBuild(baseOpts(fixture));
  assert.equal(res.ok, false);
  assert.equal(getCheck(res, "zip-archive").ok, false);
  assert.ok(
    res.errors.some((e) => e.includes("path-traversal")),
    `Expected path-traversal error, got: ${res.errors.join(" | ")}`,
  );
});

test("CLI exits 0 on valid build and 1 on failing build", async (t) => {
  const fixture = buildValidFixture(t);
  await packZip(fixture);

  const okOut = execFileSync(
    process.execPath,
    [
      VERIFY_SCRIPT,
      "--module-dir",
      fixture.moduleDir,
      "--overlay-dir",
      fixture.overlayDir,
      "--official-bundle",
      fixture.officialBundlePath,
      "--zip",
      fixture.zipPath,
      "--repo",
      EXPECTED_REPO,
      "--version",
      EXPECTED_VERSION,
      "--track",
      EXPECTED_TRACK,
    ],
    { encoding: "utf8" },
  );
  assert.match(okOut, /PASS/);

  writeFile(path.join(fixture.moduleDir, "search", "index-foundry.json"), "[]");
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          VERIFY_SCRIPT,
          "--module-dir",
          fixture.moduleDir,
          "--overlay-dir",
          fixture.overlayDir,
          "--repo",
          EXPECTED_REPO,
          "--version",
          EXPECTED_VERSION,
          "--track",
          EXPECTED_TRACK,
        ],
        { encoding: "utf8", stdio: "pipe" },
      ),
    (err) => err.status === 1,
  );
});
