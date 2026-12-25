import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === "win32";
const TAR_BIN = IS_WIN ? "tar.exe" : "tar";
const MAX_BUFFER = 64 * 1024 * 1024;

export async function extractZip(zipPath, destDir) {
  const absZip = path.resolve(zipPath);
  const absDest = path.resolve(destDir);
  fs.mkdirSync(absDest, { recursive: true });
  if (IS_WIN) {
    await execFileAsync(TAR_BIN, ["-xf", absZip, "-C", absDest], {
      maxBuffer: MAX_BUFFER,
    });
  } else {
    await execFileAsync("unzip", ["-oq", absZip, "-d", absDest], {
      maxBuffer: MAX_BUFFER,
    });
  }
}

export async function extractTarGz(tarGzPath, destDir) {
  const absTarGz = path.resolve(tarGzPath);
  const absDest = path.resolve(destDir);
  fs.mkdirSync(absDest, { recursive: true });
  await execFileAsync(TAR_BIN, ["-xzf", absTarGz, "-C", absDest], {
    maxBuffer: MAX_BUFFER,
  });
}

export async function createZip(sourceDir, rootFolderName, outZipPath) {
  if (
    !rootFolderName ||
    rootFolderName.includes("/") ||
    rootFolderName.includes("\\") ||
    rootFolderName === "." ||
    rootFolderName === ".."
  ) {
    throw new Error(`Invalid rootFolderName: "${rootFolderName}"`);
  }

  const absSource = path.resolve(sourceDir);
  if (!fs.statSync(absSource).isDirectory()) {
    throw new Error(`Source path is not a directory: "${absSource}"`);
  }

  const absOut = path.resolve(outZipPath);
  const outDir = path.dirname(absOut);
  fs.mkdirSync(outDir, { recursive: true });

  const tmpZipPath = path.join(
    outDir,
    `.${path.basename(absOut)}.${process.pid}.${Date.now()}.tmp.zip`,
  );
  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), "pf14-zip-"));
  try {
    const stagedDir = path.join(tempParent, rootFolderName);
    fs.cpSync(absSource, stagedDir, { recursive: true, force: true });

    if (IS_WIN) {
      await execFileAsync(
        TAR_BIN,
        ["--format=zip", "-cf", tmpZipPath, "-C", tempParent, rootFolderName],
        { maxBuffer: MAX_BUFFER },
      );
    } else {
      await execFileAsync("zip", ["-qr", tmpZipPath, rootFolderName], {
        cwd: tempParent,
        maxBuffer: MAX_BUFFER,
      });
    }
    fs.renameSync(tmpZipPath, absOut);
  } finally {
    if (fs.existsSync(tmpZipPath)) {
      fs.unlinkSync(tmpZipPath);
    }
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
}

/**
 * Returns raw entry names as stored in the zip archive so validators can detect
 * non-POSIX backslashes or unexpected root prefixes.
 */
export async function listZipEntries(zipPath) {
  const absZip = path.resolve(zipPath);
  const { stdout } = IS_WIN
    ? await execFileAsync(TAR_BIN, ["-tf", absZip], {
        maxBuffer: MAX_BUFFER,
        encoding: "utf8",
      })
    : await execFileAsync("unzip", ["-Z1", absZip], {
        maxBuffer: MAX_BUFFER,
        encoding: "utf8",
      });
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
}

export async function readZipEntryText(zipPath, entryPath) {
  const absZip = path.resolve(zipPath);
  const { stdout } = IS_WIN
    ? await execFileAsync(TAR_BIN, ["-xOf", absZip, entryPath], {
        maxBuffer: MAX_BUFFER,
        encoding: "utf8",
      })
    : await execFileAsync("unzip", ["-p", absZip, entryPath], {
        maxBuffer: MAX_BUFFER,
        encoding: "utf8",
      });
  return stdout;
}
