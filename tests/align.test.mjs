import test from "node:test";
import assert from "node:assert/strict";
import {
  splitLines,
  alignLines,
  extractEqualGapPairs,
  skeleton,
  buildDictionaries,
  extractInsertedBlocks,
  extractCjkReplacementBlocks,
  discoverExternalizedSpans,
} from "../scripts/lib/align.mjs";

test("splitLines normalizes CRLF to LF", () => {
  assert.deepEqual(splitLines("a\r\nb\nc\r\n"), ["a", "b", "c", ""]);
});

test("alignLines finds unique LIS anchors and handles empty matches", () => {
  const a = [
    "const anchorAlphaOne = 'unique-anchor-line-one-value';",
    "const onlyInA = 1;",
    "const anchorBetaTwo = 'unique-anchor-line-two-value';",
  ];
  const b = [
    "const headerShift = 'inserted-line-shifting-indices';",
    "const anchorAlphaOne = 'unique-anchor-line-one-value';",
    "const replacedInB = 2;",
    "const extraInB = 3;",
    "const anchorBetaTwo = 'unique-anchor-line-two-value';",
  ];

  const { anchors, gaps } = alignLines(a, b);
  assert.deepEqual(anchors, [
    [0, 1],
    [2, 4],
  ]);
  assert.equal(gaps.length, 3);
  assert.deepEqual(gaps[0], { aStart: 0, aEnd: 0, bStart: 0, bEnd: 1, aLen: 0, bLen: 1 });
  assert.deepEqual(gaps[1], { aStart: 1, aEnd: 2, bStart: 2, bEnd: 4, aLen: 1, bLen: 2 });
  assert.deepEqual(gaps[2], { aStart: 3, aEnd: 3, bStart: 5, bEnd: 5, aLen: 0, bLen: 0 });

  const noMatch = alignLines(["short"], ["other"]);
  assert.deepEqual(noMatch.anchors, []);
  assert.equal(noMatch.gaps.length, 1);
  assert.deepEqual(noMatch.gaps[0], { aStart: 0, aEnd: 1, bStart: 0, bEnd: 1, aLen: 1, bLen: 1 });
});

test("extractEqualGapPairs returns 0-based differing pairs inside equal-length gaps", () => {
  const a = [
    "const topAnchorLineUnique = '0123456789abcdef';",
    '  label: "Minimum Role",',
    "  unchanged: true,",
    "const botAnchorLineUnique = 'fedcba9876543210';",
  ];
  const b = [
    "const topAnchorLineUnique = '0123456789abcdef';",
    '  label: "最低权限",',
    "  unchanged: true,",
    "const botAnchorLineUnique = 'fedcba9876543210';",
  ];

  const { gaps } = alignLines(a, b);
  const pairs = extractEqualGapPairs(a, b, gaps);
  assert.deepEqual(pairs, [
    {
      ai: 1,
      bi: 1,
      a: '  label: "Minimum Role",',
      b: '  label: "最低权限",',
    },
  ]);
});

test("skeleton strips literal contents while preserving quotes and escapes", () => {
  assert.equal(skeleton('label: "Minimum Role",'), 'label: "",');
  assert.equal(skeleton("const s = 'it\\'s ok';"), "const s = '';");
  assert.equal(skeleton("const t = `hello ${name}`;"), "const t = ``;");
  assert.equal(
    skeleton('const x = "a"; // don\'t break comment'),
    'const x = ""; // don\'t break comment',
  );
  assert.notEqual(skeleton("const a = ent.name;"), skeleton("const a = ent.ENG_name;"));
});

test("buildDictionaries separates string-only translations from code changes", () => {
  const pairs = [
    { ai: 1, bi: 1, a: '  name: "Settings",', b: '  name: "设置",' },
    { ai: 2, bi: 2, a: '  name: "Settings",', b: '  name: "设置",' },
    { ai: 3, bi: 3, a: '  name: "Settings",', b: '  name: "系统设置选项",' },
    { ai: 4, bi: 4, a: "  return ent.name;", b: "  return ent.ENG_name;" },
    { ai: 5, bi: 5, a: 'import { A } from "./a.js";', b: 'import { A } from "./b.js";' },
    { ai: 6, bi: 6, a: "  const x = 1;  ", b: "const x = 1;" },
    { ai: 7, bi: 7, a: "  const msg = 'Hello World';", b: "  const msg = '你好世界';" },
  ];

  const { lineDict, codeChanges, stringDict } = buildDictionaries(pairs);
  assert.equal(lineDict.get('name: "Settings",'), 'name: "设置",');
  assert.equal(stringDict.get("Settings"), "设置");
  assert.equal(stringDict.get("Hello World"), "你好世界");
  assert.equal(stringDict.has("./a.js"), false);
  assert.equal(codeChanges.length, 1);
  assert.deepEqual(codeChanges[0], {
    ai: 4,
    bi: 4,
    a: "return ent.name;",
    b: "return ent.ENG_name;",
  });
});

