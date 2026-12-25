import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import {
  expectedTagForVersion,
  validateReleaseVersion,
} from "./lib/version.mjs";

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

const ROLLBOX_STYLE = "./css/patch-rollbox-min.css";
const MAIN_STYLE = "./css/main.css";
const PILL_SYMBOL = "PILL_STATE__IGNORE";
const LOOTGEN_IMG_DECL =
  'const _IMG = "icons/containers/chest/chest-worn-oak-tan.webp";';
const MISSING_5ET_IMPORTS = [
  {
    symbol: "BrewUtilRegistry",
    specifier: "./5et/utils-brew/utils-brew-registry.js",
  },
  {
    symbol: "ScaleCreatureDamageExpression",
    specifier: "./5et/scalecreature/scalecreature-damage-expression.js",
  },
  {
    symbol: "ScaleCreatureUtils",
    specifier: "./5et/scalecreature/scalecreature-utils.js",
  },
];

const BARE_HULL_RE = /getSectionTitle_\(船体\)/g;

function isRemoteUrl(value) {
  return /^https?:\/\//i.test(value) || value.startsWith("//");
}

function normalizeRelPosixPath(value) {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function analyzeBundleAst(bundleText) {
  const ast = parse(bundleText, PARSE_OPTS);
  const imports = [];
  for (const node of ast.program.body) {
    if (node.type === "ImportDeclaration") {
      imports.push(node);
    }
  }
  const topLevelBindings = new Set();
  const unresolvedRefs = new Set();
  traverse(ast, {
    Program(programPath) {
      for (const name of Object.keys(programPath.scope.bindings)) {
        topLevelBindings.add(name);
      }
    },
    ReferencedIdentifier(nodePath) {
      const name = nodePath.node.name;
      if (!nodePath.scope.getBinding(name)) {
        unresolvedRefs.add(name);
      }
    },
  });
  return { ast, imports, topLevelBindings, unresolvedRefs };
}

function loadBundleAnalysis(bundlePath, bundleCache) {
  const absPath = path.resolve(bundlePath);
  if (bundleCache && bundleCache.path === absPath && bundleCache.text !== null) {
    return { text: bundleCache.text, analysis: bundleCache.analysis };
  }
  const text = fs.readFileSync(absPath, "utf8");
  const analysis = analyzeBundleAst(text);
  if (bundleCache) {
    bundleCache.path = absPath;
    bundleCache.text = text;
    bundleCache.analysis = analysis;
  }
  return { text, analysis };
}

function writeBundleText(bundlePath, updatedText, bundleCache) {
  const absPath = path.resolve(bundlePath);
  fs.writeFileSync(absPath, updatedText, "utf8");
  if (bundleCache) {
    bundleCache.path = absPath;
    bundleCache.text = null;
    bundleCache.analysis = null;
  }
}

function lineSafeInsertIndex(text, idx) {
  let pos = idx;
  while (pos < text.length && (text[pos] === " " || text[pos] === "\t")) {
    pos += 1;
  }
  if (text.startsWith("//", pos)) {
    while (pos < text.length && text[pos] !== "\r" && text[pos] !== "\n") {
      pos += 1;
    }
    return pos;
  }
  return idx;
}

function findImportInsertionIndex(imports, text) {
  const filterImport = imports.find(
    (node) =>
      node.source.value === "./5et/filter/filter-constants.js" &&
      node.specifiers.some((s) => s.type === "ImportSpecifier"),
  );
  if (filterImport) {
    return lineSafeInsertIndex(text, filterImport.end);
  }

  let last5etImport = null;
  for (const node of imports) {
    if (
      typeof node.source.value === "string" &&
      node.source.value.startsWith("./5et/")
    ) {
      last5etImport = node;
    }
  }
  if (last5etImport) {
    return lineSafeInsertIndex(text, last5etImport.end);
  }

  if (imports.length > 0) {
    return lineSafeInsertIndex(text, imports[imports.length - 1].end);
  }
  return -1;
}

function skipWsAndComments(text, startIdx, endIdx) {
  let i = startIdx;
  while (i < endIdx) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < endIdx && text[i] !== "\r" && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      if (close === -1 || close + 2 > endIdx) return endIdx;
      i = close + 2;
      continue;
    }
    break;
  }
  return i;
}

