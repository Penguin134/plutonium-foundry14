import test from "node:test";
import assert from "node:assert/strict";
import {
  splitLines,
  alignLines,
  extractEqualGapPairs,
  skeleton,
  buildDictionaries,
  extractInsertedBlocks,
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
