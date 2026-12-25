import test from "node:test";
import assert from "node:assert/strict";
import {
  isNewerVersion,
  validateReleaseVersion,
  expectedTagForVersion,
} from "../scripts/lib/version.mjs";

test("monotonic Foundry v14 ordering across community and official-port tracks", () => {
  const ordered = [
    "2.20.7.cn.1",
    "2.20.7.cn.1.1",
    "2.20.7.cn.1.2",
    "2.20.7.cn.1.10",
    "2.20.7.cn.2.1",
    "2.20.8",
    "2.20.8.0.1",
    "2.20.8.0.10",
    "2.20.8.cn.1",
    "2.20.8.cn.1.1",
    "2.20.9.0.1",
  ];

  for (let i = 0; i < ordered.length - 1; i += 1) {
    const prev = ordered[i];
    const next = ordered[i + 1];
    assert.equal(
      isNewerVersion(next, prev),
      true,
      `Expected ${next} > ${prev}`,
    );
    assert.equal(
      isNewerVersion(prev, next),
      false,
      `Expected ${prev} not > ${next}`,
    );
  }

  for (const v of ordered) {
    assert.equal(isNewerVersion(v, v), false, `Expected ${v} not > ${v}`);
  }

  assert.equal(isNewerVersion("2.20.8.0.1", "2.20.8.cn.1.1"), false);
  assert.equal(isNewerVersion("2.20.8", "2.20.8.0.1"), false);
});

test("validateReleaseVersion enforces track grammar", () => {
  assert.equal(validateReleaseVersion("2.20.7.cn.1.1", "community").ok, true);
  assert.equal(
    validateReleaseVersion("2.20.8.0.1", "official-port").ok,
    true,
  );

  for (const [ver, track] of [
    ["2.20.8.p1", "official-port"],
    ["2.20.7.cn.1", "community"],
    ["v2.20.7.cn.1.1", "community"],
    ["2.20.7.cn.1.1", "official-port"],
    ["2.20.8.0.1", "community"],
    ["2.20.7.cn.1.1", "unknown"],
    ["2.20.7.cn.1.1", "toString"],
    ["2.20.7.cn.1.1", "__proto__"],
    ["2.20.7.cn.1.1", "constructor"],
  ]) {
    const res = validateReleaseVersion(ver, track);
    assert.equal(res.ok, false, `Expected (${ver}, ${track}) to be rejected`);
    assert.equal(typeof res.error, "string");
    assert.ok(res.error.length > 0);
  }
});

test("expectedTagForVersion prefixes v", () => {
  assert.equal(expectedTagForVersion("2.20.7.cn.1.1"), "v2.20.7.cn.1.1");
  assert.equal(expectedTagForVersion("2.20.8.0.1"), "v2.20.8.0.1");
});
