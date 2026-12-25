import { parse } from "@babel/parser";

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

const SUFFIX_RE = /^([A-Za-z_][\w$]*)\$(\d+|[a-z])$/;
const IMPORT_START_RE =
  /^\s*import\s+(?:["']|\{|\*|type\b|[A-Za-z_$][\w$]*\s*(?:,|from\b))/;
const IDENT_TOKEN_RE = /[A-Za-z_$][\w$]*/g;
const FUNC_CLASS_DECL_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+function\*?|function\*?|class)\s+([A-Za-z_$][\w$]*)\b/;
const VAR_DECL_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\b/;
const VAR_DESTRUCT_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s*([{[][^=;\n]+[}\]])\s*=/;
const GLOBAL_ASSIGN_RE =
  /^\s*(?:globalThis|window)\.([A-Za-z_$][\w$]*)\s*=/;
const GLOBAL_DEFINE_PROP_RE =
  /^\s*Object\.defineProperty\(\s*(?:globalThis|window)\s*,\s*(["'])([A-Za-z_$][\w$]*)\1/;

/**
 * Splits text into lines after normalizing CRLF line endings to LF.
 * @param {string} text
 * @returns {string[]}
 */
export function splitLines(text) {
  return String(text).replace(/\r\n/g, "\n").split("\n");
}

function indexUniqueLines(lines, minKeyLen) {
  const counts = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const k = lines[i].trim();
    if (k.length < minKeyLen) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const unique = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const k = lines[i].trim();
    if (k.length < minKeyLen || counts.get(k) !== 1) continue;
    unique.set(k, i);
  }
  return unique;
}

function computeLisPairs(pairs) {
  if (pairs.length === 0) return [];
  const tails = [];
  const tailIdx = [];
  const prev = new Array(pairs.length).fill(-1);

  for (let i = 0; i < pairs.length; i += 1) {
    const v = pairs[i][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = v;
    tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }

  const out = [];
  let k = tailIdx[tails.length - 1];
  while (k !== -1) {
    out.push(pairs[k]);
    k = prev[k];
  }
  return out.reverse();
}

/**
 * Aligns two line arrays using unique-line anchors and patience LIS.
 * All returned anchor indices and gap bounds are 0-based (gaps are half-open `[start, end)`).
 * @param {string[]} aLines
 * @param {string[]} bLines
 * @param {number} [minKeyLen=24]
 * @returns {{ anchors: Array<[number, number]>, gaps: Array<{ aStart: number, aEnd: number, bStart: number, bEnd: number, aLen: number, bLen: number }> }}
 */
export function alignLines(aLines, bLines, minKeyLen = 24) {
  const ia = indexUniqueLines(aLines, minKeyLen);
  const ib = indexUniqueLines(bLines, minKeyLen);
  const candidates = [];
  for (const [k, i] of ia) {
    const j = ib.get(k);
    if (j !== undefined) candidates.push([i, j]);
  }
  candidates.sort((x, y) => x[0] - y[0]);

  const anchors = computeLisPairs(candidates);
  const gaps = [];
  let pa = -1;
  let pb = -1;
  for (const [i, j] of anchors) {
    gaps.push({
      aStart: pa + 1,
      aEnd: i,
      bStart: pb + 1,
      bEnd: j,
      aLen: i - pa - 1,
      bLen: j - pb - 1,
    });
    pa = i;
    pb = j;
  }
  gaps.push({
    aStart: pa + 1,
    aEnd: aLines.length,
    bStart: pb + 1,
    bEnd: bLines.length,
    aLen: aLines.length - pa - 1,
    bLen: bLines.length - pb - 1,
  });

  return { anchors, gaps };
}

/**
 * Extracts differing line pairs inside equal-length alignment gaps.
 * Returned `ai` and `bi` indices are 0-based.
 * @param {string[]} aLines
 * @param {string[]} bLines
 * @param {Array<{ aStart: number, aEnd: number, bStart: number, bEnd: number, aLen: number, bLen: number }>} gaps
 * @returns {Array<{ ai: number, bi: number, a: string, b: string }>}
 */
export function extractEqualGapPairs(aLines, bLines, gaps) {
  const pairs = [];
  for (const g of gaps) {
    if (g.aLen !== g.bLen) continue;
    for (let k = 0; k < g.aLen; k += 1) {
      const ai = g.aStart + k;
      const bi = g.bStart + k;
      if (aLines[ai] !== bLines[bi]) {
        pairs.push({ ai, bi, a: aLines[ai], b: bLines[bi] });
      }
    }
  }
  return pairs;
}

/**
 * Strips the contents of `'...'`, `"..."`, and `` `...` `` literals while preserving quote characters.
 * Stops parsing quotes when a `//` line comment begins outside quotes.
 * @param {string} line
 * @returns {string}
 */
export function skeleton(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "/" && line[i + 1] === "/") {
      out += line.slice(i);
      break;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      out += q;
      i += 1;
      let closed = false;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === q) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (closed) out += q;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function decodeJsEscape(raw) {
  return raw.replace(
    /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[nrtbfv0\\'"`])/g,
    (_, seq) => {
      if (seq === "n") return "\n";
      if (seq === "r") return "\r";
      if (seq === "t") return "\t";
      if (seq === "b") return "\b";
      if (seq === "f") return "\f";
      if (seq === "v") return "\v";
      if (seq === "0") return "\0";
      if (seq.startsWith("u{")) {
        return String.fromCodePoint(parseInt(seq.slice(2, -1), 16));
      }
      if (seq.startsWith("u")) {
        return String.fromCharCode(parseInt(seq.slice(1), 16));
      }
      if (seq.startsWith("x")) {
        return String.fromCharCode(parseInt(seq.slice(1), 16));
      }
      return seq;
    },
  );
}

function extractSimpleLiterals(line) {
  const literals = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "/" && line[i + 1] === "/") break;
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      const start = i + 1;
      i = start;
      let closed = false;
      let hasInterpolation = false;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (q === "`" && line[i] === "$" && line[i + 1] === "{") {
          hasInterpolation = true;
        }
        if (line[i] === q) {
          closed = true;
          break;
        }
        i += 1;
      }
      if (closed) {
        const raw = line.slice(start, i);
        literals.push({
          quote: q,
          raw,
          value: decodeJsEscape(raw),
          hasInterpolation,
        });
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return literals;
}

function resolveMostFrequent(multiMap, countsMap) {
  const out = new Map();
  for (const [en, variants] of multiMap) {
    let best = null;
    for (const zh of variants) {
      const n = countsMap.get(`${en}\u0000${zh}`) ?? 0;
      if (
        !best ||
        n > best.n ||
        (n === best.n && zh.length < best.zh.length) ||
        (n === best.n && zh.length === best.zh.length && zh < best.zh)
      ) {
        best = { zh, n };
      }
    }
    if (best) out.set(en, best.zh);
  }
  return out;
}

const IMPORT_ATTR_TAIL = "(?:\\s+(?:with|assert)\\s*\\{[^}]*\\})?";
const SIDE_EFFECT_IMPORT_COMPLETE_RE = new RegExp(
  `^\\s*import\\s+["'][^"']+["']${IMPORT_ATTR_TAIL}\\s*;?\\s*$`,
);
const FROM_IMPORT_COMPLETE_RE = new RegExp(
  `\\bfrom\\s+["'][^"']+["']${IMPORT_ATTR_TAIL}\\s*;?\\s*$`,
);
const CSS_CLASS_LIST_RE =
  /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+(?:\s+[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+)*$/;
const TITLE_WORD_RE = /^[A-Z][a-z]{3,}$/;

function isTranslatableLiteralKey(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 4) return false;
  if (
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    trimmed.startsWith("//")
  ) {
    return false;
  }
  if (/^https?:\/\//i.test(trimmed)) return false;
  if (!/[A-Za-z]/.test(trimmed)) return false;
  if (!/\s/.test(trimmed)) {
    return TITLE_WORD_RE.test(trimmed);
  }
  if (CSS_CLASS_LIST_RE.test(trimmed)) return false;
  return true;
}

/**
 * Classifies equal-gap line pairs into exact line translations, code changes,
 * and a safe decoded string-literal fallback dictionary.
 * @param {Array<{ ai: number, bi: number, a: string, b: string }>} pairs
 * @returns {{ lineDict: Map<string, string>, codeChanges: Array<{ ai: number, bi: number, a: string, b: string }>, stringDict: Map<string, string> }}
 */
export function buildDictionaries(pairs) {
  const lineMulti = new Map();
  const lineCounts = new Map();
  const stringMulti = new Map();
  const stringCounts = new Map();
  const codeChanges = [];

  for (const p of pairs) {
    const a = p.a.trim();
    const b = p.b.trim();
    if (a === b) continue;
    if (/^import\b/.test(a) || /^import\b/.test(b)) continue;

    if (skeleton(a) === skeleton(b)) {
      if (!lineMulti.has(a)) lineMulti.set(a, new Set());
      lineMulti.get(a).add(b);
      const lk = `${a}\u0000${b}`;
      lineCounts.set(lk, (lineCounts.get(lk) ?? 0) + 1);

      const litA = extractSimpleLiterals(a);
      const litB = extractSimpleLiterals(b);
      if (litA.length === litB.length) {
        for (let i = 0; i < litA.length; i += 1) {
          const la = litA[i];
          const lb = litB[i];
          if (la.quote !== lb.quote) continue;
          if (la.hasInterpolation || lb.hasInterpolation) continue;
          if (la.value === lb.value) continue;
          if (!isTranslatableLiteralKey(la.value)) continue;
          if (!stringMulti.has(la.value)) stringMulti.set(la.value, new Set());
          stringMulti.get(la.value).add(lb.value);
          const sk = `${la.value}\u0000${lb.value}`;
          stringCounts.set(sk, (stringCounts.get(sk) ?? 0) + 1);
        }
      }
      continue;
    }

    codeChanges.push({ ai: p.ai, bi: p.bi, a, b });
  }

  return {
    lineDict: resolveMostFrequent(lineMulti, lineCounts),
    codeChanges,
    stringDict: resolveMostFrequent(stringMulti, stringCounts),
  };
}

function stripStringsAndComments(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "/" && line[i + 1] === "/") break;
    if (ch === "/" && line[i + 1] === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end === -1) break;
      out += " ";
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i += 1;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (q === "`" && line[i] === "$" && line[i + 1] === "{") {
          i += 2;
          out += " ";
          let braceDepth = 1;
          while (i < line.length && braceDepth > 0) {
            const inner = line[i];
            if (inner === "{") {
              braceDepth += 1;
              out += inner;
            } else if (inner === "}") {
              braceDepth -= 1;
              out += braceDepth > 0 ? inner : " ";
            } else if (inner === '"' || inner === "'") {
              const iq = inner;
              i += 1;
              while (i < line.length) {
                if (line[i] === "\\") {
                  i += 2;
                  continue;
                }
                if (line[i] === iq) break;
                i += 1;
              }
              out += " ";
            } else {
              out += inner;
            }
            i += 1;
          }
          continue;
        }
        if (line[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractDestructuredNames(patternText) {
  const names = [];
  const inner = patternText.slice(1, -1);
  if (patternText.startsWith("[")) {
    for (const part of inner.split(",")) {
      const token = part.split("=")[0].replace(/^\s*\.\.\./, "").trim();
      if (/^[A-Za-z_$][\w$]*$/.test(token)) names.push(token);
    }
    return names;
  }
  for (const part of inner.split(",")) {
    const beforeDefault = part.split("=")[0].trim();
    if (!beforeDefault) continue;
    const colonParts = beforeDefault.split(":");
    const target = (colonParts.length > 1 ? colonParts[1] : colonParts[0])
      .replace(/^\s*\.\.\./, "")
      .trim();
    if (/^[A-Za-z_$][\w$]*$/.test(target)) names.push(target);
  }
  return names;
}

function extractDeclaredNamesFromLine(line) {
  const trimmed = line.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*")
  ) {
    return [];
  }
  const fnClassMatch = trimmed.match(FUNC_CLASS_DECL_RE);
  if (fnClassMatch) return [fnClassMatch[1]];

  const varMatch = trimmed.match(VAR_DECL_RE);
  if (varMatch) return [varMatch[1]];

  const destructMatch = trimmed.match(VAR_DESTRUCT_RE);
  if (destructMatch) return extractDestructuredNames(destructMatch[1]);

  return [];
}

function extractDeclaredNames(lines) {
  const names = [];
  const seen = new Set();
  for (const line of lines) {
    for (const name of extractDeclaredNamesFromLine(line)) {
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
  }
  return names;
}

function findNearestNonEmpty(lines, startIdx, step) {
  for (let i = startIdx; i >= 0 && i < lines.length; i += step) {
    const trimmed = lines[i].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return "";
}

function isImportOnlyBlock(lines) {
  let sawImport = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    if (IMPORT_START_RE.test(trimmed)) {
      sawImport = true;
      continue;
    }
    return false;
  }
  return sawImport;
}

function trimCommonEdges(aSlice, bSlice) {
  let prefix = 0;
  while (
    prefix < aSlice.length &&
    prefix < bSlice.length &&
    aSlice[prefix].trim() === bSlice[prefix].trim()
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < aSlice.length - prefix &&
    suffix < bSlice.length - prefix &&
    aSlice[aSlice.length - 1 - suffix].trim() ===
      bSlice[bSlice.length - 1 - suffix].trim()
  ) {
    suffix += 1;
  }
  return {
    prefix,
    suffix,
    aTrim: aSlice.slice(prefix, aSlice.length - suffix),
    bTrim: bSlice.slice(prefix, bSlice.length - suffix),
  };
}

/**
 * Extracts CN-only inserted blocks (and small replacements adding declarations)
 * whose declared names are referenced elsewhere in `bLines`.
 * @param {string[]} aLines
 * @param {string[]} bLines
 * @param {Array<{ aStart: number, aEnd: number, bStart: number, bEnd: number, aLen: number, bLen: number }>} gaps
 * @returns {Array<{ refLine: number, anchorBefore: string, anchorAfter: string, lines: string[], declaredNames: string[], replaceLines: string[] }>}
 */
export function extractInsertedBlocks(aLines, bLines, gaps) {
  const candidates = [];
  const allCandidateNames = new Set();

  for (const g of gaps) {
    const isPureInsert = g.aLen === 0 && g.bLen > 0;
    const isSmallAddingReplace =
      g.aLen > 0 && g.aLen <= 5 && g.bLen > g.aLen;
    if (!isPureInsert && !isSmallAddingReplace) continue;

    const aSlice = aLines.slice(g.aStart, g.aEnd);
    const bSlice = bLines.slice(g.bStart, g.bEnd);
    if (isImportOnlyBlock(bSlice)) continue;

    const { prefix, suffix, aTrim, bTrim } = isPureInsert
      ? { prefix: 0, suffix: 0, aTrim: [], bTrim: bSlice }
      : trimCommonEdges(aSlice, bSlice);

    if (bTrim.length === 0) continue;
    const bDeclared = extractDeclaredNames(bTrim);
    if (bDeclared.length === 0) continue;

    const aDeclaredSet = new Set(extractDeclaredNames(aTrim));
    const addedNames = bDeclared.filter((name) => !aDeclaredSet.has(name));
    if (addedNames.length === 0) continue;

    for (const name of addedNames) allCandidateNames.add(name);
    const declLineByName = new Map();
    for (let k = 0; k < bTrim.length; k += 1) {
      for (const name of extractDeclaredNamesFromLine(bTrim[k])) {
        if (!aDeclaredSet.has(name) && !declLineByName.has(name)) {
          declLineByName.set(name, g.bStart + prefix + k);
        }
      }
    }
    candidates.push({
      isPureInsert,
      refLine: g.aStart + prefix,
      refEndLine: g.aEnd - suffix,
      bStart: g.bStart + prefix,
      bEnd: g.bEnd - suffix,
      lines: bTrim,
      replaceLines: aTrim,
      addedNames,
      declLineByName,
    });
  }

  if (candidates.length === 0) return [];

  // Single linear pass over bLines to index where candidate names appear outside comments/strings.
  const nameLines = new Map();
  for (let i = 0; i < bLines.length; i += 1) {
    const cleaned = stripStringsAndComments(bLines[i]);
    if (!cleaned) continue;
    IDENT_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = IDENT_TOKEN_RE.exec(cleaned)) !== null) {
      const tok = m[0];
      if (!allCandidateNames.has(tok)) continue;
      let linesForTok = nameLines.get(tok);
      if (!linesForTok) {
        linesForTok = new Set();
        nameLines.set(tok, linesForTok);
      }
      if (linesForTok.size < 8) linesForTok.add(i);
    }
  }

  const blocks = [];
  for (const c of candidates) {
    const referencedNames = c.addedNames.filter((name) => {
      const hits = nameLines.get(name);
      if (!hits) return false;
      const declLine = c.declLineByName.get(name);
      for (const lineIdx of hits) {
        if (c.isPureInsert) {
          if (lineIdx < c.bStart || lineIdx >= c.bEnd) return true;
        } else if (lineIdx !== declLine) {
          return true;
        }
      }
      return false;
    });
    if (referencedNames.length === 0) continue;

    blocks.push({
      refLine: c.refLine,
      anchorBefore: findNearestNonEmpty(aLines, c.refLine - 1, -1),
      anchorAfter: findNearestNonEmpty(aLines, c.refEndLine, 1),
      lines: c.lines,
      declaredNames: referencedNames,
      replaceLines: c.replaceLines,
    });
  }

  return blocks;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

/**
 * Extracts bounded unequal-length gap replacements where `refCn` replaces
 * lines in `refOfficial` with Chinese-containing lines (e.g. welcome HTML,
 * bilingual regexes, or expanded lookup maps).
 * @param {string[]} aLines
 * @param {string[]} bLines
 * @param {Array<{ aStart: number, aEnd: number, bStart: number, bEnd: number, aLen: number, bLen: number }>} gaps
 * @param {{ maxALen?: number, maxBLen?: number }} [options]
 * @returns {Array<{ refLine: number, refEndLine: number, anchorBefore: string, anchorAfter: string, replaceLines: string[], lines: string[] }>}
 */
export function extractCjkReplacementBlocks(
  aLines,
  bLines,
  gaps,
  { maxALen = 40, maxBLen = 80 } = {},
) {
  const blocks = [];

  for (const g of gaps) {
    if (g.aLen <= 0 || g.bLen <= 0 || g.aLen === g.bLen) continue;
    if (g.aLen > maxALen || g.bLen > maxBLen) continue;

    const aSlice = aLines.slice(g.aStart, g.aEnd);
    const bSlice = bLines.slice(g.bStart, g.bEnd);
    if (isImportOnlyBlock(bSlice)) continue;

    const { prefix, suffix, aTrim, bTrim } = trimCommonEdges(aSlice, bSlice);
    if (aTrim.length === 0 || bTrim.length === 0) continue;
    if (!CJK_CHAR_RE.test(bTrim.join("\n"))) continue;
    if (
      aTrim.some((l) => IMPORT_START_RE.test(l.trim())) ||
      bTrim.some((l) => IMPORT_START_RE.test(l.trim()))
    ) {
      continue;
    }

    const refLine = g.aStart + prefix;
    const refEndLine = g.aEnd - suffix;
    blocks.push({
      refLine,
      refEndLine,
      anchorBefore: findNearestNonEmpty(aLines, refLine - 1, -1),
      anchorAfter: findNearestNonEmpty(aLines, refEndLine, 1),
      replaceLines: aTrim,
      lines: bTrim,
    });
  }

  return blocks;
}

/**
 * Strips an esbuild-style suffix (`$1`, `$2`, `$a`, `$l`, etc.) from a symbol name.
 * Returns null if no bundle suffix is present.
 * @param {string} name
 * @returns {string | null}
 */
export function stripBundleSuffix(name) {
  const match = String(name).match(SUFFIX_RE);
  return match ? match[1] : null;
}

function addPatternNames(pattern, outSet) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      outSet.add(pattern.name);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        if (prop.type === "ObjectProperty") addPatternNames(prop.value, outSet);
        else if (prop.type === "RestElement") addPatternNames(prop.argument, outSet);
      }
      break;
    case "ArrayPattern":
      for (const el of pattern.elements) addPatternNames(el, outSet);
      break;
    case "AssignmentPattern":
      addPatternNames(pattern.left, outSet);
      break;
    case "RestElement":
      addPatternNames(pattern.argument, outSet);
      break;
    default:
      break;
  }
}

function collectTopLevelSymbolsRegex(lines) {
  const rawNames = [];
  const seen = new Set();
  const add = (name) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      rawNames.push(name);
    }
  };

  let depth = 0;
  for (const line of lines) {
    if (depth === 0) {
      const fnClass = line.match(FUNC_CLASS_DECL_RE);
      if (fnClass) add(fnClass[1]);
      else {
        const varMatch = line.match(VAR_DECL_RE);
        if (varMatch) add(varMatch[1]);
        else {
          const destructMatch = line.match(VAR_DESTRUCT_RE);
          if (destructMatch) {
            for (const n of extractDestructuredNames(destructMatch[1])) add(n);
          } else {
            const globalMatch = line.match(GLOBAL_ASSIGN_RE);
            if (globalMatch) add(globalMatch[1]);
            else {
              const defMatch = line.match(GLOBAL_DEFINE_PROP_RE);
              if (defMatch) add(defMatch[2]);
            }
          }
        }
      }
    }

    const cleaned = stripStringsAndComments(line);
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (ch === "{") depth += 1;
      else if (ch === "}" && depth > 0) depth -= 1;
    }
  }
  return rawNames;
}