test("extractInsertedBlocks captures CN-only referenced declarations and skips unreferenced ones", () => {
  const refOfficial = [
    "class UtilFvttMinimumRolesContainer {",
    "  static getMinimumRolesEnum() {",
    "    const roleKeys = Object.keys(CONST.USER_ROLES);",
    "    return roleKeys.map(name => ({",
    "      name: name.toTitleCase(),",
    "      value: CONST.USER_ROLES[name],",
    "    }));",
    "  }",
    "}",
    "const tailStableUniqueAnchorLine = 'tail-stable-unique-anchor-123';",
  ];
  const refCn = [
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
    "  static unusedBlockHost() {",
    "    const neverUsedHelperVal = 42;",
    "    return true;",
    "  }",
    "}",
    "const tailStableUniqueAnchorLine = 'tail-stable-unique-anchor-123';",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const blocks = extractInsertedBlocks(refOfficial, refCn, alignment.gaps);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].declaredNames, ["roleToCn"]);
  assert.equal(blocks[0].anchorBefore, "static getMinimumRolesEnum() {");
  assert.equal(blocks[0].anchorAfter, "const roleKeys = Object.keys(CONST.USER_ROLES);");
  assert.ok(blocks[0].lines.some((line) => line.includes("function roleToCn(role)")));
});

test("extractInsertedBlocks captures small replacement adding referenced declaration", () => {
  const refOfficial = [
    "function renderSkillProficiencyOption(name) {",
    "  const atb = Parser.skillToAbilityAbv(name);",
    "  return { name, atb, label: name.toTitleCase() };",
    "}",
    "const afterSkillFnUniqueAnchorLine = 'after-skill-fn-unique-anchor-99';",
  ];
  const refCn = [
    "function renderSkillProficiencyOption(name) {",
    "  const cnName = Parser.enSkillToCn(name);",
    "  const atb = Parser.skillToAbilityAbv(cnName);",
    "  return { name, atb, label: cnName };",
    "}",
    "const afterSkillFnUniqueAnchorLine = 'after-skill-fn-unique-anchor-99';",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const blocks = extractInsertedBlocks(refOfficial, refCn, alignment.gaps);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].declaredNames, ["cnName"]);
  assert.ok(blocks[0].lines.some((l) => l.includes("const cnName = Parser.enSkillToCn(name);")));
});

