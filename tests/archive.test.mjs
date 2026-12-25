import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  createZip,
  extractZip,
  extractTarGz,
  listZipEntries,
  readZipEntryText,
} from "../scripts/lib/archive.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("createZip emits single POSIX root folder and round-trips via extractZip/listZipEntries/readZipEntryText", async (t) => {
  const tmp = makeTempDir("pf14-zip-test-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const srcDir = path.join(tmp, "src");
  fs.mkdirSync(path.join(srcDir, "css"), { recursive: true });
  const moduleJson = JSON.stringify({ id: "plutonium-cn", version: "2.20.7.cn.1.1" }, null, 2);
  const patchCss = ".rollbox { padding-right: 0; }\n";
  fs.writeFileSync(path.join(srcDir, "module.json"), moduleJson, "utf8");
  fs.writeFileSync(path.join(srcDir, "css", "patch.css"), patchCss, "utf8");

  const zipPath = path.join(tmp, "out", "plutonium-cn.zip");
  await createZip(srcDir, "plutonium-cn", zipPath);
  assert.equal(fs.existsSync(zipPath), true);

  const entries = await listZipEntries(zipPath);
  assert.ok(entries.length >= 2, `Expected at least 2 zip entries, got ${entries.length}`);
  for (const entry of entries) {
    assert.equal(
      entry.includes("\\"),
      false,
      `Entry must not contain backslash: ${entry}`,
    );
    assert.equal(
      entry.startsWith("plutonium-cn/"),
      true,
      `Entry must start with plutonium-cn/: ${entry}`,
    );
    assert.equal(
      entry.startsWith("./"),
      false,
      `Entry must not start with ./: ${entry}`,
    );
  }
  assert.ok(entries.includes("plutonium-cn/module.json"));
  assert.ok(entries.includes("plutonium-cn/css/patch.css"));

  const readManifest = await readZipEntryText(zipPath, "plutonium-cn/module.json");
  assert.equal(readManifest, moduleJson);

  const readCss = await readZipEntryText(zipPath, "plutonium-cn/css/patch.css");
  assert.equal(readCss, patchCss);

  const extractDir = path.join(tmp, "extracted");
  await extractZip(zipPath, extractDir);
  assert.equal(
    fs.readFileSync(path.join(extractDir, "plutonium-cn", "module.json"), "utf8"),
    moduleJson,
  );
  assert.equal(
    fs.readFileSync(path.join(extractDir, "plutonium-cn", "css", "patch.css"), "utf8"),
    patchCss,
  );
});

test("extractTarGz round-trips nested files created by tar -czf", async (t) => {
  const tmp = makeTempDir("pf14-tgz-test-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const srcParent = path.join(tmp, "src");
  const pkgDir = path.join(srcParent, "mirror-main", "data");
  fs.mkdirSync(pkgDir, { recursive: true });
  const payload = JSON.stringify({ name: "火球术", eng: "Fireball" });
  fs.writeFileSync(path.join(pkgDir, "spells.json"), payload, "utf8");

  const tgzPath = path.join(tmp, "mirror.tar.gz");
  const tarCmd = process.platform === "win32" ? "tar.exe" : "tar";
  execFileSync(tarCmd, ["-czf", tgzPath, "-C", srcParent, "mirror-main"]);

  const destDir = path.join(tmp, "extracted");
  await extractTarGz(tgzPath, destDir);
  assert.equal(
    fs.readFileSync(path.join(destDir, "mirror-main", "data", "spells.json"), "utf8"),
    payload,
  );
});

test("createZip preserves pre-existing outZipPath when sourceDir is missing or not a directory", async (t) => {
  const tmp = makeTempDir("pf14-zip-preserve-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const existingZip = path.join(tmp, "plutonium-cn.zip");
  const sentinel = Buffer.from("existing-archive-bytes");
  fs.writeFileSync(existingZip, sentinel);

  const missingDir = path.join(tmp, "does-not-exist");
  await assert.rejects(() => createZip(missingDir, "plutonium-cn", existingZip));
  assert.deepEqual(fs.readFileSync(existingZip), sentinel);

  const regularFile = path.join(tmp, "not-a-dir.txt");
  fs.writeFileSync(regularFile, "hello", "utf8");
  await assert.rejects(() => createZip(regularFile, "plutonium-cn", existingZip));
  assert.deepEqual(fs.readFileSync(existingZip), sentinel);
});
