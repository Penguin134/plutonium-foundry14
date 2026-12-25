import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { downloadCached, fetchJsonCached } from "../scripts/lib/fetch.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("downloadCached follows redirects, writes atomically, caches hits, and respects force", async (t) => {
  const tmp = makeTempDir("pf14-fetch-test-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  let targetHits = 0;
  const { server, baseUrl } = await startServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: `${baseUrl}/file.txt` });
      res.end();
      return;
    }
    if (req.url === "/file.txt") {
      targetHits += 1;
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`payload-${targetHits}`);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const cacheFile = path.join(tmp, "cache", "file.txt");
  const first = await downloadCached(`${baseUrl}/redirect`, cacheFile);
  assert.equal(first, cacheFile);
  assert.equal(fs.readFileSync(cacheFile, "utf8"), "payload-1");
  assert.equal(fs.existsSync(`${cacheFile}.part`), false);
  assert.equal(targetHits, 1);

  const second = await downloadCached(`${baseUrl}/redirect`, cacheFile);
  assert.equal(second, cacheFile);
  assert.equal(fs.readFileSync(cacheFile, "utf8"), "payload-1");
  assert.equal(targetHits, 1);

  const forced = await downloadCached(`${baseUrl}/redirect`, cacheFile, { force: true });
  assert.equal(forced, cacheFile);
  assert.equal(fs.readFileSync(cacheFile, "utf8"), "payload-2");
  assert.equal(targetHits, 2);
});

test("downloadCached retries transient HTTP 500 errors", async (t) => {
  const tmp = makeTempDir("pf14-fetch-retry-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  let hits = 0;
  const { server, baseUrl } = await startServer((req, res) => {
    hits += 1;
    if (hits < 2) {
      res.writeHead(500);
      res.end("temporary error");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("recovered");
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const cacheFile = path.join(tmp, "retry.txt");
  await downloadCached(`${baseUrl}/flaky`, cacheFile, { retries: 3 });
  assert.equal(hits, 2);
  assert.equal(fs.readFileSync(cacheFile, "utf8"), "recovered");
});

test("fetchJsonCached parses and caches JSON responses", async (t) => {
  const tmp = makeTempDir("pf14-fetch-json-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  let hits = 0;
  const { server, baseUrl } = await startServer((req, res) => {
    hits += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "plutonium-cn", hit: hits }));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const cacheFile = path.join(tmp, "manifest.json");
  const data1 = await fetchJsonCached(`${baseUrl}/module.json`, cacheFile);
  const data2 = await fetchJsonCached(`${baseUrl}/module.json`, cacheFile);
  assert.deepEqual(data1, { id: "plutonium-cn", hit: 1 });
  assert.deepEqual(data2, { id: "plutonium-cn", hit: 1 });
  assert.equal(hits, 1);
});

test("fetchJsonCached removes poisoned cache on malformed JSON so subsequent fetch succeeds", async (t) => {
  const tmp = makeTempDir("pf14-fetch-badjson-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  let hits = 0;
  const { server, baseUrl } = await startServer((req, res) => {
    hits += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    if (hits === 1) {
      res.end("{truncated");
      return;
    }
    res.end(JSON.stringify({ id: "plutonium-cn", recovered: true }));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const cacheFile = path.join(tmp, "bad.json");
  await assert.rejects(
    () => fetchJsonCached(`${baseUrl}/module.json`, cacheFile),
    SyntaxError,
  );
  assert.equal(fs.existsSync(cacheFile), false);

  const recovered = await fetchJsonCached(`${baseUrl}/module.json`, cacheFile);
  assert.deepEqual(recovered, { id: "plutonium-cn", recovered: true });
  assert.equal(hits, 2);
  assert.equal(fs.existsSync(cacheFile), true);
});
