import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const DEFAULT_DIST_DIR = "dist/plutonium-cn";
const DEFAULT_TARGET_DIR =
  "D:\\Users\\Administrator\\AppData\\Local\\FoundryVTT\\Data\\modules\\plutonium-cn";
const EXPECTED_MODULE_ID = "plutonium-cn";

function countFilesRecursive(dirPath) {
  let count = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      count += countFilesRecursive(fullPath);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

function readAndValidateDistManifest(absDistDir) {
  if (!fs.existsSync(absDistDir) || !fs.statSync(absDistDir).isDirectory()) {
    throw new Error(`Dist module directory does not exist: "${absDistDir}"`);
  }

  const manifestPath = path.join(absDistDir, "module.json");
  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    throw new Error(`Dist module.json not found: "${manifestPath}"`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(
      `Dist module.json is not valid JSON ("${manifestPath}"): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error(`Dist module.json must be a JSON object: "${manifestPath}"`);
  }
  if (manifest.id !== EXPECTED_MODULE_ID) {
    throw new Error(
      `Expected dist module.json id "${EXPECTED_MODULE_ID}", got ${JSON.stringify(manifest.id)}`,
    );
  }
  if (typeof manifest.version !== "string" || manifest.version.trim().length === 0) {
    throw new Error(
      `Expected non-empty dist module.json version, got ${JSON.stringify(manifest.version)}`,
    );
  }

  return manifest;
}

export async function installLocal({ distModuleDir, targetDir }) {
  if (!distModuleDir) {
    throw new Error("Missing required distModuleDir");
  }
  if (!targetDir) {
    throw new Error("Missing required targetDir");
  }

  const absDist = path.resolve(distModuleDir);
  const absTarget = path.resolve(targetDir);
  if (path.dirname(absTarget) === absTarget) {
    throw new Error(`Refusing to install into filesystem root: "${absTarget}"`);
  }
  if (absDist === absTarget) {
    throw new Error(`distModuleDir and targetDir must differ: "${absTarget}"`);
  }

  const manifest = readAndValidateDistManifest(absDist);
  const parentDir = path.dirname(absTarget);
  fs.mkdirSync(parentDir, { recursive: true });

  const targetStorageDir = path.join(absTarget, "storage");
  let preservedStorageFiles = 0;
  let backupDir = null;
  let stageDir = null;
  let oldTargetDir = null;
  let swapped = false;

  try {
    if (
      fs.existsSync(targetStorageDir) &&
      fs.statSync(targetStorageDir).isDirectory()
    ) {
      preservedStorageFiles = countFilesRecursive(targetStorageDir);
      if (preservedStorageFiles > 0) {
        backupDir = fs.mkdtempSync(
          path.join(parentDir, ".plutonium-cn-storage-backup-"),
        );
        fs.cpSync(targetStorageDir, backupDir, {
          recursive: true,
          force: true,
        });
      }
    }

    stageDir = fs.mkdtempSync(path.join(parentDir, ".plutonium-cn-stage-"));
    fs.cpSync(absDist, stageDir, { recursive: true, force: true });

    if (backupDir) {
      const stagedStorageDir = path.join(stageDir, "storage");
      fs.mkdirSync(stagedStorageDir, { recursive: true });
      fs.cpSync(backupDir, stagedStorageDir, {
        recursive: true,
        force: true,
      });
    }

    if (fs.existsSync(absTarget)) {
      oldTargetDir = path.join(
        parentDir,
        `.plutonium-cn-old-${process.pid}-${Date.now()}`,
      );
      fs.renameSync(absTarget, oldTargetDir);
    }

    fs.renameSync(stageDir, absTarget);
    swapped = true;
    stageDir = null;
  } catch (err) {
    if (!swapped && oldTargetDir && fs.existsSync(oldTargetDir) && !fs.existsSync(absTarget)) {
      try {
        fs.renameSync(oldTargetDir, absTarget);
        oldTargetDir = null;
      } catch {
        // Keep oldTargetDir path visible in error message for manual recovery.
      }
    }
    if (!swapped && stageDir && fs.existsSync(stageDir)) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
        stageDir = null;
      } catch {
        // Keep stageDir path visible in error message for manual cleanup.
      }
    }
    const recoveryNotes = [];
    if (backupDir) {
      recoveryNotes.push(`storage backup preserved at "${backupDir}"`);
    }
    if (oldTargetDir && fs.existsSync(oldTargetDir)) {
      recoveryNotes.push(`previous target preserved at "${oldTargetDir}"`);
    }
    if (!swapped && stageDir && fs.existsSync(stageDir)) {
      recoveryNotes.push(`staging dir could not be removed at "${stageDir}"`);
    }
    const suffix = recoveryNotes.length > 0 ? ` (${recoveryNotes.join("; ")})` : "";
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Local install failed: ${msg}${suffix}`, { cause: err });
  }

  if (oldTargetDir && fs.existsSync(oldTargetDir)) {
    fs.rmSync(oldTargetDir, { recursive: true, force: true });
  }
  if (backupDir && fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }

  return {
    preservedStorageFiles,
    installedVersion: manifest.version,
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
      "dist-dir": { type: "string", default: DEFAULT_DIST_DIR },
      "target-dir": { type: "string", default: DEFAULT_TARGET_DIR },
    },
    strict: true,
  });

  const result = await installLocal({
    distModuleDir: values["dist-dir"],
    targetDir: values["target-dir"],
  });

  process.stdout.write(
    `Installed plutonium-cn ${result.installedVersion} to ${path.resolve(values["target-dir"])} (preserved ${result.preservedStorageFiles} storage file(s))\n`,
  );
}

if (isMainModule()) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