function findNamedImportBraceBounds(source, importNode) {
  const defaultSpec = importNode.specifiers.find(
    (s) => s.type === "ImportDefaultSpecifier",
  );
  let scan = defaultSpec ? defaultSpec.end : importNode.start + "import".length;
  while (scan < importNode.source.start) {
    scan = skipWsAndComments(source, scan, importNode.source.start);
    if (defaultSpec && source[scan] === ",") {
      scan += 1;
      continue;
    }
    if (source[scan] === "{") break;
    return null;
  }
  if (source[scan] !== "{") return null;
  const braceOpen = scan;

  let back = importNode.source.start - 1;
  while (back > braceOpen) {
    while (back > braceOpen && /\s/.test(source[back])) back -= 1;
    if (back > braceOpen && source[back - 1] === "*" && source[back] === "/") {
      const open = source.lastIndexOf("/*", back - 2);
      if (open === -1) return null;
      back = open - 1;
      continue;
    }
    break;
  }
  // Skip the `from` keyword immediately preceding the source specifier.
  if (back - 3 >= braceOpen && source.slice(back - 3, back + 1) === "from") {
    back -= 4;
  }
  while (back > braceOpen) {
    while (back > braceOpen && /\s/.test(source[back])) back -= 1;
    if (back > braceOpen && source[back - 1] === "*" && source[back] === "/") {
      const open = source.lastIndexOf("/*", back - 2);
      if (open === -1) return null;
      back = open - 1;
      continue;
    }
    break;
  }
  if (source[back] !== "}") return null;
  return { braceOpen, braceClose: back };
}

function buildNamedImportMergeEdit(source, importNode, symbolsToAdd, eol) {
  const bounds = findNamedImportBraceBounds(source, importNode);
  if (!bounds) return null;
  const namedSpecs = importNode.specifiers.filter(
    (s) => s.type === "ImportSpecifier",
  );
  const originalInner = source.slice(bounds.braceOpen + 1, bounds.braceClose);
  const entries = namedSpecs.map((spec) => ({
    imported: spec.imported.name ?? spec.imported.value,
    raw: source.slice(spec.start, spec.end).trim(),
  }));
  for (const sym of symbolsToAdd) {
    entries.push({ imported: sym, raw: sym });
  }
  entries.sort((a, b) => compareCodeUnits(a.imported, b.imported));
  const nextInner = formatImportSpecifiers(
    originalInner,
    entries.map((e) => e.raw),
    eol,
  );
  return {
    start: bounds.braceOpen + 1,
    end: bounds.braceClose,
    replacement: nextInner,
  };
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

function compareCodeUnits(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function listFilesRecursive(rootDir, currentDir = rootDir) {
  const results = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(rootDir, fullPath));
    } else if (entry.isFile()) {
      results.push(path.relative(rootDir, fullPath));
    }
  }
  return results.sort(compareCodeUnits);
}

function syncFileIfChanged(srcPath, destPath) {
  const srcBytes = fs.readFileSync(srcPath);
  if (fs.existsSync(destPath)) {
    const destBytes = fs.readFileSync(destPath);
    if (srcBytes.equals(destBytes)) {
      return false;
    }
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, srcBytes);
  return true;
}

function exportsSymbol(source, symbolName) {
  const ast = parse(source, PARSE_OPTS);
  const exports = new Set();
  for (const node of ast.program.body) {
    if (node.type !== "ExportNamedDeclaration") continue;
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
  }
  return exports.has(symbolName);
}

function formatImportSpecifiers(originalInner, specifiers, eol) {
  if (originalInner.includes("\n")) {
    const indentMatch = originalInner.match(/\r?\n([ \t]+)\S/);
    const indent = indentMatch ? indentMatch[1] : "\t";
    const closingMatch = originalInner.match(/\r?\n([ \t]*)$/);
    const closingIndent = closingMatch ? closingMatch[1] : "";
    const trailingComma = /,\s*$/.test(originalInner) ? "," : "";
    return `${eol}${indent}${specifiers.join(`,${eol}${indent}`)}${trailingComma}${eol}${closingIndent}`;
  }
  const pad = /^\s+/.test(originalInner) && /\s+$/.test(originalInner) ? " " : "";
  return `${pad}${specifiers.join(", ")}${pad}`;
}

