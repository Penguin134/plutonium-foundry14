import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import {
  splitLines,
  alignLines,
  extractEqualGapPairs,
  buildDictionaries,
  extractInsertedBlocks,
  extractCjkReplacementBlocks,
  discoverExternalizedSpans,
  parseTopLevelSymbols,
  stripBundleSuffix,
} from "./lib/align.mjs";

const traverse = typeof _traverse === "function" ? _traverse : _traverse.default;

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

const SKIP_AST_KEYS = new Set([
  "type",
  "loc",
  "start",
  "end",
  "range",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "comments",
  "tokens",
  "extra",
]);

const UNTRANSLATABLE_CALL_NAMES = new Set([
  "require",
  "querySelector",
  "querySelectorAll",
  "getElementById",
  "getElementsByClassName",
  "getElementsByTagName",
  "addEventListener",
  "removeEventListener",
  "getAttribute",
  "setAttribute",
  "hasAttribute",
  "removeAttribute",
  "createElement",
  "closest",
  "matches",
  "get",
  "set",
  "has",
  "delete",
  "includes",
  "startsWith",
  "endsWith",
  "indexOf",
  "lastIndexOf",
  "split",
  "replace",
  "replaceAll",
  "match",
  "matchAll",
  "getFlag",
  "setFlag",
  "unsetFlag",
  "on",
  "once",
  "off",
  "call",
  "callAll",
  "register",
  "registerMenu",
]);

const LOCAL_DECL_LINE_RE =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+function\*?|function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)\b/;
const LOCAL_DUPLICATE_WINDOW = 20;

function resetDir(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
  fs.mkdirSync(dirPath, { recursive: true });
}

function isRelativeSpecifier(spec) {
  return (
    typeof spec === "string" &&
    (spec.startsWith("./") || spec.startsWith("../"))
  );
}

function isSubPath(parentDir, candidatePath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveRelativeModule(baseDir, spec) {
  const target0 = path.resolve(baseDir, spec);
  const candidates = [target0, `${target0}.js`, `${target0}.mjs`];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function listFilesRecursive(rootDir, currentDir = rootDir) {
  const results = [];
  if (!fs.existsSync(currentDir)) return results;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(rootDir, fullPath));
    } else if (entry.isFile()) {
      results.push(path.relative(rootDir, fullPath));
    }
  }
  return results;
}

function extractImportSpecifiersFromStatement(stmt) {
  const specs = [];
  const re = /\b(?:from\s+|import\s+)(["'])([^"']+)\1/g;
  let m;
  while ((m = re.exec(stmt)) !== null) {
    specs.push(m[2]);
  }
  return specs;
}

function loadOverrides(overridesPath) {
  const empty = { spanOverrides: {}, codeChanges: [], skipImports: [] };
  if (!overridesPath || !fs.existsSync(overridesPath)) return empty;
  const raw = JSON.parse(fs.readFileSync(overridesPath, "utf8"));
  return {
    spanOverrides: raw.spanOverrides ?? {},
    codeChanges: Array.isArray(raw.codeChanges) ? raw.codeChanges : [],
    skipImports: Array.isArray(raw.skipImports) ? raw.skipImports : [],
  };
}

function buildProjection(anchors, refLen, newLen) {
  function findPrevAnchor(refLine) {
    let lo = 0;
    let hi = anchors.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid][0] < refLine) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? anchors[lo - 1] : [-1, -1];
  }

  function findNextAnchor(refLine) {
    let lo = 0;
    let hi = anchors.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid][0] < refLine) lo = mid + 1;
      else hi = mid;
    }
    return lo < anchors.length ? anchors[lo] : [refLen, newLen];
  }

  return {
    projectRange(refStart, refEnd) {
      const [refLo, newLoAnchor] = findPrevAnchor(refStart);
      const [refHi, newHiAnchor] = findNextAnchor(refEnd);
      const newLo = newLoAnchor + 1;
      const newHi = newHiAnchor;
      const approxStart = Math.max(
        newLo,
        Math.min(newHi, newLo + (refStart - (refLo + 1))),
      );
      const approxEnd = Math.max(
        approxStart,
        Math.min(newHi, newHi - (refHi - refEnd)),
      );
      return { refLo, refHi, newLo, newHi, approxStart, approxEnd };
    },
    projectLine(refLine) {
      const prev = findPrevAnchor(refLine);
      const next = findNextAnchor(refLine);
      if (next[0] === refLine) return next[1];
      const refSpan = next[0] - prev[0];
      const newSpan = next[1] - prev[1];
      if (refSpan <= 0) return Math.max(0, Math.min(newLen, prev[1] + 1));
      if (refSpan === newSpan) return prev[1] + (refLine - prev[0]);
      const ratio = (refLine - prev[0]) / refSpan;
      return Math.max(
        0,
        Math.min(newLen, Math.round(prev[1] + ratio * newSpan)),
      );
    },
  };
}

const ESBUILD_SUFFIX_TOKEN_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\$(?:\d+|[a-z])\b/g;

function normalizeEsbuildSuffixes(line) {
  return line.trim().replace(ESBUILD_SUFFIX_TOKEN_RE, "$1");
}

function findSequenceStart(
  lines,
  anchorLines,
  lo,
  hi,
  preferred,
  normalize = (s) => s.trim(),
) {
  if (anchorLines.length === 0) return -1;
  const maxLo = Math.max(0, lo);
  const maxHi = Math.min(lines.length, hi);
  const normAnchors = anchorLines.map(normalize);

  for (let len = normAnchors.length; len >= 1; len -= 1) {
    const seq = normAnchors.slice(0, len);
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = maxLo; i < maxHi; i += 1) {
      if (normalize(lines[i]) !== seq[0]) continue;
      let j = i + 1;
      let k = 1;
      while (k < seq.length && j < maxHi) {
        const normLine = normalize(lines[j]);
        if (normLine.length === 0) {
          j += 1;
          continue;
        }
        if (normLine !== seq[k]) break;
        k += 1;
        j += 1;
      }
      if (k === seq.length) {
        const dist = Math.abs(i - preferred);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }
    if (bestIdx !== -1) return bestIdx;
  }
  return -1;
}

function findSequenceEnd(
  lines,
  anchorLines,
  lo,
  hi,
  preferred,
  normalize = (s) => s.trim(),
) {
  if (anchorLines.length === 0) return -1;
  const maxLo = Math.max(0, lo);
  const maxHi = Math.min(lines.length, hi);
  const normAnchors = anchorLines.map(normalize);

  for (let len = normAnchors.length; len >= 1; len -= 1) {
    const seq = normAnchors.slice(normAnchors.length - len);
    let bestEnd = -1;
    let bestDist = Infinity;

    for (let i = maxLo; i < maxHi; i += 1) {
      if (normalize(lines[i]) !== seq[seq.length - 1]) continue;
      let j = i - 1;
      let k = seq.length - 2;
      while (k >= 0 && j >= maxLo) {
        const normLine = normalize(lines[j]);
        if (normLine.length === 0) {
          j -= 1;
          continue;
        }
        if (normLine !== seq[k]) break;
        k -= 1;
        j -= 1;
      }
      if (k < 0) {
        const endExclusive = i + 1;
        const dist = Math.abs(endExclusive - preferred);
        if (dist < bestDist) {
          bestDist = dist;
          bestEnd = endExclusive;
        }
      }
    }
    if (bestEnd !== -1) return bestEnd;
  }
  return -1;
}