/**
 * Extracts top-level declared symbols (functions, classes, variables, and globalThis/window writes)
 * from a slice of bundle lines using `@babel/parser` with a brace-depth-0 regex fallback.
 * @param {string[]} lines
 * @returns {string[]}
 */
export function parseTopLevelSymbols(lines) {
  const source = lines.join("\n");
  try {
    const ast = parse(source, PARSE_OPTS);
    if ((ast.errors ?? []).length > 0 && ast.program.body.length === 0) {
      return collectTopLevelSymbolsRegex(lines);
    }
    const rawSet = new Set();
    for (const rawNode of ast.program.body) {
      const node =
        rawNode.type === "ExportNamedDeclaration" && rawNode.declaration
          ? rawNode.declaration
          : rawNode;
      if (node.type === "VariableDeclaration") {
        for (const dec of node.declarations) addPatternNames(dec.id, rawSet);
      } else if (
        (node.type === "FunctionDeclaration" ||
          node.type === "ClassDeclaration") &&
        node.id?.name
      ) {
        rawSet.add(node.id.name);
      } else if (node.type === "ExpressionStatement") {
        const expr = node.expression;
        if (
          expr?.type === "AssignmentExpression" &&
          expr.left?.type === "MemberExpression" &&
          expr.left.object?.type === "Identifier" &&
          (expr.left.object.name === "globalThis" ||
            expr.left.object.name === "window")
        ) {
          if (!expr.left.computed && expr.left.property?.type === "Identifier") {
            rawSet.add(expr.left.property.name);
          } else if (
            expr.left.computed &&
            expr.left.property?.type === "StringLiteral"
          ) {
            rawSet.add(expr.left.property.value);
          }
        } else if (
          expr?.type === "CallExpression" &&
          expr.callee?.type === "MemberExpression" &&
          expr.callee.object?.type === "Identifier" &&
          expr.callee.object.name === "Object" &&
          !expr.callee.computed &&
          expr.callee.property?.name === "defineProperty" &&
          expr.arguments?.length >= 2 &&
          expr.arguments[0]?.type === "Identifier" &&
          (expr.arguments[0].name === "globalThis" ||
            expr.arguments[0].name === "window") &&
          expr.arguments[1]?.type === "StringLiteral"
        ) {
          rawSet.add(expr.arguments[1].value);
        }
      }
    }
    if (rawSet.size > 0) return [...rawSet];
    return collectTopLevelSymbolsRegex(lines);
  } catch {
    return collectTopLevelSymbolsRegex(lines);
  }
}