function applyOverlayCopy(moduleDir, overlayDir) {
  if (!overlayDir || !fs.existsSync(overlayDir)) {
    throw new Error(`Overlay directory does not exist: "${overlayDir}"`);
  }
  const relFiles = listFilesRecursive(overlayDir);
  let copied = 0;
  let unchanged = 0;

  for (const relPath of relFiles) {
    const srcPath = path.join(overlayDir, relPath);
    const destPath = path.join(moduleDir, relPath);
    if (syncFileIfChanged(srcPath, destPath)) {
      copied += 1;
    } else {
      unchanged += 1;
    }
  }

  if (copied > 0) {
    return {
      id: "overlay-copy",
      status: "applied",
      detail: `Copied ${copied} overlay file(s) (${unchanged} already identical).`,
    };
  }
  return {
    id: "overlay-copy",
    status: "already-fixed",
    detail: `All ${unchanged} overlay file(s) already match.`,
  };
}

function applyOfficialCssSync(moduleDir, officialDir, track, syncFromOfficial) {
  if (track !== "community") {
    return {
      id: "official-css-sync",
      status: "skipped",
      detail: `Skipped on track "${track}".`,
    };
  }
  if (!syncFromOfficial?.css) {
    return {
      id: "official-css-sync",
      status: "skipped",
      detail: "syncFromOfficial.css is disabled.",
    };
  }
  if (!officialDir) {
    return {
      id: "official-css-sync",
      status: "skipped",
      detail: "officialDir was not provided.",
    };
  }

  const officialMainCss = path.join(officialDir, "css", "main.css");
  if (!fs.existsSync(officialMainCss)) {
    throw new Error(`Official CSS file not found: "${officialMainCss}"`);
  }

  const filesToSync = ["main.css"];
  const officialMainMap = path.join(officialDir, "css", "main.css.map");
  if (fs.existsSync(officialMainMap)) {
    filesToSync.push("main.css.map");
  }

  const changed = [];
  const unchanged = [];
  for (const fileName of filesToSync) {
    const srcPath = path.join(officialDir, "css", fileName);
    const destPath = path.join(moduleDir, "css", fileName);
    if (syncFileIfChanged(srcPath, destPath)) {
      changed.push(`css/${fileName}`);
    } else {
      unchanged.push(`css/${fileName}`);
    }
  }

  if (changed.length > 0) {
    return {
      id: "official-css-sync",
      status: "applied",
      detail: `Synced ${changed.join(", ")} from official package.`,
    };
  }
  return {
    id: "official-css-sync",
    status: "already-fixed",
    detail: `${unchanged.join(", ")} already match official package.`,
  };
}

function applyPillStateIgnore(moduleDir, bundleCache) {
  const bundlePath = path.join(moduleDir, "js", "Bundle.js");
  if (!fs.existsSync(bundlePath)) {
    return {
      id: "pill-state-ignore",
      status: "skipped",
      detail: "js/Bundle.js not found.",
    };
  }

  const { text: bundleText, analysis } = loadBundleAnalysis(
    bundlePath,
    bundleCache,
  );
  const filterImports = analysis.imports.filter(
    (node) =>
      node.source.value === "./5et/filter/filter-constants.js" &&
      node.specifiers.some((s) => s.type === "ImportSpecifier"),
  );

  for (const node of filterImports) {
    if (
      node.specifiers.some(
        (s) =>
          s.type === "ImportSpecifier" &&
          (s.imported.name ?? s.imported.value) === PILL_SYMBOL,
      )
    ) {
      return {
        id: "pill-state-ignore",
        status: "already-fixed",
        detail: `${PILL_SYMBOL} is already imported from ./5et/filter/filter-constants.js.`,
      };
    }
  }

  if (analysis.topLevelBindings.has(PILL_SYMBOL)) {
    return {
      id: "pill-state-ignore",
      status: "already-fixed",
      detail: `${PILL_SYMBOL} is already bound at top level in js/Bundle.js.`,
    };
  }

  if (!analysis.unresolvedRefs.has(PILL_SYMBOL)) {
    return {
      id: "pill-state-ignore",
      status: "skipped",
      detail: `js/Bundle.js does not reference ${PILL_SYMBOL}.`,
    };
  }

  const constantsPath = path.join(
    moduleDir,
    "js",
    "5et",
    "filter",
    "filter-constants.js",
  );
  if (!fs.existsSync(constantsPath)) {
    return {
      id: "pill-state-ignore",
      status: "skipped",
      detail: "js/5et/filter/filter-constants.js not found.",
    };
  }

  const constantsText = fs.readFileSync(constantsPath, "utf8");
  if (!exportsSymbol(constantsText, PILL_SYMBOL)) {
    return {
      id: "pill-state-ignore",
      status: "skipped",
      detail: `js/5et/filter/filter-constants.js does not export ${PILL_SYMBOL}.`,
    };
  }

  if (filterImports.length === 0) {
    throw new Error(
      `js/Bundle.js references ${PILL_SYMBOL} (exported by js/5et/filter/filter-constants.js), but no matching import statement from "./5et/filter/filter-constants.js" was found.`,
    );
  }

  const eol = bundleText.includes("\r\n") ? "\r\n" : "\n";
  const edit = buildNamedImportMergeEdit(
    bundleText,
    filterImports[0],
    [PILL_SYMBOL],
    eol,
  );
  if (!edit) {
    throw new Error(
      `Could not locate specifier braces in ./5et/filter/filter-constants.js import in js/Bundle.js.`,
    );
  }
  const updated = applyRangeEdits(bundleText, [edit]);
  writeBundleText(bundlePath, updated, bundleCache);
  return {
    id: "pill-state-ignore",
    status: "applied",
    detail: `Added ${PILL_SYMBOL} to ./5et/filter/filter-constants.js import in js/Bundle.js.`,
  };
}