function findSpanOverride(span, spanOverrides) {
  if (Object.prototype.hasOwnProperty.call(spanOverrides, String(span.refStart))) {
    return spanOverrides[String(span.refStart)];
  }
  for (const stmt of span.imports) {
    for (const spec of extractImportSpecifiersFromStatement(stmt)) {
      if (Object.prototype.hasOwnProperty.call(spanOverrides, spec)) {
        return spanOverrides[spec];
      }
    }
  }
  return null;
}

function isSpanSkipped(span, skipSet) {
  if (skipSet.size === 0) return false;
  return span.imports.every((stmt) => {
    const trimmed = stmt.trim();
    if (skipSet.has(trimmed)) return true;
    const specs = extractImportSpecifiersFromStatement(stmt);
    return specs.length > 0 && specs.every((spec) => skipSet.has(spec));
  });
}

function applyRangeEdits(source, edits) {
  if (edits.length === 0) return source;
  const sorted = edits.slice().sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  let lastStart = Infinity;
  for (const edit of sorted) {
    if (edit.end > lastStart) continue;
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
    lastStart = edit.start;
  }
  return out;
}

function extractErasedAliasRewrites(line) {
  const rewrites = [];
  let ast;
  try {
    ast = parse(line, PARSE_OPTS);
  } catch {
    return rewrites;
  }
  for (const node of ast.program.body) {
    if (node.type !== "VariableDeclaration") continue;
    for (const dec of node.declarations) {
      if (dec.id?.type !== "ObjectPattern") continue;
      for (const prop of dec.id.properties) {
        if (
          prop.type !== "ObjectProperty" ||
          prop.computed ||
          prop.key?.type !== "Identifier" ||
          prop.value?.type !== "Identifier"
        ) {
          continue;
        }
        const from = prop.value.name;
        const to = prop.key.name;
        if (from !== to && stripBundleSuffix(from) === to) {
          rewrites.push({ from, to });
        }
      }
    }
  }
  return rewrites;
}

function applySuffixedRewritesAst(source, rewriteMap) {
  if (rewriteMap.size === 0) return { code: source, count: 0 };
  const ast = parse(source, PARSE_OPTS);
  const edits = [];

  traverse(ast, {
    Identifier(nodePath) {
      const name = nodePath.node.name;
      const replacement = rewriteMap.get(name);
      if (!replacement || replacement === name) return;

      const parent = nodePath.parent;
      const key = nodePath.key;
      if (parent.type === "MemberExpression" && key === "property" && !parent.computed) {
        return;
      }
      if (
        (parent.type === "ObjectProperty" ||
          parent.type === "ObjectMethod" ||
          parent.type === "ClassProperty" ||
          parent.type === "ClassMethod") &&
        key === "key" &&
        !parent.computed
      ) {
        return;
      }
      if (
        (parent.type === "LabeledStatement" ||
          parent.type === "BreakStatement" ||
          parent.type === "ContinueStatement") &&
        key === "label"
      ) {
        return;
      }
      if (
        parent.type === "ImportSpecifier" ||
        parent.type === "ImportDefaultSpecifier" ||
        parent.type === "ImportNamespaceSpecifier"
      ) {
        return;
      }
      // Do not rewrite identifiers bound by an existing local declaration in scope.
      if (nodePath.scope.getBinding(name)) return;

      if (
        typeof nodePath.node.start === "number" &&
        typeof nodePath.node.end === "number"
      ) {
        edits.push({
          start: nodePath.node.start,
          end: nodePath.node.end,
          replacement,
        });
      }
    },
  });

  return {
    code: applyRangeEdits(source, edits),
    count: edits.length,
  };
}

