import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  expectedTagForVersion,
  validateReleaseVersion,
} from "./lib/version.mjs";

const ROLLBOX_STYLE = "./css/patch-rollbox-min.css";
const MAIN_STYLE = "./css/main.css";
const PILL_SYMBOL = "PILL_STATE__IGNORE";

const FILTER_CONSTANTS_IMPORT_RE =
  /(\bimport\s*\{)([^}]*)(\}\s*from\s*(["'])\.\/5et\/filter\/filter-constants\.js\4[ \t]*;?)/g;
const IMPORT_STATEMENT_RE =
  /\bimport\s*(?:\{[^}]*\}\s*from\s*|\*\s*as\s*[\w$]+\s+from\s*|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s*as\s*[\w$]+))?\s+from\s*)?(["'])[^"']+\1[ \t]*;?/g;
const BARE_HULL_RE = /getSectionTitle_\(船体\)/g;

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

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\r\n]*/g, "");
}

function exportsSymbol(source, symbolName) {
  const declRe = new RegExp(`\\bexport\\s+(?:const|let|var)\\s+${symbolName}\\b`);
  if (declRe.test(source)) {
    return true;
  }

  const exportBlockRe = /\bexport\s*\{([^}]*)\}/g;
  for (const match of source.matchAll(exportBlockRe)) {
    const cleaned = stripComments(match[1]);
    const items = cleaned
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of items) {
      const parts = item.split(/\s+as\s+/);
      const exportedName = (parts[1] ?? parts[0]).trim();
      if (exportedName === symbolName) {
        return true;
      }
    }
  }

  return false;
}

function parseImportSpecifiers(rawInner) {
  return stripComments(rawInner)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function importedNameOf(specifier) {
  return specifier.split(/\s+as\s+/)[0].trim();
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

function applyPillStateIgnore(moduleDir) {
  const bundlePath = path.join(moduleDir, "js", "Bundle.js");
  if (!fs.existsSync(bundlePath)) {
    return {
      id: "pill-state-ignore",
      status: "skipped",
      detail: "js/Bundle.js not found.",
    };
  }

  const bundleText = fs.readFileSync(bundlePath, "utf8");
  const matches = [...bundleText.matchAll(FILTER_CONSTANTS_IMPORT_RE)];

  for (const match of matches) {
    const specs = parseImportSpecifiers(match[2]);
    if (specs.some((spec) => importedNameOf(spec) === PILL_SYMBOL)) {
      return {
        id: "pill-state-ignore",
        status: "already-fixed",
        detail: `${PILL_SYMBOL} is already imported from ./5et/filter/filter-constants.js.`,
      };
    }
  }

  const bodyText = bundleText.replace(IMPORT_STATEMENT_RE, "");
  if (!new RegExp(`\\b${PILL_SYMBOL}\\b`).test(bodyText)) {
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

  if (matches.length === 0) {
    throw new Error(
      `js/Bundle.js references ${PILL_SYMBOL} (exported by js/5et/filter/filter-constants.js), but no matching import statement from "./5et/filter/filter-constants.js" was found.`,
    );
  }

  const targetMatch = matches[0];
  const originalInner = targetMatch[2];
  const specifiers = parseImportSpecifiers(originalInner);
  specifiers.push(PILL_SYMBOL);
  specifiers.sort((a, b) => compareCodeUnits(importedNameOf(a), importedNameOf(b)));

  const eol = bundleText.includes("\r\n") ? "\r\n" : "\n";
  const nextInner = formatImportSpecifiers(originalInner, specifiers, eol);
  const replacement = `${targetMatch[1]}${nextInner}${targetMatch[3]}`;
  const updated =
    bundleText.slice(0, targetMatch.index) +
    replacement +
    bundleText.slice(targetMatch.index + targetMatch[0].length);

  fs.writeFileSync(bundlePath, updated, "utf8");
  return {
    id: "pill-state-ignore",
    status: "applied",
    detail: `Added ${PILL_SYMBOL} to ./5et/filter/filter-constants.js import in js/Bundle.js.`,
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

  const patches = [
    applyOverlayCopy(moduleDir, overlayDir),
    applyOfficialCssSync(moduleDir, officialDir, track, syncFromOfficial),
    applyPillStateIgnore(moduleDir),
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
