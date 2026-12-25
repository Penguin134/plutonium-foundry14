import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { downloadCached, fetchJsonCached } from "./lib/fetch.mjs";
import { createZip, extractZip } from "./lib/archive.mjs";
import { validateReleaseVersion } from "./lib/version.mjs";
import { applyPatches } from "./apply-patches.mjs";
import { verifyBuild } from "./verify.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_OVERLAY_DIR = path.join(REPO_ROOT, "overlay");
const MODULE_ID = "plutonium-cn";

function sanitizePathSegment(value) {
  return String(value).replace(/[<>:"/\\|?*]/g, "_");
}

function findModuleRoot(extractDir, preferredFolderName) {
  const absExtract = path.resolve(extractDir);
  if (!fs.existsSync(absExtract) || !fs.statSync(absExtract).isDirectory()) {
    throw new Error(`Extract directory does not exist: "${absExtract}"`);
  }

  if (fs.existsSync(path.join(absExtract, "module.json"))) {
    return absExtract;
  }

  if (preferredFolderName) {
    const preferred = path.join(absExtract, preferredFolderName);
    if (fs.existsSync(path.join(preferred, "module.json"))) {
      return preferred;
    }
  }

  const candidates = [];
  const queue = [{ dir: absExtract, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === "node_modules" || entry.name === "__MACOSX") continue;
      const childDir = path.join(dir, entry.name);
      if (fs.existsSync(path.join(childDir, "module.json"))) {
        candidates.push({ dir: childDir, name: entry.name, depth: depth + 1 });
      } else {
        queue.push({ dir: childDir, depth: depth + 1 });
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error(`Could not locate module.json inside "${absExtract}"`);
  }

  candidates.sort((a, b) => {
    const aPref = a.name === preferredFolderName ? 0 : 1;
    const bPref = b.name === preferredFolderName ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.dir.localeCompare(b.dir);
  });

  if (
    candidates.length > 1 &&
    candidates[0].name !== preferredFolderName &&
    candidates[0].depth === candidates[1].depth
  ) {
    throw new Error(
      `Multiple module.json directories found inside "${absExtract}": ${candidates.map((c) => path.relative(absExtract, c.dir)).join(", ")}`,
    );
  }

  return candidates[0].dir;
}

function resetDir(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
  fs.mkdirSync(dirPath, { recursive: true });
}

function loadConfig(configPath) {
  const absConfig = path.resolve(configPath);
  if (!fs.existsSync(absConfig)) {
    throw new Error(`Config file not found: "${absConfig}"`);
  }
  return JSON.parse(fs.readFileSync(absConfig, "utf8"));
}

function formatVerifyChecks(verifyResult) {
  const nameWidth = Math.max(...verifyResult.checks.map((c) => c.name.length));
  const lines = verifyResult.checks.map((check) => {
    const tag = check.ok ? "[PASS]" : "[FAIL]";
    return `${tag} ${check.name.padEnd(nameWidth)}  ${check.detail}`;
  });
  if (verifyResult.errors.length > 0) {
    lines.push("");
    lines.push(`Verification errors (${verifyResult.errors.length}):`);
    for (const err of verifyResult.errors) {
      lines.push(`  - ${err}`);
    }
  }
  return lines.join("\n");
}

function formatBuildSummary({
  track,
  repo,
  releaseVersion,
  communityTag,
  officialTag,
  zipPath,
  patchReport,
  verifyResult,
}) {
  const lines = [
    `Build: ${MODULE_ID} ${releaseVersion} (track=${track}, repo=${repo})`,
    `Upstream: community=${communityTag ?? "n/a"}, official=${officialTag}`,
  ];
  if (zipPath && fs.existsSync(zipPath)) {
    const sizeBytes = fs.statSync(zipPath).size;
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);
    lines.push(`Zip: ${zipPath} (${sizeBytes} bytes, ${sizeMb} MB)`);
  } else {
    lines.push("Zip: skipped");
  }
  lines.push("");
  lines.push("Patches:");
  for (const patch of patchReport.patches) {
    lines.push(`  - [${patch.status}] ${patch.id}: ${patch.detail}`);
  }
  lines.push("");
  lines.push("Verification:");
  lines.push(formatVerifyChecks(verifyResult));
  return `${lines.join("\n")}\n`;
}

async function executeBuild({
  configPath = "upstream.json",
  track,
  releaseVersion,
  communityTag,
  officialTag,
  refCommunityTag,
  refOfficialTag,
  mirrorRef,
  mirrorDir,
  cacheDir = ".cache",
  distDir = "dist",
  skipZip = false,
} = {}) {
  const config = loadConfig(configPath);
  const effectiveTrack = track ?? config.track;
  const effectiveReleaseVersion = releaseVersion ?? config.releaseVersion;
  const effectiveCommunityTag = communityTag ?? config.community?.tag;
  const effectiveOfficialTag = officialTag ?? config.official?.tag;
  const effectiveRefCommunityTag =
    refCommunityTag ?? config.portFallback?.referenceCommunityTag;
  const effectiveRefOfficialTag =
    refOfficialTag ?? config.portFallback?.referenceOfficialTag;
  const effectiveMirrorRef = mirrorRef ?? config.portFallback?.mirrorRef;

  const versionCheck = validateReleaseVersion(
    effectiveReleaseVersion,
    effectiveTrack,
  );
  if (!versionCheck.ok) {
    throw new Error(versionCheck.error);
  }

  const absCacheDir = path.resolve(cacheDir);
  const absDistDir = path.resolve(distDir);
  const moduleDir = path.join(absDistDir, MODULE_ID);
  const overlayDir = DEFAULT_OVERLAY_DIR;

  if (effectiveTrack === "official-port") {
    let portMod;
    try {
      portMod = await import("./port-official.mjs");
    } catch (err) {
      if (
        err?.code === "ERR_MODULE_NOT_FOUND" &&
        String(err.message).includes("port-official.mjs")
      ) {
        throw new Error(
          'Track "official-port" requires scripts/port-official.mjs (not yet implemented).',
          { cause: err },
        );
      }
      throw err;
    }

    if (typeof portMod.portOfficial !== "function") {
      throw new Error("scripts/port-official.mjs does not export portOfficial");
    }

    throw new Error(
      `Track "official-port" orchestration is not wired in scripts/build.mjs yet (received refCommunityTag=${effectiveRefCommunityTag}, refOfficialTag=${effectiveRefOfficialTag}, mirrorRef=${effectiveMirrorRef}, mirrorDir=${mirrorDir ?? "none"}).`,
    );
  }

  if (!effectiveCommunityTag) {
    throw new Error("Missing community tag (config.community.tag or --community-tag)");
  }
  if (!effectiveOfficialTag) {
    throw new Error("Missing official tag (config.official.tag or --official-tag)");
  }

  const communityUrl = `https://github.com/${config.community.repo}/releases/download/${effectiveCommunityTag}/${config.community.asset}`;
  const officialUrl = `https://github.com/${config.official.repo}/releases/download/${effectiveOfficialTag}/${config.official.asset}`;
  const officialManifestUrl = `https://github.com/${config.official.repo}/releases/download/${effectiveOfficialTag}/${config.official.manifestAsset}`;

  const safeCommunityTag = sanitizePathSegment(effectiveCommunityTag);
  const safeOfficialTag = sanitizePathSegment(effectiveOfficialTag);

  const communityZipPath = path.join(
    absCacheDir,
    "downloads",
    `community-${safeCommunityTag}`,
    config.community.asset,
  );
  const officialZipPath = path.join(
    absCacheDir,
    "downloads",
    `official-${safeOfficialTag}`,
    config.official.asset,
  );
  const officialManifestCachePath = path.join(
    absCacheDir,
    "downloads",
    `official-${safeOfficialTag}`,
    config.official.manifestAsset,
  );

  await downloadCached(communityUrl, communityZipPath);
  await downloadCached(officialUrl, officialZipPath);
  const officialManifest = await fetchJsonCached(
    officialManifestUrl,
    officialManifestCachePath,
  );

  const communityExtractDir = path.join(
    absCacheDir,
    "extracted",
    `community-${safeCommunityTag}`,
  );
  const officialExtractDir = path.join(
    absCacheDir,
    "extracted",
    `official-${safeOfficialTag}`,
  );
  resetDir(communityExtractDir);
  resetDir(officialExtractDir);

  await extractZip(communityZipPath, communityExtractDir);
  await extractZip(officialZipPath, officialExtractDir);

  const communityRoot = findModuleRoot(communityExtractDir, MODULE_ID);
  const officialRoot = findModuleRoot(officialExtractDir, "plutonium");
  const officialBundlePath = path.join(officialRoot, "js", "Bundle.js");
  if (!fs.existsSync(officialBundlePath)) {
    throw new Error(
      `Official Bundle.js not found after extraction: "${officialBundlePath}"`,
    );
  }

  fs.mkdirSync(absDistDir, { recursive: true });
  resetDir(moduleDir);
  fs.cpSync(communityRoot, moduleDir, { recursive: true, force: true });

  const patchReport = await applyPatches({
    moduleDir,
    overlayDir,
    officialDir: officialRoot,
    officialManifest,
    repo: config.repo,
    releaseVersion: effectiveReleaseVersion,
    track: effectiveTrack,
    syncFromOfficial: config.syncFromOfficial,
  });

  const patchedManifestPath = path.join(moduleDir, "module.json");
  const patchedManifestBytes = fs.readFileSync(patchedManifestPath);
  const manifestPath = path.join(absDistDir, "module.json");
  const manifestFoundry14Path = path.join(absDistDir, "module-foundry14.json");
  const reportPath = path.join(absDistDir, "patch-report.json");

  fs.writeFileSync(manifestPath, patchedManifestBytes);
  fs.writeFileSync(manifestFoundry14Path, patchedManifestBytes);
  fs.writeFileSync(reportPath, `${JSON.stringify(patchReport, null, 2)}\n`, "utf8");

  let zipPath = null;
  if (!skipZip) {
    zipPath = path.join(absDistDir, `${MODULE_ID}.zip`);
    await createZip(moduleDir, MODULE_ID, zipPath);
  }

  const verifyResult = await verifyBuild({
    moduleDir,
    overlayDir,
    officialBundlePath,
    zipPath: zipPath ?? undefined,
    expectedRepo: config.repo,
    expectedVersion: effectiveReleaseVersion,
    expectedTrack: effectiveTrack,
  });

  return {
    result: {
      distDir: absDistDir,
      moduleDir,
      zipPath,
      manifestPath,
      reportPath,
      patchReport,
      verifyResult,
    },
    meta: {
      track: effectiveTrack,
      repo: config.repo,
      releaseVersion: effectiveReleaseVersion,
      communityTag: effectiveCommunityTag,
      officialTag: effectiveOfficialTag,
    },
  };
}

export async function runBuild(options = {}) {
  const { result } = await executeBuild(options);
  return result;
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
      config: { type: "string", default: "upstream.json" },
      track: { type: "string" },
      "release-version": { type: "string" },
      "community-tag": { type: "string" },
      "official-tag": { type: "string" },
      "ref-community-tag": { type: "string" },
      "ref-official-tag": { type: "string" },
      "mirror-ref": { type: "string" },
      "mirror-dir": { type: "string" },
      "cache-dir": { type: "string", default: ".cache" },
      "dist-dir": { type: "string", default: "dist" },
      "skip-zip": { type: "boolean", default: false },
    },
    strict: true,
  });

  const { result, meta } = await executeBuild({
    configPath: values.config,
    track: values.track,
    releaseVersion: values["release-version"],
    communityTag: values["community-tag"],
    officialTag: values["official-tag"],
    refCommunityTag: values["ref-community-tag"],
    refOfficialTag: values["ref-official-tag"],
    mirrorRef: values["mirror-ref"],
    mirrorDir: values["mirror-dir"],
    cacheDir: values["cache-dir"],
    distDir: values["dist-dir"],
    skipZip: values["skip-zip"],
  });

  process.stdout.write(
    formatBuildSummary({
      ...meta,
      zipPath: result.zipPath,
      patchReport: result.patchReport,
      verifyResult: result.verifyResult,
    }),
  );
  process.exitCode = result.verifyResult.ok ? 0 : 1;
}

if (isMainModule()) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
