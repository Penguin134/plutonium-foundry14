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
import { listZipEntries, readZipEntryText } from "./lib/archive.mjs";

const traverse = typeof _traverse === "function" ? _traverse : _traverse.default;

const ROLLBOX_STYLE = "./css/patch-rollbox-min.css";
const BARE_HULL_LITERAL = "getSectionTitle_(船体)";
const ZIP_ROOT_PREFIX = "plutonium-cn/";
const ZIP_MANIFEST_ENTRY = "plutonium-cn/module.json";

const STANDARD_WEB_GLOBALS = new Set([
  "TextEncoder",
  "TextDecoder",
  "WeakMap",
  "WeakSet",
  "structuredClone",
  "AbortController",
  "AbortSignal",
  "URL",
  "URLSearchParams",
  "crypto",
  "performance",
  "queueMicrotask",
  "Intl",
  "BigInt",
  "Blob",
  "File",
  "FormData",
  "Headers",
  "Request",
  "Response",
  "fetch",
  "atob",
  "btoa",
  "Uint8Array",
  "ArrayBuffer",
  "DataView",
  "Symbol",
  "Proxy",
  "Reflect",
  "Promise",
  "Map",
  "Set",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
]);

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

function isRelativeSpecifier(spec) {
  return (
    typeof spec === "string" &&
    (spec.startsWith("./") || spec.startsWith("../"))
  );
}

function isRemoteUrl(value) {
  return /^https?:\/\//i.test(value) || value.startsWith("//");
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

function addPatternNames(pattern, outSet) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      outSet.add(pattern.name);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        if (prop.type === "ObjectProperty") {
          addPatternNames(prop.value, outSet);
        } else if (prop.type === "RestElement") {
          addPatternNames(prop.argument, outSet);
        }
      }
      break;
    case "ArrayPattern":
      for (const el of pattern.elements) {
        addPatternNames(el, outSet);
      }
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
      for (const dec of node.declarations) {
        addPatternNames(dec.id, outSet);
      }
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
      if (propName) {
        outSet.add(propName);
      }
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

function collectUnresolvedIdentifiers(ast) {
  const unresolved = new Map();
  traverse(ast, {
    ReferencedIdentifier(nodePath) {
      const name = nodePath.node.name;
      if (nodePath.scope.getBinding(name)) return;
      const line = nodePath.node.loc?.start.line ?? 0;
      const lines = unresolved.get(name);
      if (lines) {
        if (lines.length < 5 && !lines.includes(line)) {
          lines.push(line);
        }
      } else {
        unresolved.set(name, [line]);
      }
    },
  });
  return unresolved;
}

function createModuleParser() {
  const cache = new Map();
  return function parseFileCached(filePath) {
    const absPath = path.resolve(filePath);
    if (cache.has(absPath)) {
      return cache.get(absPath);
    }
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      const info = {
        absPath,
        exists: false,
        ast: null,
        parseErrors: [`File not found: ${absPath}`],
      };
      cache.set(absPath, info);
      return info;
    }
    const source = fs.readFileSync(absPath, "utf8");
    try {
      const ast = parse(source, PARSE_OPTS);
      const parseErrors = (ast.errors ?? []).map((err) => {
        const line = err.loc?.line;
        return line ? `L${line}: ${err.message}` : err.message;
      });
      const info = { absPath, exists: true, ast, parseErrors };
      cache.set(absPath, info);
      return info;
    } catch (err) {
      const info = {
        absPath,
        exists: true,
        ast: null,
        parseErrors: [err instanceof Error ? err.message : String(err)],
      };
      cache.set(absPath, info);
      return info;
    }
  };
}

function createExportCollector(parseFileCached) {
  const exportsCache = new Map();

  function getStaticExports(absPath, visiting = new Set()) {
    const key = path.resolve(absPath);
    if (exportsCache.has(key)) {
      return exportsCache.get(key);
    }
    if (visiting.has(key)) {
      return new Set();
    }

    const mod = parseFileCached(key);
    if (!mod.exists || !mod.ast) {
      return new Set();
    }

    visiting.add(key);
    const exports = new Set();
    const baseDir = path.dirname(key);

    for (const node of mod.ast.program.body) {
      if (node.type === "ExportNamedDeclaration") {
        if (node.declaration) {
          const decl = node.declaration;
          if (decl.type === "VariableDeclaration") {
            for (const dec of decl.declarations) {
              addPatternNames(dec.id, exports);
            }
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
            const subExports = getStaticExports(resolved, visiting);
            for (const name of subExports) {
              if (name !== "default") {
                exports.add(name);
              }
            }
          }
        }
      }
    }

    visiting.delete(key);
    if (visiting.size === 0) {
      exportsCache.set(key, exports);
    }
    return exports;
  }

  return getStaticExports;
}