test("discoverExternalizedSpans finds externalized module spans, imports, symbols, and suffixed rewrites", () => {
  const refOfficial = [
    "// === bundle header anchor unique 0001 ===",
    "const headerMarkerLineAlpha = 'header-marker-line-alpha-unique';",
    "// src/5et/foo.js",
    "class Foo$1 {",
    "  constructor(label) { this.label = label; }",
    "}",
    "function internalOnly$2() { return 123; }",
    "// end src/5et/foo.js",
    "const afterFooSectionUniqueAnchor = 'after-foo-section-unique-anchor';",
    "export function createFooInstance() {",
    "  return new Foo$1('ok');",
    "}",
    "const footerMarkerLineOmega = 'footer-marker-line-omega-unique';",
  ];
  const refCn = [
    "// === bundle header anchor unique 0001 ===",
    "const headerMarkerLineAlpha = 'header-marker-line-alpha-unique';",
    'import {Foo} from "./5et/foo.js";',
    "const afterFooSectionUniqueAnchor = 'after-foo-section-unique-anchor';",
    "export function createFooInstance() {",
    "  return new Foo('ok');",
    "}",
    "const footerMarkerLineOmega = 'footer-marker-line-omega-unique';",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const spans = discoverExternalizedSpans(refOfficial, refCn, alignment);
  assert.equal(spans.length, 1);
  const [span] = spans;
  assert.deepEqual(span.imports, ['import {Foo} from "./5et/foo.js";']);
  assert.ok(span.declaredSymbols.includes("Foo"), `expected Foo in ${JSON.stringify(span.declaredSymbols)}`);
  assert.deepEqual(span.suffixedRewrites, [{ from: "Foo$1", to: "Foo" }]);
  assert.equal(span.startAnchors[0], "// src/5et/foo.js");
  assert.equal(span.endAnchors[span.endAnchors.length - 1], "// end src/5et/foo.js");
  assert.equal(span.refStart, 2);
  assert.equal(span.refEnd, 8);
});

test("buildDictionaries filters short 2-char and identifier-like literals from stringDict", () => {
  const pairs = [
    { ai: 1, bi: 1, a: 'const a = "ok";', b: 'const a = "好的";' },
    { ai: 2, bi: 2, a: 'const b = "id";', b: 'const b = "编号";' },
    { ai: 3, bi: 3, a: 'const c = "on";', b: 'const c = "开启";' },
    { ai: 4, bi: 4, a: 'const d = "no";', b: 'const d = "关闭";' },
    { ai: 5, bi: 5, a: 'const e = "px";', b: 'const e = "像素";' },
    { ai: 6, bi: 6, a: 'const f = "camelCaseKey";', b: 'const f = "驼峰键名";' },
    { ai: 7, bi: 7, a: 'const g = "ve-flex-v-center btn-xs";', b: 'const g = "样式类";' },
    { ai: 8, bi: 8, a: 'const h = "Save Changes";', b: 'const h = "保存更改";' },
  ];

  const { lineDict, stringDict } = buildDictionaries(pairs);
  // Line-level translations remain available.
  assert.equal(lineDict.get('const a = "ok";'), 'const a = "好的";');
  // Unsafe short/identifier/CSS tokens are excluded from string fallback.
  for (const blocked of ["ok", "id", "on", "no", "px", "camelCaseKey", "ve-flex-v-center btn-xs"]) {
    assert.equal(stringDict.has(blocked), false, `expected "${blocked}" to be excluded from stringDict`);
  }
  assert.equal(stringDict.get("Save Changes"), "保存更改");
});

test("discoverExternalizedSpans accepts imports with trailing inline comments and import attributes", () => {
  const refOfficial = [
    "// === header anchor comment-import unique ===",
    "const headerAnchorCommentImport = 'header-anchor-comment-import';",
    "// src/5et/bar.js",
    "class Bar$1 {}",
    "// end src/5et/bar.js",
    "const midAnchorCommentImport = 'mid-anchor-comment-import';",
    "// src/5et/meta.json",
    "const meta$1 = {",
    "  ok: true,",
    "};",
    "// end src/5et/meta.json",
    "const tailAnchorCommentImport = 'tail-anchor-comment-import';",
    "export const out = [new Bar$1(), meta$1];",
  ];
  const refCn = [
    "// === header anchor comment-import unique ===",
    "const headerAnchorCommentImport = 'header-anchor-comment-import';",
    'import {Bar} from "./5et/bar.js"; // externalized',
    "const midAnchorCommentImport = 'mid-anchor-comment-import';",
    'import meta from "./5et/meta.json" with { type: "json" }; // json attr',
    "const tailAnchorCommentImport = 'tail-anchor-comment-import';",
    "export const out = [new Bar(), meta];",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const spans = discoverExternalizedSpans(refOfficial, refCn, alignment);
  assert.equal(spans.length, 2);
  assert.deepEqual(spans[0].imports, ['import {Bar} from "./5et/bar.js"; // externalized']);
  assert.deepEqual(spans[0].declaredSymbols, ["Bar"]);
  assert.deepEqual(spans[0].suffixedRewrites, [{ from: "Bar$1", to: "Bar" }]);
  assert.deepEqual(spans[1].imports, ['import meta from "./5et/meta.json" with { type: "json" }; // json attr']);
  assert.deepEqual(spans[1].declaredSymbols, ["meta"]);
  assert.deepEqual(spans[1].suffixedRewrites, [{ from: "meta$1", to: "meta" }]);
});

test("discoverExternalizedSpans trims common short boundary lines absorbed into alignment gap", () => {
  const refOfficial = [
    "// === header anchor boundary-trim unique line ===",
    "class KeepBefore {",
    "  static a () {",
    "globalThis.ExternalMod = {};",
    "ExternalMod.value = 1;",
    "ExternalMod.label = 'x';",
    "}",
    "class KeepAfter {",
    "  static tag () {",
    "    return [",
    "      `%cMod`,",
    "      `color: #337ab7; font-weight: bold;`,",
    "    ];",
    "  }",
    "}",
  ];
  const refCn = [
    "// === header anchor boundary-trim unique line ===",
    "class KeepBefore {",
    "  static a () {",
    'import "./5et/external-mod.js";',
    "class KeepAfter {",
    "  static tag () {",
    "    return [",
    "      `%cMod`,",
    "      `color: #337ab7; font-weight: bold;`,",
    "    ];",
    "  }",
    "}",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const spans = discoverExternalizedSpans(refOfficial, refCn, alignment);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].refStart, 3);
  assert.equal(spans[0].refEnd, 7);
  assert.deepEqual(spans[0].startAnchors, [
    "globalThis.ExternalMod = {};",
    "ExternalMod.value = 1;",
    "ExternalMod.label = 'x';",
  ]);
  assert.deepEqual(spans[0].endAnchors, [
    "ExternalMod.value = 1;",
    "ExternalMod.label = 'x';",
    "}",
  ]);
  assert.deepEqual(spans[0].imports, ['import "./5et/external-mod.js";']);
  assert.deepEqual(spans[0].declaredSymbols, ["ExternalMod"]);
});

test("extractCjkReplacementBlocks captures bounded unequal-gap CJK replacements and ignores imports or non-CJK", () => {
  const refOfficial = [
    "// === header anchor cjk-replace unique line ===",
    "const welcomeHtml = `<div>",
    "<p>Thank you for using Plutonium!</p>",
    "</div>`;",
    "// === mid anchor cjk-replace unique line ===",
    "const nonCjkOnly = 1;",
    "// === end anchor cjk-replace unique line ===",
  ];
  const refCn = [
    "// === header anchor cjk-replace unique line ===",
    "const welcomeHtml = `<div>",
    "<p>感谢使用 Plutonium CN!</p>",
    "<p>更多中文说明。</p>",
    "</div>`;",
    "// === mid anchor cjk-replace unique line ===",
    "const nonCjkOnly = 1;",
    "const nonCjkExtra = 2;",
    "// === end anchor cjk-replace unique line ===",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const blocks = extractCjkReplacementBlocks(refOfficial, refCn, alignment.gaps);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].anchorBefore, "const welcomeHtml = `<div>");
  assert.equal(blocks[0].anchorAfter, "</div>`;");
  assert.deepEqual(blocks[0].replaceLines, ["<p>Thank you for using Plutonium!</p>"]);
  assert.deepEqual(blocks[0].lines, [
    "<p>感谢使用 Plutonium CN!</p>",
    "<p>更多中文说明。</p>",
  ]);
});

