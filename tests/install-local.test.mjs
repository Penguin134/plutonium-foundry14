import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { installLocal } from "../scripts/install-local.mjs";

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pf14-install-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function createDistModule(rootDir, manifest, extraFiles = {}) {
  const distModuleDir = path.join(rootDir, "dist", "plutonium-cn");
  fs.mkdirSync(distModuleDir, { recursive: true });
  if (manifest !== undefined) {
    writeFile(
      path.join(distModuleDir, "module.json"),
      typeof manifest === "string" ? manifest : JSON.stringify(manifest, null, 2),
    );
  }
  for (const [relPath, content] of Object.entries(extraFiles)) {
    writeFile(path.join(distModuleDir, relPath), content);
  }
  return distModuleDir;
}

test("installLocal replaces module files while preserving existing storage/ user files", async (t) => {
  const rootDir = makeTempDir(t);
  const targetDir = path.join(rootDir, "foundry", "Data", "modules", "plutonium-cn");

  writeFile(path.join(targetDir, "stale-old.js"), "// stale\n");
  writeFile(path.join(targetDir, "storage", "user-data.json"), '{"keep":true}');

  const distModuleDir = createDistModule(
    rootDir,
    { id: "plutonium-cn", version: "2.20.7.cn.1.1" },
    { "css/patch-rollbox-min.css": ".rollbox-min { right: 31px; }\n" },
  );

  const result = await installLocal({ distModuleDir, targetDir });

  assert.equal(result.preservedStorageFiles, 1);
  assert.equal(result.installedVersion, "2.20.7.cn.1.1");

  assert.equal(fs.existsSync(path.join(targetDir, "stale-old.js")), false);
  assert.equal(
    fs.readFileSync(path.join(targetDir, "css", "patch-rollbox-min.css"), "utf8"),
    ".rollbox-min { right: 31px; }\n",
  );
  assert.equal(
    fs.readFileSync(path.join(targetDir, "storage", "user-data.json"), "utf8"),
    '{"keep":true}',
  );
  const installedManifest = JSON.parse(
    fs.readFileSync(path.join(targetDir, "module.json"), "utf8"),
  );
  assert.equal(installedManifest.version, "2.20.7.cn.1.1");

  // No leftover backup/stage sibling dirs
  const siblings = fs.readdirSync(path.dirname(targetDir));
  assert.deepEqual(siblings, ["plutonium-cn"]);
});

test("installLocal refuses to touch target when dist module.json is missing or invalid", async (t) => {
  const rootDir = makeTempDir(t);
  const targetDir = path.join(rootDir, "foundry", "Data", "modules", "plutonium-cn");

  writeFile(path.join(targetDir, "existing.js"), "// keep me\n");
  writeFile(path.join(targetDir, "storage", "user-data.json"), '{"keep":true}');

  const cases = [
    { name: "missing", manifest: undefined, pattern: /module\.json/ },
    { name: "malformed", manifest: "{not valid json", pattern: /JSON|module\.json/ },
    {
      name: "wrong-id",
      manifest: { id: "plutonium", version: "2.20.7" },
      pattern: /plutonium-cn/,
    },
    {
      name: "missing-version",
      manifest: { id: "plutonium-cn" },
      pattern: /version/,
    },
  ];

  for (const tc of cases) {
    const caseRoot = path.join(rootDir, `case-${tc.name}`);
    const distModuleDir = createDistModule(caseRoot, tc.manifest, {
      "css/patch-rollbox-min.css": ".x{}\n",
    });

    await assert.rejects(
      () => installLocal({ distModuleDir, targetDir }),
      tc.pattern,
      `Expected rejection for case: ${tc.name}`,
    );

    assert.equal(
      fs.readFileSync(path.join(targetDir, "existing.js"), "utf8"),
      "// keep me\n",
    );
    assert.equal(
      fs.readFileSync(path.join(targetDir, "storage", "user-data.json"), "utf8"),
      '{"keep":true}',
    );
    assert.equal(
      fs.existsSync(path.join(targetDir, "css", "patch-rollbox-min.css")),
      false,
    );
  }
});