function applyOfficialPacksSync(moduleDir, officialDir) {
  if (!officialDir) {
    return {
      id: "official-packs-sync",
      status: "skipped",
      detail: "officialDir was not provided.",
    };
  }

  const manifestPath = path.join(moduleDir, "module.json");
  if (!fs.existsSync(manifestPath)) {
    return {
      id: "official-packs-sync",
      status: "skipped",
      detail: "module.json not found.",
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.packs) || manifest.packs.length === 0) {
    return {
      id: "official-packs-sync",
      status: "skipped",
      detail: "module.json declares no packs.",
    };
  }

  const absModuleDir = path.resolve(moduleDir);
  const absOfficialDir = path.resolve(officialDir);
  const synced = [];
  const existing = [];
  const declaredNormPaths = new Set();

  for (const pack of manifest.packs) {
    const rawPath = pack?.path;
    if (typeof rawPath !== "string" || rawPath.length === 0 || isRemoteUrl(rawPath)) {
      continue;
    }
    const normPath = normalizeRelPosixPath(rawPath);
    declaredNormPaths.add(normPath);

    const destPath = path.resolve(absModuleDir, rawPath);
    const srcPath = path.resolve(absOfficialDir, rawPath);
    const relDest = path.relative(absModuleDir, destPath);
    const relSrc = path.relative(absOfficialDir, srcPath);
    if (
      relDest.startsWith("..") ||
      path.isAbsolute(relDest) ||
      relSrc.startsWith("..") ||
      path.isAbsolute(relSrc)
    ) {
      throw new Error(`Pack path escapes module directory: "${rawPath}"`);
    }

    if (fs.existsSync(destPath)) {
      existing.push(normPath);
      continue;
    }

    if (fs.existsSync(srcPath)) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.cpSync(srcPath, destPath, { recursive: true, force: true });
      synced.push(normPath);
    }
  }

  let removedLegacyMacrosDb = false;
  if (
    synced.includes("packs/macros") &&
    !declaredNormPaths.has("packs/macros.db")
  ) {
    const legacyMacrosDb = path.join(absModuleDir, "packs", "macros.db");
    if (fs.existsSync(legacyMacrosDb)) {
      fs.unlinkSync(legacyMacrosDb);
      removedLegacyMacrosDb = true;
    }
  }

  if (synced.length > 0) {
    const suffix = removedLegacyMacrosDb
      ? "; removed legacy packs/macros.db."
      : ".";
    return {
      id: "official-packs-sync",
      status: "applied",
      detail: `Synced ${synced.join(", ")} from official package${suffix}`,
    };
  }
  if (existing.length > 0) {
    return {
      id: "official-packs-sync",
      status: "already-fixed",
      detail: `Declared pack path(s) already present: ${existing.join(", ")}.`,
    };
  }
  return {
    id: "official-packs-sync",
    status: "skipped",
    detail: "No missing pack paths were available in officialDir.",
  };
}