function stripTrailingLineComment(line) {
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "/" && line[i + 1] === "/") {
      return line.slice(0, i).trimEnd();
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i += 1;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return line;
}

function isImportStatementComplete(text) {
  const withoutLineComments = text
    .split("\n")
    .map(stripTrailingLineComment)
    .join("\n");
  return (
    SIDE_EFFECT_IMPORT_COMPLETE_RE.test(withoutLineComments) ||
    FROM_IMPORT_COMPLETE_RE.test(withoutLineComments)
  );
}

function extractImportStatements(lines, startOffset) {
  const imports = [];
  const importLineIndices = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!IMPORT_START_RE.test(trimmed)) {
      i += 1;
      continue;
    }

    const startLine = i;
    let stmt = trimmed;
    importLineIndices.push(startOffset + i);

    while (!isImportStatementComplete(stmt) && i + 1 < lines.length) {
      i += 1;
      stmt = `${stmt}\n${lines[i].trim()}`;
      importLineIndices.push(startOffset + i);
    }

    if (isImportStatementComplete(stmt)) {
      imports.push(stmt);
    } else {
      importLineIndices.length -= i - startLine + 1;
    }
    i += 1;
  }
  return { imports, importLineIndices };
}

function pickBoundaryAnchors(lines, count = 3) {
  const nonEmpty = [];
  for (const line of lines) {
    const t = line.trim();
    if (t.length > 0) nonEmpty.push(t);
  }
  return {
    startAnchors: nonEmpty.slice(0, count),
    endAnchors: nonEmpty.slice(Math.max(0, nonEmpty.length - count)),
  };
}

