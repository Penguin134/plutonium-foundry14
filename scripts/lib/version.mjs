const NUMERIC_RE = /^-?\d+(\.\d+)?$/;

const TRACK_PATTERNS = {
  community: /^\d+\.\d+\.\d+\.cn\.\d+\.\d+$/,
  "official-port": /^\d+\.\d+\.\d+\.0\.\d+$/,
};

function isNumeric(part) {
  return NUMERIC_RE.test(part);
}

/**
 * Exact Foundry VTT v14 monotonic version comparison (helpers.mjs:929-964).
 * Returns true if v1 is strictly newer than v0.
 */
export function isNewerVersion(v1, v0) {
  if (!v1 || !v0) return false;
  const v1Parts = String(v1).split(".");
  const v0Parts = String(v0).split(".");
  for (let i = 0; i < v1Parts.length; i += 1) {
    const p1 = v1Parts[i];
    const p0 = v0Parts[i];
    if (p0 === undefined) return true;
    if (isNumeric(p1) && isNumeric(p0)) {
      const n1 = Number(p1);
      const n0 = Number(p0);
      if (n1 !== n0) return n1 > n0;
    } else if (p1 !== p0) {
      return p1 > p0;
    }
  }
  if (v0Parts.length > v1Parts.length) return false;
  return false;
}

export function validateReleaseVersion(version, track) {
  const pattern = Object.hasOwn(TRACK_PATTERNS, track)
    ? TRACK_PATTERNS[track]
    : undefined;
  if (!pattern) {
    return {
      ok: false,
      error: `Unknown track "${track}". Expected "community" or "official-port".`,
    };
  }
  if (typeof version !== "string" || !pattern.test(version)) {
    return {
      ok: false,
      error: `Invalid releaseVersion "${version}" for track "${track}" (expected ${pattern}).`,
    };
  }
  return { ok: true };
}

export function expectedTagForVersion(version) {
  return `v${version}`;
}