function applyMissing5etImports(moduleDir, bundleCache) {
  const bundlePath = path.join(moduleDir, "js", "Bundle.js");
  if (!fs.existsSync(bundlePath)) {
    return {
      id: "missing-5et-imports",
      status: "skipped",
      detail: "js/Bundle.js not found.",
    };
  }

  let { text: bundleText, analysis } = loadBundleAnalysis(
    bundlePath,
    bundleCache,
  );
  const eol = bundleText.includes("\r\n") ? "\r\n" : "\n";
  const jsDir = path.join(moduleDir, "js");
  const added = [];
  const alreadyFixed = [];
  const skipped = [];
  const mergeByNode = new Map();
  const newLinesToInsert = [];

  for (const { symbol, specifier } of MISSING_5ET_IMPORTS) {
    if (analysis.topLevelBindings.has(symbol)) {
      alreadyFixed.push(symbol);
      continue;
    }

    if (!analysis.unresolvedRefs.has(symbol)) {
      skipped.push(symbol);
      continue;
    }

    const targetPath = path.resolve(jsDir, specifier);
    if (
      !fs.existsSync(targetPath) ||
      !exportsSymbol(fs.readFileSync(targetPath, "utf8"), symbol)
    ) {
      skipped.push(symbol);
      continue;
    }

    const existingNamedImport = analysis.imports.find(
      (node) =>
        node.source.value === specifier &&
        node.specifiers.some((s) => s.type === "ImportSpecifier") &&
        !node.specifiers.some((s) => s.type === "ImportNamespaceSpecifier"),
    );
    if (existingNamedImport) {
      const list = mergeByNode.get(existingNamedImport) ?? [];
      list.push(symbol);
      mergeByNode.set(existingNamedImport, list);
    } else {
      newLinesToInsert.push(`import {${symbol}} from "${specifier}";`);
    }
    added.push(symbol);
  }

  if (mergeByNode.size > 0) {
    const edits = [];
    for (const [node, symbols] of mergeByNode) {
      const edit = buildNamedImportMergeEdit(bundleText, node, symbols, eol);
      if (edit) {
        edits.push(edit);
      } else {
        for (const sym of symbols) {
          newLinesToInsert.push(`import {${sym}} from "${node.source.value}";`);
        }
      }
    }
    if (edits.length > 0) {
      bundleText = applyRangeEdits(bundleText, edits);
      if (newLinesToInsert.length > 0) {
        analysis = analyzeBundleAst(bundleText);
      }
    }
  }

  if (newLinesToInsert.length > 0) {
    const insertIdx = findImportInsertionIndex(analysis.imports, bundleText);
    if (insertIdx === -1) {
      bundleText = `${newLinesToInsert.join(eol)}${eol}${bundleText}`;
    } else {
      bundleText =
        bundleText.slice(0, insertIdx) +
        `${eol}${newLinesToInsert.join(eol)}` +
        bundleText.slice(insertIdx);
    }
  }

  if (added.length > 0) {
    writeBundleText(bundlePath, bundleText, bundleCache);
    return {
      id: "missing-5et-imports",
      status: "applied",
      detail: `Added missing 5et import(s): ${added.join(", ")}.`,
    };
  }
  if (alreadyFixed.length > 0) {
    return {
      id: "missing-5et-imports",
      status: "already-fixed",
      detail: `Already imported/declared: ${alreadyFixed.join(", ")}.`,
    };
  }
  return {
    id: "missing-5et-imports",
    status: "skipped",
    detail: `No missing 5et imports needed (skipped: ${skipped.join(", ")}).`,
  };
}

