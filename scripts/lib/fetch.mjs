import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function downloadCached(
  url,
  cacheFilePath,
  { force = false, retries = 3 } = {},
) {
  if (!force && fs.existsSync(cacheFilePath)) {
    return cacheFilePath;
  }

  fs.mkdirSync(path.dirname(cacheFilePath), { recursive: true });
  const partPath = `${cacheFilePath}.part`;
  const maxAttempts = Math.max(1, retries);
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": "plutonium-foundry14-builder" },
      });

      if (!res.ok) {
        const retryable = res.status >= 500 || res.status === 429;
        await res.body?.cancel();
        if (retryable && attempt < maxAttempts) {
          await sleep(200 * 2 ** (attempt - 1));
          continue;
        }
        throw new Error(
          `Failed to download ${url}: HTTP ${res.status} ${res.statusText}`,
        );
      }

      if (!res.body) {
        throw new Error(`Empty response body for ${url}`);
      }

      const fileStream = fs.createWriteStream(partPath);
      await pipeline(Readable.fromWeb(res.body), fileStream);
      fs.renameSync(partPath, cacheFilePath);
      return cacheFilePath;
    } catch (err) {
      lastError = err;
      if (fs.existsSync(partPath)) {
        fs.unlinkSync(partPath);
      }
      if (attempt < maxAttempts && !/^Failed to download .*: HTTP 4\d\d/.test(err.message)) {
        await sleep(200 * 2 ** (attempt - 1));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export async function fetchJsonCached(url, cacheFilePath, opts) {
  const filePath = await downloadCached(url, cacheFilePath, opts);
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    throw err;
  }
}