function collectSideEffectProvided(bundlePath, bundleAst, parseFileCached) {
  const provided = new Set();
  const visitedGlobals = new Set();
  const visitedTopLevel = new Set();
  const queue = [];

  const bundleDir = path.dirname(path.resolve(bundlePath));
  for (const node of bundleAst.program.body) {
    if (node.type !== "ImportDeclaration") continue;
    if (node.specifiers.length !== 0) continue;
    const spec = node.source.value;
    if (!isRelativeSpecifier(spec)) continue;
    const resolved = resolveRelativeModule(bundleDir, spec);
    if (resolved) {
      queue.push({ filePath: resolved, includeTopLevelDecls: true });
    }
  }

  while (queue.length > 0) {
    const { filePath, includeTopLevelDecls } = queue.shift();
    const absPath = path.resolve(filePath);
    const needGlobals = !visitedGlobals.has(absPath);
    const needTopLevel = includeTopLevelDecls && !visitedTopLevel.has(absPath);
    if (!needGlobals && !needTopLevel) continue;

    const mod = parseFileCached(absPath);
    if (!mod.exists || !mod.ast) continue;

    if (needTopLevel) {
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
        const isSideEffectImport =
          node.type === "ImportDeclaration" && node.specifiers.length === 0;
        if (needTopLevel && isSideEffectImport) {
          queue.push({ filePath: resolved, includeTopLevelDecls: true });
        } else if (needGlobals) {
          queue.push({ filePath: resolved, includeTopLevelDecls: false });
        }
      }
    }
  }

  return provided;
}

function checkManifest({
  moduleDir,
  expectedRepo,
  expectedVersion,
  expectedTrack,
}) {
  const name = "manifest";
  const errs = [];
  const manifestPath = path.join(moduleDir, "module.json");

  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    return {
      check: { name, ok: false, detail: `module.json not found at ${manifestPath}` },
      errors: [`[manifest] module.json not found at ${manifestPath}`],
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    const msg = `module.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`;
    return {
      check: { name, ok: false, detail: msg },
      errors: [`[manifest] ${msg}`],
    };
  }

  if (manifest.id !== "plutonium-cn") {
    errs.push(`Expected id "plutonium-cn", got ${JSON.stringify(manifest.id)}`);
  }

  if (manifest.version !== expectedVersion) {
    errs.push(
      `Expected version "${expectedVersion}", got ${JSON.stringify(manifest.version)}`,
    );
  }

  const versionValidation = validateReleaseVersion(
    manifest.version,
    expectedTrack,
  );
  if (!versionValidation.ok) {
    errs.push(versionValidation.error);
  }

  const expectedManifestUrl = `https://github.com/${expectedRepo}/releases/latest/download/module.json`;
  if (manifest.manifest !== expectedManifestUrl) {
    errs.push(
      `Expected manifest URL "${expectedManifestUrl}", got ${JSON.stringify(manifest.manifest)}`,
    );
  }

  const expectedTag = expectedTagForVersion(expectedVersion);
  const expectedDownloadUrl = `https://github.com/${expectedRepo}/releases/download/${expectedTag}/plutonium-cn.zip`;
  if (manifest.download !== expectedDownloadUrl) {
    errs.push(
      `Expected download URL "${expectedDownloadUrl}", got ${JSON.stringify(manifest.download)}`,
    );
  }

  if (!Array.isArray(manifest.styles) || !manifest.styles.includes(ROLLBOX_STYLE)) {
    errs.push(`styles array must include "${ROLLBOX_STYLE}"`);
  }

  const absModuleDir = path.resolve(moduleDir);
  const verifyDeclaredPath = (field, rawPath) => {
    if (typeof rawPath !== "string" || rawPath.length === 0) {
      errs.push(`${field} contains invalid path entry: ${JSON.stringify(rawPath)}`);
      return;
    }
    if (isRemoteUrl(rawPath)) return;
    const resolved = path.resolve(absModuleDir, rawPath);
    const rel = path.relative(absModuleDir, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      errs.push(`${field} path escapes moduleDir: "${rawPath}"`);
      return;
    }
    if (!fs.existsSync(resolved)) {
      errs.push(`${field} path does not exist: "${rawPath}"`);
    }
  };

  if (Array.isArray(manifest.esmodules)) {
    for (const entry of manifest.esmodules) {
      verifyDeclaredPath("esmodules", entry);
    }
  }
  if (Array.isArray(manifest.styles)) {
    for (const entry of manifest.styles) {
      const stylePath = typeof entry === "string" ? entry : entry?.src;
      verifyDeclaredPath("styles", stylePath);
    }
  }
  if (Array.isArray(manifest.languages)) {
    for (const lang of manifest.languages) {
      verifyDeclaredPath("languages[].path", lang?.path);
    }
  }
  if (Array.isArray(manifest.packs)) {
    for (const pack of manifest.packs) {
      verifyDeclaredPath("packs[].path", pack?.path);
    }
  }

  if (errs.length > 0) {
    return {
      check: { name, ok: false, detail: errs.join("; ") },
      errors: errs.map((e) => `[manifest] ${e}`),
    };
  }
  return {
    check: {
      name,
      ok: true,
      detail: `id=plutonium-cn, version=${manifest.version}, track=${expectedTrack}, repo=${expectedRepo}`,
    },
    errors: [],
  };
}