function applyLootgenDropImg(moduleDir, bundleCache) {
  const bundlePath = path.join(moduleDir, "js", "Bundle.js");
  if (!fs.existsSync(bundlePath)) {
    return {
      id: "lootgen-drop-img",
      status: "skipped",
      detail: "js/Bundle.js not found.",
    };
  }

  const { text: bundleText, analysis } = loadBundleAnalysis(
    bundlePath,
    bundleCache,
  );
  if (analysis.topLevelBindings.has("_IMG")) {
    return {
      id: "lootgen-drop-img",
      status: "already-fixed",
      detail: "_IMG is already declared in js/Bundle.js.",
    };
  }

  if (!analysis.unresolvedRefs.has("_IMG")) {
    return {
      id: "lootgen-drop-img",
      status: "skipped",
      detail: "js/Bundle.js does not reference _IMG.",
    };
  }

  const eol = bundleText.includes("\r\n") ? "\r\n" : "\n";
  const classNode = analysis.ast.program.body.find((rawNode) => {
    const node =
      rawNode.type === "ExportNamedDeclaration" && rawNode.declaration
        ? rawNode.declaration
        : rawNode;
    return node.type === "ClassDeclaration" && node.id?.name === "LootGenOutputFvtt";
  });

  let updated;
  if (classNode && typeof classNode.start === "number") {
    updated =
      bundleText.slice(0, classNode.start) +
      `${LOOTGEN_IMG_DECL}${eol}${eol}` +
      bundleText.slice(classNode.start);
  } else {
    const insertIdx = findImportInsertionIndex(analysis.imports, bundleText);
    if (insertIdx === -1) {
      updated = `${LOOTGEN_IMG_DECL}${eol}${bundleText}`;
    } else {
      updated =
        bundleText.slice(0, insertIdx) +
        `${eol}${LOOTGEN_IMG_DECL}` +
        bundleText.slice(insertIdx);
    }
  }

  writeBundleText(bundlePath, updated, bundleCache);
  return {
    id: "lootgen-drop-img",
    status: "applied",
    detail: `Inserted ${LOOTGEN_IMG_DECL} in js/Bundle.js.`,
  };
}

function applyRenderHullQuote(moduleDir) {
  const renderPath = path.join(moduleDir, "js", "5et", "render.js");
  if (!fs.existsSync(renderPath)) {
    return {
      id: "render-hull-quote",
      status: "skipped",
      detail: "js/5et/render.js not found.",
    };
  }

  const original = fs.readFileSync(renderPath, "utf8");
  let count = 0;
  const updated = original.replace(BARE_HULL_RE, () => {
    count += 1;
    return 'getSectionTitle_("船体")';
  });

  if (count > 0) {
    fs.writeFileSync(renderPath, updated, "utf8");
    return {
      id: "render-hull-quote",
      status: "applied",
      detail: `Quoted ${count} bare getSectionTitle_(船体) occurrence(s) in js/5et/render.js.`,
    };
  }

  if (original.includes('getSectionTitle_("船体")')) {
    return {
      id: "render-hull-quote",
      status: "already-fixed",
      detail: 'getSectionTitle_("船体") is already quoted in js/5et/render.js.',
    };
  }

  return {
    id: "render-hull-quote",
    status: "already-fixed",
    detail: "No bare getSectionTitle_(船体) occurrence found in js/5et/render.js.",
  };
}