function encodeStringForQuote(value, quote) {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "\\") out += "\\\\";
    else if (ch === quote) out += `\\${quote}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return `${quote}${out}${quote}`;
}

function isInsideUntranslatableCall(nodePath) {
  const parent = nodePath.parent;
  if (
    (parent.type !== "CallExpression" &&
      parent.type !== "OptionalCallExpression") ||
    nodePath.listKey !== "arguments"
  ) {
    return false;
  }
  const callee = parent.callee;
  if (callee.type === "Identifier" && UNTRANSLATABLE_CALL_NAMES.has(callee.name)) {
    return true;
  }
  if (
    (callee.type === "MemberExpression" ||
      callee.type === "OptionalMemberExpression") &&
    !callee.computed &&
    callee.property?.type === "Identifier"
  ) {
    if (UNTRANSLATABLE_CALL_NAMES.has(callee.property.name)) return true;
    if (
      (callee.object?.type === "MemberExpression" ||
        callee.object?.type === "OptionalMemberExpression") &&
      !callee.object.computed &&
      callee.object.property?.name === "classList"
    ) {
      return true;
    }
  }
  return false;
}

function applyStringFallbackAst(source, stringDict) {
  if (stringDict.size === 0) return { code: source, count: 0 };
  const ast = parse(source, PARSE_OPTS);
  const edits = [];

  traverse(ast, {
    StringLiteral(nodePath) {
      const value = nodePath.node.value;
      const translated = stringDict.get(value);
      if (!translated || translated === value) return;

      const parent = nodePath.parent;
      const key = nodePath.key;
      if (
        parent.type === "ImportDeclaration" ||
        parent.type === "ExportNamedDeclaration" ||
        parent.type === "ExportAllDeclaration"
      ) {
        return;
      }
      if (
        (parent.type === "ObjectProperty" ||
          parent.type === "ObjectMethod" ||
          parent.type === "ClassProperty" ||
          parent.type === "ClassMethod") &&
        key === "key" &&
        !parent.computed
      ) {
        return;
      }
      if (parent.type === "MemberExpression" && key === "property") {
        return;
      }
      if (parent.type === "BinaryExpression") {
        return;
      }
      if (parent.type === "SwitchCase" && key === "test") {
        return;
      }
      if (isInsideUntranslatableCall(nodePath)) {
        return;
      }

      const raw = nodePath.node.extra?.raw ?? "";
      const quote = raw.startsWith("'") ? "'" : '"';
      if (
        typeof nodePath.node.start === "number" &&
        typeof nodePath.node.end === "number"
      ) {
        edits.push({
          start: nodePath.node.start,
          end: nodePath.node.end,
          replacement: encodeStringForQuote(translated, quote),
        });
      }
    },
  });

  return {
    code: applyRangeEdits(source, edits),
    count: edits.length,
  };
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

function collectTopLevelDeclarations(ast, outSet) {
  for (const rawNode of ast.program.body) {
    const node =
      rawNode.type === "ExportNamedDeclaration" && rawNode.declaration
        ? rawNode.declaration
        : rawNode;
    if (node.type === "VariableDeclaration") {
      for (const dec of node.declarations) addPatternNames(dec.id, outSet);
    } else if (
      (node.type === "FunctionDeclaration" ||
        node.type === "ClassDeclaration") &&
      node.id?.name
    ) {
      outSet.add(node.id.name);
    }
  }
}

function isGlobalRootIdentifier(node) {
  return (
    node?.type === "Identifier" &&
    (node.name === "globalThis" || node.name === "window")
  );
}

function getStaticMemberName(memberExpr) {
  if (!memberExpr.computed && memberExpr.property?.type === "Identifier") {
    return memberExpr.property.name;
  }
  if (memberExpr.computed && memberExpr.property?.type === "StringLiteral") {
    return memberExpr.property.value;
  }
  return null;
}

function collectGlobalWrites(ast, outSet) {
  const stack = [ast.program];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;

    if (
      node.type === "AssignmentExpression" &&
      node.left?.type === "MemberExpression" &&
      isGlobalRootIdentifier(node.left.object)
    ) {
      const propName = getStaticMemberName(node.left);
      if (propName) outSet.add(propName);
    } else if (
      node.type === "CallExpression" &&
      node.callee?.type === "MemberExpression" &&
      node.callee.object?.type === "Identifier" &&
      node.callee.object.name === "Object" &&
      getStaticMemberName(node.callee) === "defineProperty" &&
      node.arguments?.length >= 2 &&
      isGlobalRootIdentifier(node.arguments[0]) &&
      node.arguments[1]?.type === "StringLiteral"
    ) {
      outSet.add(node.arguments[1].value);
    }

    for (const key of Object.keys(node)) {
      if (SKIP_AST_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i -= 1) {
          const item = value[i];
          if (item && typeof item === "object" && typeof item.type === "string") {
            stack.push(item);
          }
        }
      } else if (
        value &&
        typeof value === "object" &&
        typeof value.type === "string"
      ) {
        stack.push(value);
      }
    }
  }
}

function createModuleParser() {
  const cache = new Map();
  return function parseCached(filePath) {
    const absPath = path.resolve(filePath);
    if (cache.has(absPath)) return cache.get(absPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      const info = { absPath, exists: false, ast: null };
      cache.set(absPath, info);
      return info;
    }
    try {
      const source = fs.readFileSync(absPath, "utf8");
      const ast = parse(source, PARSE_OPTS);
      const info = { absPath, exists: true, ast };
      cache.set(absPath, info);
      return info;
    } catch {
      const info = { absPath, exists: true, ast: null };
      cache.set(absPath, info);
      return info;
    }
  };
}

function createExportCollector(parseCached) {
  const cache = new Map();
  return function getStaticExports(absPath, visiting = new Set()) {
    const key = path.resolve(absPath);
    if (cache.has(key)) return cache.get(key);
    if (visiting.has(key)) return new Set();

    const mod = parseCached(key);
    if (!mod.exists || !mod.ast) return new Set();

    visiting.add(key);
    const exports = new Set();
    const baseDir = path.dirname(key);

    for (const node of mod.ast.program.body) {
      if (node.type === "ExportNamedDeclaration") {
        if (node.declaration) {
          const decl = node.declaration;
          if (decl.type === "VariableDeclaration") {
            for (const dec of decl.declarations) addPatternNames(dec.id, exports);
          } else if (decl.id?.name) {
            exports.add(decl.id.name);
          }
        }
        for (const spec of node.specifiers) {
          if (
            spec.type === "ExportSpecifier" ||
            spec.type === "ExportNamespaceSpecifier"
          ) {
            exports.add(spec.exported.name ?? spec.exported.value);
          }
        }
      } else if (node.type === "ExportDefaultDeclaration") {
        exports.add("default");
      } else if (node.type === "ExportAllDeclaration") {
        const sourceSpec = node.source?.value;
        if (isRelativeSpecifier(sourceSpec)) {
          const resolved = resolveRelativeModule(baseDir, sourceSpec);
          if (resolved) {
            for (const name of getStaticExports(resolved, visiting)) {
              if (name !== "default") exports.add(name);
            }
          }
        }
      }
    }

    visiting.delete(key);
    if (visiting.size === 0) cache.set(key, exports);
    return exports;
  };
}

function collectSideEffectProvided(bundleDir, bundleAst, parseCached) {
  const provided = new Set();
  const visitedGlobals = new Set();
  const visitedTopLevel = new Set();
  const queue = [];

  for (const node of bundleAst.program.body) {
    if (node.type !== "ImportDeclaration" || node.specifiers.length !== 0) {
      continue;
    }
    const spec = node.source.value;
    if (!isRelativeSpecifier(spec)) continue;
    const resolved = resolveRelativeModule(bundleDir, spec);
    if (resolved) queue.push({ filePath: resolved, includeTopLevel: true });
  }

  while (queue.length > 0) {
    const { filePath, includeTopLevel } = queue.shift();
    const absPath = path.resolve(filePath);
    const needGlobals = !visitedGlobals.has(absPath);
    const needTop = includeTopLevel && !visitedTopLevel.has(absPath);
    if (!needGlobals && !needTop) continue;

    const mod = parseCached(absPath);
    if (!mod.exists || !mod.ast) continue;

    if (needTop) {
      visitedTopLevel.add(absPath);
      collectTopLevelDeclarations(mod.ast, provided);
    }
    if (needGlobals) {
      visitedGlobals.add(absPath);
      collectGlobalWrites(mod.ast, provided);
    }

    const modDir = path.dirname(absPath);
    for (const node of mod.ast.program.body) {
      if (
        node.type === "ImportDeclaration" ||
        node.type === "ExportAllDeclaration" ||
        (node.type === "ExportNamedDeclaration" && node.source)
      ) {
        const spec = node.source?.value;
        if (!isRelativeSpecifier(spec)) continue;
        const resolved = resolveRelativeModule(modDir, spec);
        if (!resolved) continue;
        const isSideEffect =
          node.type === "ImportDeclaration" && node.specifiers.length === 0;
        if (needTop && isSideEffect) {
          queue.push({ filePath: resolved, includeTopLevel: true });
        } else if (needGlobals) {
          queue.push({ filePath: resolved, includeTopLevel: false });
        }
      }
    }
  }

  return provided;
}

function autoAugmentNamedImports(source, bundleDir) {
  const ast = parse(source, PARSE_OPTS);
  const unresolved = new Set();
  traverse(ast, {
    ReferencedIdentifier(nodePath) {
      const name = nodePath.node.name;
      if (!nodePath.scope.getBinding(name)) unresolved.add(name);
    },
  });
  if (unresolved.size === 0) return { code: source, added: [] };

  const parseCached = createModuleParser();
  const getStaticExports = createExportCollector(parseCached);
  const sideEffectProvided = collectSideEffectProvided(
    bundleDir,
    ast,
    parseCached,
  );

  const missingNames = [...unresolved].filter(
    (name) => !sideEffectProvided.has(name),
  );
  if (missingNames.length === 0) return { code: source, added: [] };

  const localImports = [];
  for (const node of ast.program.body) {
    if (node.type !== "ImportDeclaration") continue;
    const spec = node.source.value;
    if (!isRelativeSpecifier(spec)) continue;
    const resolved = resolveRelativeModule(bundleDir, spec);
    if (!resolved) continue;
    const hasNamed = node.specifiers.some((s) => s.type === "ImportSpecifier");
    const hasDefault = node.specifiers.some(
      (s) => s.type === "ImportDefaultSpecifier",
    );
    const hasNamespace = node.specifiers.some(
      (s) => s.type === "ImportNamespaceSpecifier",
    );
    if (hasNamespace) continue;
    localImports.push({
      node,
      spec,
      resolved,
      hasNamed,
      hasDefault,
      exports: getStaticExports(resolved),
    });
  }

  // Prefer augmenting declarations that already carry named specifiers, then default, then side-effect.
  localImports.sort((a, b) => {
    const rank = (item) => (item.hasNamed ? 0 : item.hasDefault ? 1 : 2);
    return rank(a) - rank(b);
  });

  const additionsByNode = new Map();
  const added = [];
  for (const name of missingNames.sort()) {
    const match = localImports.find((item) => item.exports.has(name));
    if (!match) continue;
    let list = additionsByNode.get(match.node);
    if (!list) {
      list = [];
      additionsByNode.set(match.node, list);
    }
    list.push(name);
    added.push(name);
  }

  if (additionsByNode.size === 0) return { code: source, added: [] };

  const edits = [];
  for (const [node, newNames] of additionsByNode) {
    const rawStmt = source.slice(node.start, node.end);
    const quote = rawStmt.includes(`'${node.source.value}'`) ? "'" : '"';
    const semi = rawStmt.trimEnd().endsWith(";") ? ";" : "";

    const defaultSpec = node.specifiers.find(
      (s) => s.type === "ImportDefaultSpecifier",
    );
    const namedSpecs = node.specifiers
      .filter((s) => s.type === "ImportSpecifier")
      .map((s) => source.slice(s.start, s.end).trim());
    const allNamed = [...new Set([...namedSpecs, ...newNames])].sort();

    let replacement;
    if (defaultSpec) {
      replacement = `import ${defaultSpec.local.name}, {${allNamed.join(", ")}} from ${quote}${node.source.value}${quote}${semi}`;
    } else {
      replacement = `import {${allNamed.join(", ")}} from ${quote}${node.source.value}${quote}${semi}`;
    }
    edits.push({ start: node.start, end: node.end, replacement });
  }

  return {
    code: applyRangeEdits(source, edits),
    added,
  };
}

function findNearestNonEmptyIndex(lines, startIdx, step, deletedMask) {
  for (let i = startIdx; i >= 0 && i < lines.length; i += step) {
    if (deletedMask && deletedMask[i]) continue;
    if (lines[i].trim().length > 0) return i;
  }
  return -1;
}

function mergeModuleManifest(refCnManifestPath, officialManifestPath, destPath) {
  const manifest = JSON.parse(fs.readFileSync(refCnManifestPath, "utf8"));
  if (fs.existsSync(officialManifestPath)) {
    const officialManifest = JSON.parse(
      fs.readFileSync(officialManifestPath, "utf8"),
    );
    if (officialManifest.compatibility) {
      manifest.compatibility = structuredClone(officialManifest.compatibility);
    }
    if (Array.isArray(officialManifest.relationships?.systems)) {
      if (!manifest.relationships || typeof manifest.relationships !== "object") {
        manifest.relationships = {};
      }
      if (!Array.isArray(manifest.relationships.systems)) {
        manifest.relationships.systems = [];
      }
      for (const officialSys of officialManifest.relationships.systems) {
        const existing = manifest.relationships.systems.find(
          (s) => s?.id === officialSys?.id,
        );
        if (existing) {
          if (officialSys.compatibility !== undefined) {
            existing.compatibility = structuredClone(officialSys.compatibility);
          }
        } else {
          manifest.relationships.systems.push(structuredClone(officialSys));
        }
      }
    }
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, `${JSON.stringify(manifest, null, "\t")}\n`, "utf8");
}

function readJsonObjectSafe(filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function isMirrorStrictlyNewer(mirrorDir, refCnDir) {
  if (!mirrorDir) return false;
  const mirrorBestiary = readJsonObjectSafe(
    path.join(mirrorDir, "data", "bestiary", "index.json"),
  );
  const refCnBestiary = readJsonObjectSafe(
    path.join(refCnDir, "data", "bestiary", "index.json"),
  );
  if (mirrorBestiary && refCnBestiary) {
    return Object.keys(mirrorBestiary).length > Object.keys(refCnBestiary).length;
  }
  const mirrorDataCount = listFilesRecursive(path.join(mirrorDir, "data")).length;
  const refCnDataCount = listFilesRecursive(path.join(refCnDir, "data")).length;
  return mirrorDataCount > refCnDataCount;
}

function mergeOfficialDataIndexes(officialDir, outDir) {
  const officialDataDir = path.join(officialDir, "data");
  const outDataDir = path.join(outDir, "data");
  if (!fs.existsSync(officialDataDir) || !fs.existsSync(outDataDir)) return;

  for (const rel of listFilesRecursive(officialDataDir)) {
    if (path.basename(rel) !== "index.json") continue;
    const officialIndex = readJsonObjectSafe(path.join(officialDataDir, rel));
    if (!officialIndex) continue;

    const outIndexPath = path.join(outDataDir, rel);
    const currentIndex = readJsonObjectSafe(outIndexPath);
    if (!currentIndex) continue;

    const merged = { ...officialIndex };
    const indexDir = path.dirname(outIndexPath);
    for (const [key, val] of Object.entries(currentIndex)) {
      if (typeof val === "string") {
        const targetPath = path.join(indexDir, val);
        if (!fs.existsSync(targetPath)) continue;
      }
      merged[key] = val;
    }

    const prevKeys = Object.keys(currentIndex);
    const mergedKeys = Object.keys(merged);
    const changed =
      prevKeys.length !== mergedKeys.length ||
      mergedKeys.some((k) => currentIndex[k] !== merged[k]);
    if (changed) {
      fs.writeFileSync(
        outIndexPath,
        `${JSON.stringify(merged, null, "\t")}\n`,
        "utf8",
      );
    }
  }
}

function assembleModuleFiles({ officialDir, refCnDir, mirrorDir, outDir }) {
  resetDir(outDir);
  fs.cpSync(officialDir, outDir, { recursive: true, force: true });

  const mirrorIsNewer = isMirrorStrictlyNewer(mirrorDir, refCnDir);
  const refCn5etDir = path.join(refCnDir, "js", "5et");
  const out5etDir = path.join(outDir, "js", "5et");
  const mirrorJsDir = mirrorDir ? path.join(mirrorDir, "js") : null;
  const outDataDir = path.join(outDir, "data");
  const refCnDataDir = path.join(refCnDir, "data");
  const mirrorDataDir = mirrorDir ? path.join(mirrorDir, "data") : null;

  const applyRefCn5et = () => {
    if (fs.existsSync(refCn5etDir)) {
      fs.cpSync(refCn5etDir, out5etDir, { recursive: true, force: true });
    }
  };
  const applyMirrorJs = () => {
    if (mirrorJsDir && fs.existsSync(mirrorJsDir) && fs.existsSync(out5etDir)) {
      for (const rel of listFilesRecursive(mirrorJsDir)) {
        if (!rel.endsWith(".js") && !rel.endsWith(".mjs")) continue;
        const destPath = path.join(out5etDir, rel);
        if (fs.existsSync(destPath)) {
          fs.copyFileSync(path.join(mirrorJsDir, rel), destPath);
        }
      }
    }
  };
  const applyRefCnData = () => {
    if (fs.existsSync(refCnDataDir)) {
      fs.cpSync(refCnDataDir, outDataDir, { recursive: true, force: true });
    }
  };
  const applyMirrorData = () => {
    if (mirrorDataDir && fs.existsSync(mirrorDataDir)) {
      fs.cpSync(mirrorDataDir, outDataDir, { recursive: true, force: true });
    }
  };

  // Overlay strictly-newer mirror on top of refCn; otherwise keep newer/equal refCn on top.
  if (mirrorIsNewer) {
    applyRefCn5et();
    applyMirrorJs();
    applyRefCnData();
    applyMirrorData();
  } else {
    applyMirrorJs();
    applyRefCn5et();
    applyMirrorData();
    applyRefCnData();
  }

  // Ensure older CN/mirror data/**/index.json files never hide brand-new official data files.
  mergeOfficialDataIndexes(officialDir, outDir);

  // Guard CN render.js token lookup against official-only English entries lacking ENG_name.
  const outRenderPath = path.join(out5etDir, "render.js");
  if (fs.existsSync(outRenderPath)) {
    const renderText = fs.readFileSync(outRenderPath, "utf8");
    const patchedRender = renderText.replaceAll(
      "Parser.nameToTokenName(ent.ENG_name,",
      "Parser.nameToTokenName(ent.ENG_name || ent.name,",
    );
    if (patchedRender !== renderText) {
      fs.writeFileSync(outRenderPath, patchedRender, "utf8");
    }
  }

  // Copy CN metadata directories/files from refCnDir when present.
  const copyTargets = [
    "lang",
    path.join("shared", "SharedConsts.js"),
    "template",
    "node",
    "package.json",
    "search",
  ];
  for (const rel of copyTargets) {
    const src = path.join(refCnDir, rel);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(src, dest, { recursive: true, force: true });
  }

  const refCnManifestPath = path.join(refCnDir, "module.json");
  const officialManifestPath = path.join(officialDir, "module.json");
  if (fs.existsSync(refCnManifestPath)) {
    mergeModuleManifest(
      refCnManifestPath,
      officialManifestPath,
      path.join(outDir, "module.json"),
    );
  }
}

function countSearchIndexEntries(data) {
  if (Array.isArray(data)) return data.length;
  if (data !== null && typeof data === "object") {
    return Array.isArray(data.x) ? data.x.length : Object.keys(data).length;
  }
  return 0;
}

function unlinkNodeModulesLink(linkPath) {
  let stat;
  try {
    stat = fs.lstatSync(linkPath);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) {
    fs.unlinkSync(linkPath);
  } else {
    fs.rmSync(linkPath, { recursive: true, force: true });
  }
}

/**
 * Regenerates `search/index-foundry.json` inside an isolated staging directory
 * outside `moduleDir` using cached `5etools-utils` + `commander` dependencies.
 * Guarantees `moduleDir/node_modules` never exists.
 * @param {{ moduleDir: string, cacheDir: string }} options
 * @returns {Promise<{ ok: boolean, entryCount: number }>}
 */
export async function regenerateSearchIndexIsolated({ moduleDir, cacheDir }) {
  const absModuleDir = path.resolve(moduleDir);
  const absCacheDir = path.resolve(cacheDir);
  const generatorSrc = path.join(absModuleDir, "node", "generate-search-index.js");
  if (!fs.existsSync(generatorSrc)) {
    throw new Error(`Search index generator not found: "${generatorSrc}"`);
  }

  const toolsDir = path.join(absCacheDir, "search-index-tools");
  const toolsNodeModules = path.join(toolsDir, "node_modules");
  const hasUtils = fs.existsSync(path.join(toolsNodeModules, "5etools-utils"));
  const hasCommander = fs.existsSync(path.join(toolsNodeModules, "commander"));

  if (!hasUtils || !hasCommander) {
    fs.mkdirSync(toolsDir, { recursive: true });
    const toolsPkgPath = path.join(toolsDir, "package.json");
    if (!fs.existsSync(toolsPkgPath)) {
      fs.writeFileSync(
        toolsPkgPath,
        `${JSON.stringify({ name: "search-index-tools", private: true }, null, 2)}\n`,
        "utf8",
      );
    }
    try {
      if (process.platform === "win32") {
        execFileSync(
          "cmd.exe",
          ["/d", "/s", "/c", "npm install --no-audit --no-fund 5etools-utils commander"],
          {
            cwd: toolsDir,
            stdio: "pipe",
            encoding: "utf8",
          },
        );
      } else {
        execFileSync(
          "npm",
          ["install", "--no-audit", "--no-fund", "5etools-utils", "commander"],
          {
            cwd: toolsDir,
            stdio: "pipe",
            encoding: "utf8",
          },
        );
      }
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : "";
      const detail = stderr || (err instanceof Error ? err.message : String(err));
      throw new Error(`npm install (search-index-tools) failed: ${detail}`, {
        cause: err,
      });
    }
  }

  const stagingDir = path.join(absCacheDir, "search-index-run");
  if (isSubPath(absModuleDir, stagingDir)) {
    throw new Error(
      `Isolated search-index staging dir must be outside moduleDir: "${stagingDir}"`,
    );
  }

  const stagingNodeModules = path.join(stagingDir, "node_modules");
  resetDir(stagingDir);

  try {
    for (const rel of ["data", path.join("js", "5et"), "node", "package.json"]) {
      const src = path.join(absModuleDir, rel);
      if (fs.existsSync(src)) {
        fs.cpSync(src, path.join(stagingDir, rel), {
          recursive: true,
          force: true,
        });
      }
    }
    fs.mkdirSync(path.join(stagingDir, "search"), { recursive: true });

    fs.symlinkSync(
      toolsNodeModules,
      stagingNodeModules,
      process.platform === "win32" ? "junction" : "dir",
    );

    try {
      execFileSync(
        process.execPath,
        [path.join("node", "generate-search-index.js")],
        {
          cwd: stagingDir,
          stdio: "pipe",
          encoding: "utf8",
        },
      );
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : "";
      const detail = stderr || (err instanceof Error ? err.message : String(err));
      throw new Error(`node/generate-search-index.js failed: ${detail}`, {
        cause: err,
      });
    }

    const generatedPath = path.join(stagingDir, "search", "index-foundry.json");
    if (!fs.existsSync(generatedPath)) {
      throw new Error(
        `generate-search-index.js did not produce "${generatedPath}"`,
      );
    }

    const rawJson = fs.readFileSync(generatedPath, "utf8");
    const parsed = JSON.parse(rawJson);
    let normalized = false;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Array.isArray(parsed.x)
    ) {
      for (const entry of parsed.x) {
        if (entry && typeof entry === "object" && typeof entry.m === "string") {
          const nextM = entry.m.replace(/^\/?img\//, "");
          if (nextM !== entry.m) {
            entry.m = nextM;
            normalized = true;
          }
        }
      }
    }
    const entryCount = countSearchIndexEntries(parsed);

    const outIndexPath = path.join(absModuleDir, "search", "index-foundry.json");
    fs.mkdirSync(path.dirname(outIndexPath), { recursive: true });
    fs.writeFileSync(
      outIndexPath,
      normalized ? JSON.stringify(parsed) : rawJson,
      "utf8",
    );

    return { ok: entryCount > 0, entryCount };
  } finally {
    try {
      unlinkNodeModulesLink(stagingNodeModules);
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
    if (fs.existsSync(path.join(absModuleDir, "node_modules"))) {
      throw new Error(
        `Unexpected node_modules leaked inside moduleDir: "${absModuleDir}"`,
      );
    }
  }
}

/**
 * Ports an official Plutonium release using diff-inferred externalized spans,
 * inserted helper blocks, translation dictionaries, AST-safe rewrites, and import auto-augmentation.
 * @param {{
 *   officialDir: string,
 *   refOfficialDir: string,
 *   refCnDir: string,
 *   mirrorDir?: string,
 *   outDir: string,
 *   cacheDir?: string,
 *   overridesPath?: string,
 *   regenerateSearchIndex?: boolean,
 * }} options
 * @returns {Promise<{
 *   externalizedSpansMatched: number,
 *   externalizedSpansTotal: number,
 *   suffixedRewritesApplied: number,
 *   insertedBlocksApplied: number,
 *   cjkBlocksApplied: number,
 *   lineTranslationsApplied: number,
 *   codeChangesApplied: number,
 *   stringFallbackApplied: number,
 *   autoAugmentedImports: string[],
 *   searchIndexEntries: number | null,
 * }>}
 */
export async function portOfficial({
  officialDir,
  refOfficialDir,
  refCnDir,
  mirrorDir,
  outDir,
  cacheDir = ".cache",
  overridesPath,
  regenerateSearchIndex = true,
}) {
  const absOfficialDir = path.resolve(officialDir);
  const absRefOfficialDir = path.resolve(refOfficialDir);
  const absRefCnDir = path.resolve(refCnDir);
  const absMirrorDir = mirrorDir ? path.resolve(mirrorDir) : undefined;
  const absOutDir = path.resolve(outDir);
  const absCacheDir = path.resolve(cacheDir);

  const overrides = loadOverrides(overridesPath);
  const skipSet = new Set(overrides.skipImports);

  const refOffLines = splitLines(
    fs.readFileSync(path.join(absRefOfficialDir, "js", "Bundle.js"), "utf8"),
  );
  const refCnLines = splitLines(
    fs.readFileSync(path.join(absRefCnDir, "js", "Bundle.js"), "utf8"),
  );
  const newOffLines = splitLines(
    fs.readFileSync(path.join(absOfficialDir, "js", "Bundle.js"), "utf8"),
  );

  // Align refOfficial <-> refCn and refOfficial <-> newOfficial.
  const alignRefToCn = alignLines(refOffLines, refCnLines);
  const alignRefToNew = alignLines(refOffLines, newOffLines);
  const projection = buildProjection(
    alignRefToNew.anchors,
    refOffLines.length,
    newOffLines.length,
  );

  // Extract dictionaries and inserted blocks from refOfficial <-> refCn.
  const equalGapPairs = extractEqualGapPairs(
    refOffLines,
    refCnLines,
    alignRefToCn.gaps,
  );
  const { lineDict, codeChanges, stringDict } = buildDictionaries(equalGapPairs);
  const insertedBlocks = extractInsertedBlocks(
    refOffLines,
    refCnLines,
    alignRefToCn.gaps,
  );
  const cjkBlocks = extractCjkReplacementBlocks(
    refOffLines,
    refCnLines,
    alignRefToCn.gaps,
  );

  // Discover and project externalized spans.
  const rawSpans = discoverExternalizedSpans(
    refOffLines,
    refCnLines,
    alignRefToCn,
  );
  const activeSpans = [];
  for (const span of rawSpans) {
    if (isSpanSkipped(span, skipSet)) continue;
    const ov = findSpanOverride(span, overrides.spanOverrides);
    if (ov?.skip) continue;
    activeSpans.push({
      ...span,
      refStart: ov?.refStart ?? span.refStart,
      refEnd: ov?.refEnd ?? span.refEnd,
      imports: ov?.imports ?? span.imports,
      startAnchors: ov?.startAnchors ?? span.startAnchors,
      endAnchors: ov?.endAnchors ?? span.endAnchors,
    });
  }

  const deletedMask = new Uint8Array(newOffLines.length);
  const spanReplacements = new Map();
  const rewriteMap = new Map();
  let externalizedSpansMatched = 0;

  for (const span of activeSpans) {
    const { newLo, newHi, approxStart } = projection.projectRange(
      span.refStart,
      span.refEnd,
    );
    const pad = 50;
    const searchLo = Math.max(0, newLo - pad);
    const searchHi = Math.min(newOffLines.length, newHi + pad);

    let startIdx = findSequenceStart(
      newOffLines,
      span.startAnchors,
      newLo,
      newHi,
      approxStart,
    );
    if (startIdx === -1) {
      startIdx = findSequenceStart(
        newOffLines,
        span.startAnchors,
        searchLo,
        searchHi,
        approxStart,
      );
    }
    // Retry with esbuild-suffix-normalized comparison (e.g. class Mini$1 -> class Mini$2)
    // instead of blindly snapping to bracketing LIS anchors.
    if (startIdx === -1) {
      startIdx = findSequenceStart(
        newOffLines,
        span.startAnchors,
        newLo,
        newHi,
        approxStart,
        normalizeEsbuildSuffixes,
      );
    }
    if (startIdx === -1) {
      startIdx = findSequenceStart(
        newOffLines,
        span.startAnchors,
        searchLo,
        searchHi,
        approxStart,
        normalizeEsbuildSuffixes,
      );
    }

    let endIdx = -1;
    if (startIdx !== -1) {
      const preferredEnd = startIdx + (span.refEnd - span.refStart);
      endIdx = findSequenceEnd(
        newOffLines,
        span.endAnchors,
        startIdx,
        newHi,
        preferredEnd,
      );
      if (endIdx === -1) {
        endIdx = findSequenceEnd(
          newOffLines,
          span.endAnchors,
          startIdx,
          searchHi,
          preferredEnd,
        );
      }
      if (endIdx === -1) {
        endIdx = findSequenceEnd(
          newOffLines,
          span.endAnchors,
          startIdx,
          newHi,
          preferredEnd,
          normalizeEsbuildSuffixes,
        );
      }
      if (endIdx === -1) {
        endIdx = findSequenceEnd(
          newOffLines,
          span.endAnchors,
          startIdx,
          searchHi,
          preferredEnd,
          normalizeEsbuildSuffixes,
        );
      }
    }

    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) continue;

    let overlaps = false;
    for (let i = startIdx; i < endIdx; i += 1) {
      if (deletedMask[i]) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    for (let i = startIdx; i < endIdx; i += 1) deletedMask[i] = 1;
    spanReplacements.set(startIdx, span.imports);
    externalizedSpansMatched += 1;

    for (const { from, to } of span.suffixedRewrites) {
      rewriteMap.set(from, to);
    }

    // Reconcile changed esbuild suffixes inside the matched newOfficial span (e.g. Foo$1 -> Foo$2 => Foo).
    const targetBases = new Set([
      ...span.declaredSymbols,
      ...span.suffixedRewrites.map((r) => r.to),
    ]);
    for (const rawSym of parseTopLevelSymbols(
      newOffLines.slice(startIdx, endIdx),
    )) {
      const base = stripBundleSuffix(rawSym);
      if (base && targetBases.has(base)) {
        rewriteMap.set(rawSym, base);
      }
    }
  }

  // Rewrite $N-suffixed symbol references in retained lines before codeChanges/lineDict
  // while preserving 1-to-1 line alignment with newOffLines.
  const retainedSource = newOffLines
    .map((line, i) => (deletedMask[i] ? "" : line))
    .join("\n");
  const suffixedResult = applySuffixedRewritesAst(retainedSource, rewriteMap);
  const workingLines = suffixedResult.code.split("\n");
  const modifiedByCodeChange = new Uint8Array(newOffLines.length);
  const prefixes = new Map();
  const suffixes = new Map();
  const replacedLineRanges = new Set();

  // Build retained-line index for fast unique fallback lookup.
  const retainedFreq = new Map();
  const retainedFirstIdx = new Map();
  for (let i = 0; i < newOffLines.length; i += 1) {
    if (deletedMask[i]) continue;
    const trimmed = newOffLines[i].trim();
    if (trimmed.length > 0) {
      retainedFreq.set(trimmed, (retainedFreq.get(trimmed) ?? 0) + 1);
      if (!retainedFirstIdx.has(trimmed)) retainedFirstIdx.set(trimmed, i);
    }
  }

  // Apply CN-only inserted helper blocks projected onto newOfficial.
  let insertedBlocksApplied = 0;
  for (const block of insertedBlocks) {
    const replaceLen = block.replaceLines?.length ?? 0;
    const approx = projection.projectLine(block.refLine);
    const { newLo, newHi } = projection.projectRange(
      block.refLine,
      block.refLine + replaceLen,
    );
    const winLo = Math.max(0, Math.min(newLo, approx - 40));
    const winHi = Math.min(newOffLines.length, Math.max(newHi, approx + 40));

    let chosenPos = -1;
    let bestScore = -1;
    let bestDist = Infinity;

    for (let pos = winLo; pos <= winHi; pos += 1) {
      if (replaceLen > 0) {
        let matchesReplace = true;
        for (let k = 0; k < replaceLen; k += 1) {
          const idx = pos + k;
          if (
            idx >= newOffLines.length ||
            deletedMask[idx] ||
            newOffLines[idx].trim() !== block.replaceLines[k].trim()
          ) {
            matchesReplace = false;
            break;
          }
        }
        if (!matchesReplace) continue;
      } else if (pos < newOffLines.length && deletedMask[pos]) {
        continue;
      }

      const prevIdx = findNearestNonEmptyIndex(newOffLines, pos - 1, -1, deletedMask);
      const nextIdx = findNearestNonEmptyIndex(
        newOffLines,
        pos + replaceLen,
        1,
        deletedMask,
      );
      const prevMatches =
        Boolean(block.anchorBefore) &&
        prevIdx !== -1 &&
        newOffLines[prevIdx].trim() === block.anchorBefore;
      const nextMatches =
        Boolean(block.anchorAfter) &&
        nextIdx !== -1 &&
        newOffLines[nextIdx].trim() === block.anchorAfter;

      let score = 0;
      if (prevMatches && nextMatches) score = 3;
      else if (prevMatches) score = 2;
      else if (nextMatches) score = 1;
      if (score === 0) continue;

      const dist = Math.abs(pos - approx);
      if (score > bestScore || (score === bestScore && dist < bestDist)) {
        bestScore = score;
        bestDist = dist;
        chosenPos = pos;
      }
    }

    if (chosenPos === -1) continue;

    // Check duplicate declarations strictly within the local neighborhood around chosenPos.
    const localDecls = new Set();
    const localLo = Math.max(0, chosenPos - LOCAL_DUPLICATE_WINDOW);
    const localHi = Math.min(
      newOffLines.length,
      chosenPos + replaceLen + LOCAL_DUPLICATE_WINDOW,
    );
    for (let i = localLo; i < localHi; i += 1) {
      if (deletedMask[i]) continue;
      if (replaceLen > 0 && i >= chosenPos && i < chosenPos + replaceLen) continue;
      const declMatch = newOffLines[i].trim().match(LOCAL_DECL_LINE_RE);
      if (declMatch) localDecls.add(declMatch[1]);
    }
    if (block.declaredNames.every((n) => localDecls.has(n))) continue;

    if (replaceLen > 0) {
      for (let k = 0; k < replaceLen; k += 1) {
        replacedLineRanges.add(chosenPos + k);
        modifiedByCodeChange[chosenPos + k] = 1;
      }
      const list = prefixes.get(chosenPos) ?? [];
      list.push(...block.lines);
      prefixes.set(chosenPos, list);
      insertedBlocksApplied += 1;
    } else if (chosenPos < newOffLines.length) {
      const list = prefixes.get(chosenPos) ?? [];
      list.push(...block.lines);
      prefixes.set(chosenPos, list);
      insertedBlocksApplied += 1;
    } else {
      const lastIdx = Math.max(0, newOffLines.length - 1);
      const list = suffixes.get(lastIdx) ?? [];
      list.push(...block.lines);
      suffixes.set(lastIdx, list);
      insertedBlocksApplied += 1;
    }
  }

  // Apply position-projected code changes + overrides.codeChanges.
  let codeChangesApplied = 0;
  let suffixedRewritesApplied = suffixedResult.count;
  const erasedAliasRewrites = new Map();
  const replaceWithIndent = (idx, replacementTrimmed, sourceText) => {
    const indent = newOffLines[idx].match(/^[ \t]*/)?.[0] ?? "";
    workingLines[idx] = `${indent}${replacementTrimmed}`;
    modifiedByCodeChange[idx] = 1;
    codeChangesApplied += 1;
    if (replacementTrimmed === "" && sourceText) {
      for (const { from, to } of extractErasedAliasRewrites(sourceText)) {
        erasedAliasRewrites.set(from, to);
      }
    }
  };

  for (const ov of overrides.codeChanges) {
    const rawA = ov.a !== undefined ? ov.a : ov.from;
    const rawB = ov.b !== undefined ? ov.b : ov.to;
    if (typeof rawA !== "string" || typeof rawB !== "string") continue;
    const a = rawA.trim();
    const b = rawB.trim();
    if (!a || b === a) continue;
    if (typeof ov.refLine === "number") {
      const approx = projection.projectLine(ov.refLine);
      const lo = Math.max(0, approx - 30);
      const hi = Math.min(newOffLines.length, approx + 31);
      let hit = -1;
      for (let i = lo; i < hi; i += 1) {
        if (!deletedMask[i] && !modifiedByCodeChange[i] && newOffLines[i].trim() === a) {
          if (hit === -1 || Math.abs(i - approx) < Math.abs(hit - approx)) hit = i;
        }
      }
      if (hit !== -1) replaceWithIndent(hit, b, a);
    } else if (ov.all) {
      for (let i = 0; i < newOffLines.length; i += 1) {
        if (!deletedMask[i] && !modifiedByCodeChange[i] && newOffLines[i].trim() === a) {
          replaceWithIndent(i, b, a);
        }
      }
    } else if (retainedFreq.get(a) === 1) {
      const idx = retainedFirstIdx.get(a);
      if (idx !== undefined && !deletedMask[idx] && !modifiedByCodeChange[idx]) {
        replaceWithIndent(idx, b, a);
      }
    }
  }

  for (const change of codeChanges) {
    const approx = projection.projectLine(change.ai);
    let hit = -1;
    if (
      approx >= 0 &&
      approx < newOffLines.length &&
      !deletedMask[approx] &&
      !modifiedByCodeChange[approx] &&
      newOffLines[approx].trim() === change.a
    ) {
      hit = approx;
    } else {
      const lo = Math.max(0, approx - 30);
      const hi = Math.min(newOffLines.length, approx + 31);
      for (let i = lo; i < hi; i += 1) {
        if (
          !deletedMask[i] &&
          !modifiedByCodeChange[i] &&
          newOffLines[i].trim() === change.a
        ) {
          if (hit === -1 || Math.abs(i - approx) < Math.abs(hit - approx)) {
            hit = i;
          }
        }
      }
    }
    if (hit === -1 && change.a.length >= 16 && retainedFreq.get(change.a) === 1) {
      const uniqueIdx = retainedFirstIdx.get(change.a);
      if (
        uniqueIdx !== undefined &&
        !deletedMask[uniqueIdx] &&
        !modifiedByCodeChange[uniqueIdx]
      ) {
        hit = uniqueIdx;
      }
    }
    if (hit !== -1 && workingLines[hit].trim() !== change.b) {
      replaceWithIndent(hit, change.b, change.a);
    }
  }

  // Rewrite unbound references to any bundle-suffixed destructuring aliases erased by codeChanges
  // (e.g. hoisted `const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;`).
  if (erasedAliasRewrites.size > 0) {
    const erasedResult = applySuffixedRewritesAst(
      workingLines.join("\n"),
      erasedAliasRewrites,
    );
    const rewrittenLines = erasedResult.code.split("\n");
    if (rewrittenLines.length === workingLines.length) {
      for (let i = 0; i < workingLines.length; i += 1) {
        workingLines[i] = rewrittenLines[i];
      }
      suffixedRewritesApplied += erasedResult.count;
    }
  }

  // Apply bounded unequal-gap CJK replacement blocks (exact verbatim match + anchor).
  let cjkBlocksApplied = 0;
  for (const block of cjkBlocks) {
    const replaceLen = block.replaceLines.length;
    const approx = projection.projectLine(block.refLine);
    const { newLo, newHi } = projection.projectRange(
      block.refLine,
      block.refEndLine,
    );
    const winLo = Math.max(0, Math.min(newLo, approx - 40));
    const winHi = Math.min(newOffLines.length, Math.max(newHi, approx + 40));

    let chosenPos = -1;
    let bestScore = -1;
    let bestDist = Infinity;

    for (let pos = winLo; pos <= winHi; pos += 1) {
      if (pos + replaceLen > newOffLines.length) break;
      let matchesReplace = true;
      for (let k = 0; k < replaceLen; k += 1) {
        const idx = pos + k;
        if (
          deletedMask[idx] ||
          modifiedByCodeChange[idx] ||
          replacedLineRanges.has(idx) ||
          newOffLines[idx].trim() !== block.replaceLines[k].trim()
        ) {
          matchesReplace = false;
          break;
        }
      }
      if (!matchesReplace) continue;

      const prevIdx = findNearestNonEmptyIndex(newOffLines, pos - 1, -1, deletedMask);
      const nextIdx = findNearestNonEmptyIndex(
        newOffLines,
        pos + replaceLen,
        1,
        deletedMask,
      );
      const prevMatches =
        Boolean(block.anchorBefore) &&
        prevIdx !== -1 &&
        newOffLines[prevIdx].trim() === block.anchorBefore;
      const nextMatches =
        Boolean(block.anchorAfter) &&
        nextIdx !== -1 &&
        newOffLines[nextIdx].trim() === block.anchorAfter;

      let score = 0;
      if (prevMatches && nextMatches) score = 3;
      else if (prevMatches) score = 2;
      else if (nextMatches) score = 1;
      if (score === 0) continue;

      const dist = Math.abs(pos - approx);
      if (score > bestScore || (score === bestScore && dist < bestDist)) {
        bestScore = score;
        bestDist = dist;
        chosenPos = pos;
      }
    }

    if (chosenPos === -1) continue;
    for (let k = 0; k < replaceLen; k += 1) {
      replacedLineRanges.add(chosenPos + k);
      modifiedByCodeChange[chosenPos + k] = 1;
    }
    const list = prefixes.get(chosenPos) ?? [];
    list.push(...block.lines);
    prefixes.set(chosenPos, list);
    cjkBlocksApplied += 1;
  }

  // Apply exact line translations to retained lines not replaced by codeChanges.
  let lineTranslationsApplied = 0;
  for (let i = 0; i < newOffLines.length; i += 1) {
    if (deletedMask[i] || modifiedByCodeChange[i]) continue;
    const trimmed = workingLines[i].trim();
    const translated = lineDict.get(trimmed);
    if (translated && translated !== trimmed) {
      const indent = workingLines[i].match(/^[ \t]*/)?.[0] ?? "";
      workingLines[i] = `${indent}${translated}`;
      lineTranslationsApplied += 1;
    }
  }

  // Reassemble bundle lines.
  const outLines = [];
  for (let i = 0; i < newOffLines.length; i += 1) {
    const pre = prefixes.get(i);
    if (pre) outLines.push(...pre);

    if (spanReplacements.has(i)) {
      outLines.push(...spanReplacements.get(i));
    } else if (!deletedMask[i] && !replacedLineRanges.has(i)) {
      outLines.push(workingLines[i]);
    }

    const post = suffixes.get(i);
    if (post) outLines.push(...post);
  }
  let bundleCode = outLines.join("\n");

  // AST-safe string-literal fallback translations.
  const stringFallbackResult = applyStringFallbackAst(bundleCode, stringDict);
  bundleCode = stringFallbackResult.code;

  // Assemble outDir BEFORE import auto-augmentation so imports resolve against final js/5et/** + mirror files.
  assembleModuleFiles({
    officialDir: absOfficialDir,
    refCnDir: absRefCnDir,
    mirrorDir: absMirrorDir,
    outDir: absOutDir,
  });

  // Auto-augment missing named imports from already-imported local modules.
  const outBundleDir = path.join(absOutDir, "js");
  const augmentResult = autoAugmentNamedImports(bundleCode, outBundleDir);
  bundleCode = augmentResult.code;

  fs.mkdirSync(outBundleDir, { recursive: true });
  fs.writeFileSync(path.join(outBundleDir, "Bundle.js"), bundleCode, "utf8");

  let searchIndexEntries = null;
  if (regenerateSearchIndex !== false) {
    const idxRes = await regenerateSearchIndexIsolated({
      moduleDir: absOutDir,
      cacheDir: absCacheDir,
    });
    searchIndexEntries = idxRes.entryCount;
  }

  if (fs.existsSync(path.join(absOutDir, "node_modules"))) {
    throw new Error(
      `Unexpected node_modules found in output directory: "${absOutDir}"`,
    );
  }

  return {
    externalizedSpansMatched,
    externalizedSpansTotal: activeSpans.length,
    suffixedRewritesApplied,
    insertedBlocksApplied,
    cjkBlocksApplied,
    lineTranslationsApplied,
    codeChangesApplied,
    stringFallbackApplied: stringFallbackResult.count,
    autoAugmentedImports: augmentResult.added,
    searchIndexEntries,
  };
}