test("extractInsertedBlocks detects declarations referenced inside template literal interpolations", () => {
  const refOfficial = [
    "// === header anchor template-ref unique line ===",
    "const rePtLeading = new RegExp(`alpha`).source;",
    "const midAnchorTemplateRefUnique = 'mid-anchor-template-ref';",
    "return new RegExp(`(?<chunk>${rePtLeading})`, 'gi');",
    "// === end anchor template-ref unique line ===",
  ];
  const refCn = [
    "// === header anchor template-ref unique line ===",
    "const rePtLeading = new RegExp(`alpha`).source;",
    "const cnRePtLeading = new RegExp(`中文`).source;",
    "const midAnchorTemplateRefUnique = 'mid-anchor-template-ref';",
    "return new RegExp(`(?<chunk>(?:${rePtLeading})|(?:${cnRePtLeading}))`, 'gi');",
    "// === end anchor template-ref unique line ===",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const blocks = extractInsertedBlocks(refOfficial, refCn, alignment.gaps);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].declaredNames, ["cnRePtLeading"]);
  assert.deepEqual(blocks[0].lines, ["const cnRePtLeading = new RegExp(`中文`).source;"]);
});

test("extractInsertedBlocks detects external reference even when pure-insert helper self-references >= 10 lines", () => {
  const refOfficial = [
    "// === header anchor self-ref-many unique line ===",
    "const beforeSelfRefAnchorLine = 'before-self-ref-anchor-unique';",
    "const afterSelfRefAnchorLine = 'after-self-ref-anchor-unique';",
    "export function callBigHelper(v) { return v; }",
    "// === footer anchor self-ref-many unique line ===",
  ];
  const selfRefLines = Array.from(
    { length: 10 },
    (_, i) => `  bigCnHelper.step${i} = ${i};`,
  );
  const refCn = [
    "// === header anchor self-ref-many unique line ===",
    "const beforeSelfRefAnchorLine = 'before-self-ref-anchor-unique';",
    "function bigCnHelper(v) { return v; }",
    ...selfRefLines,
    "const afterSelfRefAnchorLine = 'after-self-ref-anchor-unique';",
    "export function callBigHelper(v) { return bigCnHelper(v); }",
    "// === footer anchor self-ref-many unique line ===",
  ];

  const alignment = alignLines(refOfficial, refCn);
  const blocks = extractInsertedBlocks(refOfficial, refCn, alignment.gaps);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].declaredNames, ["bigCnHelper"]);
  assert.equal(blocks[0].lines.length, 11);
});