function countIdentifiers(lines, excludedMask, targetNames) {
  const counts = new Map();
  if (targetNames.size === 0) return counts;
  for (let i = 0; i < lines.length; i += 1) {
    if (excludedMask[i]) continue;
    const cleaned = stripStringsAndComments(lines[i]);
    if (!cleaned) continue;
    IDENT_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = IDENT_TOKEN_RE.exec(cleaned)) !== null) {
      const tok = m[0];
      if (!targetNames.has(tok)) continue;
      counts.set(tok, (counts.get(tok) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Discovers externalized module spans where `refCn` replaces a deleted block (`aLen >= 3`)
 * in `refOfficial` with one or more `import` statements, along with top-level declared symbols,
 * `$N`/`$x` suffixed rewrites observed in retained lines, and boundary anchors.
 * @param {string[]} refOfficialLines
 * @param {string[]} refCnLines
 * @param {{ gaps: Array<{ aStart: number, aEnd: number, bStart: number, bEnd: number, aLen: number, bLen: number }> }} alignment
 * @returns {Array<{ refStart: number, refEnd: number, imports: string[], startAnchors: string[], endAnchors: string[], declaredSymbols: string[], suffixedRewrites: Array<{ from: string, to: string }> }>}
 */
export function discoverExternalizedSpans(
  refOfficialLines,
  refCnLines,
  alignment,
) {
  const refDeletedMask = new Uint8Array(refOfficialLines.length);
  const cnImportMask = new Uint8Array(refCnLines.length);
  const candidateSpans = [];
  const rawSuffixCandidates = new Set();
  const baseNameCandidates = new Set();

  for (const g of alignment.gaps) {
    if (g.aLen < 3 || g.bLen === 0) continue;
    const rawBSlice = refCnLines.slice(g.bStart, g.bEnd);
    const { imports, importLineIndices } = extractImportStatements(
      rawBSlice,
      g.bStart,
    );
    if (imports.length === 0) continue;

    // Trim common non-import leading/trailing lines absorbed into the gap
    // (for example lines shorter than alignLines' minKeyLen such as `class Util {`).
    const importLineSet = new Set(importLineIndices);
    let aStart = g.aStart;
    let aEnd = g.aEnd;
    let bStart = g.bStart;
    let bEnd = g.bEnd;

    while (
      aStart < aEnd &&
      bStart < bEnd &&
      !importLineSet.has(bStart) &&
      refOfficialLines[aStart].trim() === refCnLines[bStart].trim()
    ) {
      aStart += 1;
      bStart += 1;
    }
    while (
      aEnd > aStart &&
      bEnd > bStart &&
      !importLineSet.has(bEnd - 1) &&
      refOfficialLines[aEnd - 1].trim() === refCnLines[bEnd - 1].trim()
    ) {
      aEnd -= 1;
      bEnd -= 1;
    }

    if (aEnd - aStart < 3) continue;

    for (let i = aStart; i < aEnd; i += 1) refDeletedMask[i] = 1;
    for (const idx of importLineIndices) cnImportMask[idx] = 1;

    const aSlice = refOfficialLines.slice(aStart, aEnd);
    const rawDeclared = parseTopLevelSymbols(aSlice);
    const declaredSet = new Set();
    const suffixedPairs = [];
    const seenPairs = new Set();

    for (const rawName of rawDeclared) {
      const base = stripBundleSuffix(rawName);
      if (base) {
        declaredSet.add(base);
        const key = `${rawName}\u0000${base}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          suffixedPairs.push({ from: rawName, to: base });
          rawSuffixCandidates.add(rawName);
          baseNameCandidates.add(base);
        }
      } else {
        declaredSet.add(rawName);
      }
    }

    const { startAnchors, endAnchors } = pickBoundaryAnchors(aSlice, 3);
    candidateSpans.push({
      refStart: aStart,
      refEnd: aEnd,
      imports,
      startAnchors,
      endAnchors,
      declaredSymbols: [...declaredSet],
      suffixedPairs,
    });
  }

  if (candidateSpans.length === 0) return [];

  const refOffCounts = countIdentifiers(
    refOfficialLines,
    refDeletedMask,
    rawSuffixCandidates,
  );
  const cnTargetNames = new Set([
    ...rawSuffixCandidates,
    ...baseNameCandidates,
  ]);
  const refCnCounts = countIdentifiers(refCnLines, cnImportMask, cnTargetNames);

  return candidateSpans.map((span) => {
    const suffixedRewrites = span.suffixedPairs.filter(({ from, to }) => {
      const offCount = refOffCounts.get(from) ?? 0;
      if (offCount === 0) return false;
      const cnFromCount = refCnCounts.get(from) ?? 0;
      const cnToCount = refCnCounts.get(to) ?? 0;
      return cnToCount > 0 && cnFromCount < offCount;
    });
    return {
      refStart: span.refStart,
      refEnd: span.refEnd,
      imports: span.imports,
      startAnchors: span.startAnchors,
      endAnchors: span.endAnchors,
      declaredSymbols: span.declaredSymbols,
      suffixedRewrites,
    };
  });
}