function applyModuleManifest({
  moduleDir,
  officialManifest,
  repo,
  releaseVersion,
  syncFromOfficial,
}) {
  const manifestPath = path.join(moduleDir, "module.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`module.json not found: "${manifestPath}"`);
  }

  const rawText = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(rawText);

  if (manifest.id !== "plutonium-cn") {
    throw new Error(
      `Expected module.json id to be "plutonium-cn", got "${manifest.id}".`,
    );
  }

  const tag = expectedTagForVersion(releaseVersion);
  manifest.version = releaseVersion;
  manifest.manifest = `https://github.com/${repo}/releases/latest/download/module.json`;
  manifest.download = `https://github.com/${repo}/releases/download/${tag}/plutonium-cn.zip`;
  manifest.url = `https://github.com/${repo}`;
  manifest.bugs = `https://github.com/${repo}/issues`;
  manifest.changelog = `https://github.com/${repo}/releases`;

  if (!Array.isArray(manifest.styles)) {
    manifest.styles = [];
  }
  if (!manifest.styles.includes(ROLLBOX_STYLE)) {
    const mainIdx = manifest.styles.indexOf(MAIN_STYLE);
    if (mainIdx !== -1) {
      manifest.styles.splice(mainIdx + 1, 0, ROLLBOX_STYLE);
    } else {
      manifest.styles.push(ROLLBOX_STYLE);
    }
  }

  if (syncFromOfficial?.compatibility && officialManifest?.compatibility) {
    manifest.compatibility = structuredClone(officialManifest.compatibility);
  }

  if (
    syncFromOfficial?.systems &&
    Array.isArray(officialManifest?.relationships?.systems)
  ) {
    if (!manifest.relationships || typeof manifest.relationships !== "object") {
      manifest.relationships = {};
    }
    if (!Array.isArray(manifest.relationships.systems)) {
      manifest.relationships.systems = [];
    }

    for (const officialSys of officialManifest.relationships.systems) {
      const existing = manifest.relationships.systems.find(
        (sys) => sys?.id === officialSys?.id,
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

  if (
    manifest.flags &&
    typeof manifest.flags === "object" &&
    !Array.isArray(manifest.flags)
  ) {
    if ("attributions" in manifest.flags) {
      delete manifest.flags.attributions;
    }
    if (Object.keys(manifest.flags).length === 0) {
      delete manifest.flags;
    }
  }

  const nextText = `${JSON.stringify(manifest, null, "\t")}\n`;
  if (rawText !== nextText) {
    fs.writeFileSync(manifestPath, nextText, "utf8");
    return {
      id: "module-manifest",
      status: "applied",
      detail: `Updated module.json for plutonium-cn ${releaseVersion} (${tag}).`,
    };
  }
  return {
    id: "module-manifest",
    status: "already-fixed",
    detail: `module.json already matches ${releaseVersion} (${tag}).`,
  };
}

export async function applyPatches({
  moduleDir,
  overlayDir,
  officialDir,
  officialManifest,
  repo,
  releaseVersion,
  track,
  syncFromOfficial,
}) {
  const versionCheck = validateReleaseVersion(releaseVersion, track);
  if (!versionCheck.ok) {
    throw new Error(versionCheck.error);
  }
  if (!moduleDir || !fs.existsSync(moduleDir)) {
    throw new Error(`Module directory does not exist: "${moduleDir}"`);
  }
  if (!repo || typeof repo !== "string") {
    throw new Error(`Invalid repo value: "${repo}"`);
  }

  const bundleCache = { path: null, text: null, analysis: null };
  const patches = [
    applyOverlayCopy(moduleDir, overlayDir),
    applyOfficialCssSync(moduleDir, officialDir, track, syncFromOfficial),
    applyOfficialPacksSync(moduleDir, officialDir),
    applyPillStateIgnore(moduleDir, bundleCache),
    applyMissing5etImports(moduleDir, bundleCache),
    applyLootgenDropImg(moduleDir, bundleCache),
    applyRenderHullQuote(moduleDir),
    applyModuleManifest({
      moduleDir,
      officialManifest,
      repo,
      releaseVersion,
      syncFromOfficial,
    }),
  ];

  return {
    releaseVersion,
    track,
    repo,
    patches,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = fileURLToPath(import.meta.url);
  return process.platform === "win32"
    ? entry.toLowerCase() === self.toLowerCase()
    : entry === self;
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      "module-dir": { type: "string" },
      "overlay-dir": { type: "string" },
      "official-dir": { type: "string" },
      "official-manifest": { type: "string" },
      repo: { type: "string" },
      "release-version": { type: "string" },
      track: { type: "string" },
      "sync-official-css": { type: "boolean", default: false },
      "sync-official-compat": { type: "boolean", default: false },
      "sync-official-systems": { type: "boolean", default: false },
      "report-out": { type: "string" },
    },
    strict: true,
  });

  const requiredFlags = [
    "module-dir",
    "overlay-dir",
    "repo",
    "release-version",
    "track",
  ];
  for (const flag of requiredFlags) {
    if (!values[flag]) {
      throw new Error(`Missing required flag --${flag}`);
    }
  }

  const officialManifest = values["official-manifest"]
    ? JSON.parse(fs.readFileSync(values["official-manifest"], "utf8"))
    : undefined;

  const report = await applyPatches({
    moduleDir: values["module-dir"],
    overlayDir: values["overlay-dir"],
    officialDir: values["official-dir"],
    officialManifest,
    repo: values.repo,
    releaseVersion: values["release-version"],
    track: values.track,
    syncFromOfficial: {
      css: values["sync-official-css"],
      compatibility: values["sync-official-compat"],
      systems: values["sync-official-systems"],
    },
  });

  const reportJson = `${JSON.stringify(report, null, 2)}\n`;
  if (values["report-out"]) {
    const absReportOut = path.resolve(values["report-out"]);
    fs.mkdirSync(path.dirname(absReportOut), { recursive: true });
    fs.writeFileSync(absReportOut, reportJson, "utf8");
  }
  process.stdout.write(reportJson);
}

if (isMainModule()) {
  runCli().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  });
}