function checkOverlayCss({ moduleDir, overlayDir }) {
  const name = "overlay-css";
  const actualPath = path.join(moduleDir, "css", "patch-rollbox-min.css");
  const expectedPath = path.join(overlayDir, "css", "patch-rollbox-min.css");

  if (!fs.existsSync(expectedPath) || !fs.statSync(expectedPath).isFile()) {
    const msg = `Overlay CSS not found at ${expectedPath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }
  if (!fs.existsSync(actualPath) || !fs.statSync(actualPath).isFile()) {
    const msg = `Module CSS not found at ${actualPath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const expectedBuf = fs.readFileSync(expectedPath);
  const actualBuf = fs.readFileSync(actualPath);
  if (!actualBuf.equals(expectedBuf)) {
    const msg = `css/patch-rollbox-min.css differs from overlay (actual ${actualBuf.length} B vs overlay ${expectedBuf.length} B)`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  return {
    check: {
      name,
      ok: true,
      detail: `byte-identical (${actualBuf.length} B)`,
    },
    errors: [],
  };
}

function checkRenderHullQuote({ moduleDir }) {
  const name = "render-hull-quote";
  const renderPath = path.join(moduleDir, "js", "5et", "render.js");
  if (!fs.existsSync(renderPath) || !fs.statSync(renderPath).isFile()) {
    const msg = `js/5et/render.js not found at ${renderPath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const text = fs.readFileSync(renderPath, "utf8");
  const count = text.split(BARE_HULL_LITERAL).length - 1;
  if (count > 0) {
    const firstIdx = text.indexOf(BARE_HULL_LITERAL);
    const firstLine = text.slice(0, firstIdx).split(/\r?\n/).length;
    const msg = `found ${count} bare ${BARE_HULL_LITERAL} occurrence(s) (first at L${firstLine})`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  return {
    check: { name, ok: true, detail: `0 occurrences of ${BARE_HULL_LITERAL}` },
    errors: [],
  };
}

function checkAstSyntax({ bundlePath, renderPath, parseFileCached }) {
  const name = "ast-syntax";
  const targets = [
    ["js/Bundle.js", bundlePath],
    ["js/5et/render.js", renderPath],
  ];
  const errs = [];

  for (const [label, filePath] of targets) {
    const mod = parseFileCached(filePath);
    if (!mod.exists) {
      errs.push(`${label} not found`);
    } else if (mod.parseErrors.length > 0) {
      const sample = mod.parseErrors.slice(0, 3).join(" | ");
      errs.push(`${label} has ${mod.parseErrors.length} parse error(s): ${sample}`);
    }
  }

  if (errs.length > 0) {
    return {
      check: { name, ok: false, detail: errs.join("; ") },
      errors: errs.map((e) => `[${name}] ${e}`),
    };
  }
  return {
    check: { name, ok: true, detail: "js/Bundle.js and js/5et/render.js parsed with 0 errors" },
    errors: [],
  };
}

function checkImportsIntegrity({ bundlePath, parseFileCached }) {
  const name = "imports-integrity";
  const bundleMod = parseFileCached(bundlePath);
  if (!bundleMod.exists || !bundleMod.ast) {
    const msg = "js/Bundle.js could not be parsed for import checks";
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }
  if (bundleMod.parseErrors.length > 0) {
    const sample = bundleMod.parseErrors.slice(0, 2).join(" | ");
    const msg = `js/Bundle.js has ${bundleMod.parseErrors.length} parse error(s): ${sample}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const getStaticExports = createExportCollector(parseFileCached);
  const bundleDir = path.dirname(path.resolve(bundlePath));
  const errs = [];
  let importCount = 0;

  for (const node of bundleMod.ast.program.body) {
    if (node.type !== "ImportDeclaration") continue;
    importCount += 1;
    const spec = node.source.value;
    if (!isRelativeSpecifier(spec)) continue;

    const line = node.loc?.start.line ?? 0;
    const resolved = resolveRelativeModule(bundleDir, spec);
    if (!resolved) {
      errs.push(`L${line}: module not found for import "${spec}"`);
      continue;
    }

    const targetMod = parseFileCached(resolved);
    if (targetMod.parseErrors.length > 0) {
      const sample = targetMod.parseErrors.slice(0, 2).join(" | ");
      errs.push(
        `L${line}: imported module "${spec}" has ${targetMod.parseErrors.length} parse error(s): ${sample}`,
      );
      continue;
    }

    const exports = getStaticExports(resolved);
    for (const specifier of node.specifiers) {
      if (specifier.type === "ImportDefaultSpecifier") {
        if (!exports.has("default")) {
          errs.push(`L${line}: "${spec}" does not have a default export`);
        }
      } else if (specifier.type === "ImportSpecifier") {
        const importedName =
          specifier.imported.name ?? specifier.imported.value;
        if (!exports.has(importedName)) {
          errs.push(
            `L${line}: "${spec}" does not statically export "${importedName}"`,
          );
        }
      }
    }
  }

  if (errs.length > 0) {
    return {
      check: {
        name,
        ok: false,
        detail: `${errs.length} problem(s) across ${importCount} import(s)`,
      },
      errors: errs.map((e) => `[${name}] ${e}`),
    };
  }
  return {
    check: {
      name,
      ok: true,
      detail: `all ${importCount} import declaration(s) resolved with valid static exports`,
    },
    errors: [],
  };
}

function checkUnresolvedDiff({
  bundlePath,
  officialBundlePath,
  parseFileCached,
}) {
  const name = "unresolved-diff";
  if (!officialBundlePath) {
    return {
      check: {
        name,
        ok: true,
        detail: "skipped (no officialBundlePath provided)",
      },
      errors: [],
    };
  }

  const delivMod = parseFileCached(bundlePath);
  if (!delivMod.exists || !delivMod.ast) {
    const msg = "js/Bundle.js could not be parsed for unresolved diff";
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }
  if (delivMod.parseErrors.length > 0) {
    const sample = delivMod.parseErrors.slice(0, 2).join(" | ");
    const msg = `js/Bundle.js has ${delivMod.parseErrors.length} parse error(s): ${sample}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const officialMod = parseFileCached(officialBundlePath);
  if (!officialMod.exists || !officialMod.ast) {
    const msg = `official bundle could not be parsed: ${officialBundlePath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }
  if (officialMod.parseErrors.length > 0) {
    const sample = officialMod.parseErrors.slice(0, 2).join(" | ");
    const msg = `official bundle has ${officialMod.parseErrors.length} parse error(s): ${sample}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const delivUnresolved = collectUnresolvedIdentifiers(delivMod.ast);
  const officialUnresolved = collectUnresolvedIdentifiers(officialMod.ast);
  const sideEffectProvided = collectSideEffectProvided(
    bundlePath,
    delivMod.ast,
    parseFileCached,
  );

  const newUnresolved = [...delivUnresolved.keys()]
    .filter(
      (ident) =>
        !officialUnresolved.has(ident) &&
        !sideEffectProvided.has(ident) &&
        !STANDARD_WEB_GLOBALS.has(ident),
    )
    .sort();

  if (newUnresolved.length > 0) {
    const formatted = newUnresolved.map((ident) => {
      const lines = delivUnresolved.get(ident) ?? [];
      const lineStr = lines.map((l) => `L${l}`).join(", ");
      return `${ident} (${lineStr})`;
    });
    const detail = `${newUnresolved.length} new unresolved identifier(s): ${formatted.join(", ")}`;
    return {
      check: { name, ok: false, detail },
      errors: [`[${name}] ${detail}`],
    };
  }

  return {
    check: {
      name,
      ok: true,
      detail: `0 new unresolved identifiers (deliverable=${delivUnresolved.size}, official=${officialUnresolved.size}, sideEffectProvided=${sideEffectProvided.size})`,
    },
    errors: [],
  };
}

function checkSearchIndex({ moduleDir }) {
  const name = "search-index";
  const indexPath = path.join(moduleDir, "search", "index-foundry.json");
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    const msg = `search/index-foundry.json not found at ${indexPath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  } catch (err) {
    const msg = `search/index-foundry.json is invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  if (Array.isArray(data)) {
    if (data.length === 0) {
      const msg = "search/index-foundry.json array is empty";
      return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
    }
    return {
      check: { name, ok: true, detail: `valid JSON array (${data.length} entries)` },
      errors: [],
    };
  }

  if (data !== null && typeof data === "object") {
    if (Array.isArray(data.x)) {
      if (data.x.length === 0) {
        const msg = "search/index-foundry.json x array is empty";
        return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
      }
      return {
        check: { name, ok: true, detail: `valid JSON object (${data.x.length} entries)` },
        errors: [],
      };
    }
    const keyCount = Object.keys(data).length;
    if (keyCount === 0) {
      const msg = "search/index-foundry.json object is empty";
      return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
    }
    return {
      check: { name, ok: true, detail: `valid JSON object (${keyCount} keys)` },
      errors: [],
    };
  }

  const msg = `search/index-foundry.json must be a non-empty array or object, got ${data === null ? "null" : typeof data}`;
  return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
}

async function checkZipArchive({ moduleDir, zipPath }) {
  const name = "zip-archive";
  if (!zipPath) {
    return {
      check: { name, ok: true, detail: "skipped (no zipPath provided)" },
      errors: [],
    };
  }

  if (!fs.existsSync(zipPath) || !fs.statSync(zipPath).isFile()) {
    const msg = `zip file not found at ${zipPath}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  let entries;
  try {
    entries = await listZipEntries(zipPath);
  } catch (err) {
    const msg = `failed to list zip entries: ${err instanceof Error ? err.message : String(err)}`;
    return { check: { name, ok: false, detail: msg }, errors: [`[${name}] ${msg}`] };
  }

  const errs = [];
  if (entries.length === 0) {
    errs.push("zip archive has no entries");
  }

  const badRoot = [];
  const backslashes = [];
  const nodeModules = [];
  const traversal = [];
  for (const entry of entries) {
    if (entry.includes("\\")) {
      backslashes.push(entry);
    }
    if (!entry.startsWith(ZIP_ROOT_PREFIX)) {
      badRoot.push(entry);
    }
    const segments = entry.split(/[\\/]/);
    if (segments.includes("node_modules")) {
      nodeModules.push(entry);
    }
    if (segments.includes("..")) {
      traversal.push(entry);
    }
  }

  if (backslashes.length > 0) {
    errs.push(
      `found ${backslashes.length} entr(ies) with backslash separator (sample: ${backslashes.slice(0, 3).join(", ")})`,
    );
  }
  if (badRoot.length > 0) {
    errs.push(
      `found ${badRoot.length} entr(ies) outside "${ZIP_ROOT_PREFIX}" (sample: ${badRoot.slice(0, 3).join(", ")})`,
    );
  }
  if (traversal.length > 0) {
    errs.push(
      `found ${traversal.length} entr(ies) with path-traversal segment ".." (sample: ${traversal.slice(0, 3).join(", ")})`,
    );
  }
  if (nodeModules.length > 0) {
    errs.push(
      `found ${nodeModules.length} leaked node_modules entr(ies) (sample: ${nodeModules.slice(0, 3).join(", ")})`,
    );
  }

  const diskManifestPath = path.join(moduleDir, "module.json");
  if (!fs.existsSync(diskManifestPath) || !fs.statSync(diskManifestPath).isFile()) {
    errs.push(`disk module.json not found for zip comparison at ${diskManifestPath}`);
  } else {
    try {
      const zipManifestText = await readZipEntryText(zipPath, ZIP_MANIFEST_ENTRY);
      const diskManifestBytes = fs.readFileSync(diskManifestPath);
      if (!Buffer.from(zipManifestText, "utf8").equals(diskManifestBytes)) {
        errs.push(
          `${ZIP_MANIFEST_ENTRY} does not match ${diskManifestPath} byte-for-byte`,
        );
      }
    } catch (err) {
      errs.push(
        `failed to read ${ZIP_MANIFEST_ENTRY} from zip: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (errs.length > 0) {
    return {
      check: { name, ok: false, detail: errs.join("; ") },
      errors: errs.map((e) => `[${name}] ${e}`),
    };
  }
  return {
    check: {
      name,
      ok: true,
      detail: `${entries.length} POSIX entries under ${ZIP_ROOT_PREFIX}, 0 node_modules, manifest byte-exact`,
    },
    errors: [],
  };
}

export async function verifyBuild({
  moduleDir,
  overlayDir,
  officialBundlePath,
  zipPath,
  expectedRepo,
  expectedVersion,
  expectedTrack,
}) {
  const parseFileCached = createModuleParser();
  const bundlePath = path.join(moduleDir, "js", "Bundle.js");
  const renderPath = path.join(moduleDir, "js", "5et", "render.js");

  const results = [
    checkManifest({ moduleDir, expectedRepo, expectedVersion, expectedTrack }),
    checkOverlayCss({ moduleDir, overlayDir }),
    checkRenderHullQuote({ moduleDir }),
    checkAstSyntax({ bundlePath, renderPath, parseFileCached }),
    checkImportsIntegrity({ bundlePath, parseFileCached }),
    checkUnresolvedDiff({ bundlePath, officialBundlePath, parseFileCached }),
    checkSearchIndex({ moduleDir }),
    await checkZipArchive({ moduleDir, zipPath }),
  ];

  const checks = results.map((r) => r.check);
  const errors = results.flatMap((r) => r.errors);
  return {
    ok: errors.length === 0,
    checks,
    errors,
  };
}

function formatReport(result) {
  const nameWidth = Math.max(...result.checks.map((c) => c.name.length));
  const lines = [];
  for (const check of result.checks) {
    const tag = check.ok ? "[PASS]" : "[FAIL]";
    lines.push(`${tag} ${check.name.padEnd(nameWidth)}  ${check.detail}`);
  }
  if (result.errors.length > 0) {
    lines.push("");
    lines.push(`Errors (${result.errors.length}):`);
    for (const err of result.errors) {
      lines.push(`  - ${err}`);
    }
  }
  return `${lines.join("\n")}\n`;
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
      "overlay-dir": { type: "string", default: "overlay" },
      "official-bundle": { type: "string" },
      zip: { type: "string" },
      repo: { type: "string" },
      version: { type: "string" },
      track: { type: "string" },
    },
    strict: true,
  });

  const requiredFlags = ["module-dir", "repo", "version", "track"];
  for (const flag of requiredFlags) {
    if (!values[flag]) {
      throw new Error(`Missing required flag --${flag}`);
    }
  }

  const result = await verifyBuild({
    moduleDir: values["module-dir"],
    overlayDir: values["overlay-dir"],
    officialBundlePath: values["official-bundle"],
    zipPath: values.zip,
    expectedRepo: values.repo,
    expectedVersion: values.version,
    expectedTrack: values.track,
  });

  process.stdout.write(formatReport(result));
  process.exitCode = result.ok ? 0 : 1;
}

if (isMainModule()) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