test("installLocal creates missing target dir and preserves nested storage files", async (t) => {
  const rootDir = makeTempDir(t);
  const distModuleDir = createDistModule(
    rootDir,
    { id: "plutonium-cn", version: "2.20.7.cn.1.2" },
    {
      "storage/.gitkeep": "",
      "js/entry.js": "export const ok = true;\n",
    },
  );

  const freshTarget = path.join(rootDir, "fresh", "plutonium-cn");
  const freshResult = await installLocal({ distModuleDir, targetDir: freshTarget });
  assert.equal(freshResult.preservedStorageFiles, 0);
  assert.equal(freshResult.installedVersion, "2.20.7.cn.1.2");
  assert.equal(
    fs.readFileSync(path.join(freshTarget, "js", "entry.js"), "utf8"),
    "export const ok = true;\n",
  );

  // Add nested user files inside storage/ and reinstall (including dist's .gitkeep)
  writeFile(path.join(freshTarget, "storage", "a.json"), "1");
  writeFile(path.join(freshTarget, "storage", "nested", "b.json"), "2");
  const reinstallResult = await installLocal({ distModuleDir, targetDir: freshTarget });
  assert.equal(reinstallResult.preservedStorageFiles, 3);
  assert.equal(
    fs.readFileSync(path.join(freshTarget, "storage", "a.json"), "utf8"),
    "1",
  );
  assert.equal(
    fs.readFileSync(path.join(freshTarget, "storage", "nested", "b.json"), "utf8"),
    "2",
  );
});

test("installLocal cleans up stageDir and preserves target and storage on rename failure", async (t) => {
  const realRenameSync = fs.renameSync;

  for (const failOnCall of [1, 2]) {
    const rootDir = makeTempDir(t);
    const targetDir = path.join(rootDir, "foundry", "Data", "modules", "plutonium-cn");
    const parentDir = path.dirname(targetDir);

    writeFile(path.join(targetDir, "existing.js"), "// keep me\n");
    writeFile(path.join(targetDir, "storage", "user-data.json"), '{"keep":true}');

    const distModuleDir = createDistModule(
      rootDir,
      { id: "plutonium-cn", version: "2.20.7.cn.1.1" },
      { "css/patch-rollbox-min.css": ".rollbox-min { right: 31px; }\n" },
    );

    let renameCount = 0;
    const mock = t.mock.method(fs, "renameSync", (src, dest) => {
      renameCount += 1;
      if (renameCount === failOnCall) {
        const err = new Error(`EPERM: simulated lock on call ${failOnCall}`);
        err.code = "EPERM";
        throw err;
      }
      return realRenameSync(src, dest);
    });

    try {
      await assert.rejects(
        () => installLocal({ distModuleDir, targetDir }),
        new RegExp(`Local install failed: EPERM: simulated lock on call ${failOnCall}`),
      );
    } finally {
      mock.mock.restore();
    }

    const siblings = fs.readdirSync(parentDir);
    assert.deepEqual(
      siblings.filter((name) => name.startsWith(".plutonium-cn-stage-")),
      [],
      `Expected no leftover stage dir for failOnCall=${failOnCall}`,
    );
    assert.deepEqual(
      siblings.filter((name) => name.startsWith(".plutonium-cn-old-")),
      [],
      `Expected no leftover old target dir for failOnCall=${failOnCall}`,
    );
    assert.equal(
      siblings.filter((name) => name.startsWith(".plutonium-cn-storage-backup-")).length,
      1,
      `Expected storage backup preserved for failOnCall=${failOnCall}`,
    );
    assert.equal(
      fs.readFileSync(path.join(targetDir, "existing.js"), "utf8"),
      "// keep me\n",
    );
    assert.equal(
      fs.readFileSync(path.join(targetDir, "storage", "user-data.json"), "utf8"),
      '{"keep":true}',
    );
    assert.equal(
      fs.existsSync(path.join(targetDir, "css", "patch-rollbox-min.css")),
      false,
    );
  }
});
