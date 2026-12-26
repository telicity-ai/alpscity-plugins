import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

export const repository = "telicity-ai/alpscity-plugins";
export const releases = `https://github.com/${repository}/releases`;
export const maxSize = 10 * 1024 * 1024;
export const lifetime = 14 * 86400;
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const reserved = new Set(
  ["hello", "github", "apple-calendar", "apple-reminders", "apple-contacts", "apple-shortcuts"].map(
    (name) => "ai.telicity." + name,
  ),
);
/** Permissions that no stable release before this version knows. */
const introduced = {
  localNetwork: "0.0.12",
  appleScript: "0.0.12",
  clipboardRead: "0.0.13",
  selectedText: "0.0.13",
  folders: "0.0.13",
};
/**
 * What a desktop up to 0.0.12 cannot read in a manifest. Such a desktop reads every manifest of the signed
 * list before it accepts the list, so one entry with one of these makes it refuse the whole list, also for
 * the plugins it could run. `minAppVersion` does not help: that desktop does not get as far as reading it.
 * Alpscity 0.0.13 is the first release that lists an entry it cannot read and goes on. A value that a
 * later desktop adds to a field of fixed values before `readableFrom` belongs here too, because a desktop
 * up to 0.0.12 cannot read it either. One that is added after that time needs `minAppVersion` only.
 */
const unreadable = {
  since: "0.0.13",
  found(m) {
    const preferences = [m, ...(m.commands ?? [])].flatMap((owner) => owner.preferences ?? []);
    if (preferences.some((p) => p?.type === "directory")) return "A directory preference";
    if ((m.commands ?? []).some((c) => c?.mode === "menuBar")) return "A menuBar command";
  },
};
/**
 * Unix time in seconds from which the catalog takes a manifest with something of `unreadable`: 14 days
 * after Alpscity 0.0.13 was published. The desktop reports nothing about its use, so time stands in for a
 * count: in two weeks a desktop that looks for updates, which it does unless the user turned that off, is
 * offered the release many times. The release was published on 2026-12-26 at 05:06 UTC, and this is
 * 2027-01-09 at 06:00 UTC, the first full hour after the 14 days.
 */
export const readableFrom = 1799474400;
const permissions = new Set([
  "network",
  "localServices",
  "localNetwork",
  "appleScript",
  "connectors",
  "clipboard",
  "clipboardRead",
  "selectedText",
  "secrets",
  "openSchemes",
  "spotlight",
  "timers",
  "folders",
]);

export function archive({ id, version }) {
  const tag = `plugin-${id}-v${version}`;
  const name = `${id}-${version}.alpscityplugin`;
  return { tag, name, url: `${releases}/download/${tag}/${name}` };
}
function identity(id) {
  assert(
    typeof id === "string" && id.length <= 128 && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(id),
    "Expected a reverse-domain id",
  );
  assert(!/^(builtin|app|pane)\./.test(id) && !reserved.has(id), `reserved plugin id: ${id}`);
}
function versionNumber(s) {
  assert(
    typeof s === "string" && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(s),
    "Expected x.y.z",
  );
  return s.split(".").reduce((n, v) => n * 1000000000n + BigInt(v), 0n);
}
export function checkPackage(dir, pkg, previous, clock = {}) {
  const { now = Math.floor(Date.now() / 1000), opens = readableFrom } = clock;
  const m = pkg.alpscity;
  identity(m.id);
  assert.equal(m.id, dir, "Plugin id must match its unique directory");
  assert.equal(pkg.version, m.version, "Package and plugin versions must match");
  assert.equal(pkg.license, "MIT");
  const number = versionNumber(m.version);
  if (previous)
    assert(number > versionNumber(previous), `${dir}: version must increase from ${previous}`);
  assert.equal(m.protocol, 1);
  assert.equal(m.main, "dist/plugin.js");
  for (const field of ["author", "description", "title", "homepage"]) {
    assert(typeof m[field] === "string" && m[field].trim(), `Missing ${field}`);
  }
  const home = new URL(m.homepage);
  assert(home.protocol === "https:" && !home.username && !home.password);
  for (const key of Object.keys(m.permissions ?? {})) {
    assert(permissions.has(key), `Unsupported catalog permission: ${key}`);
    const since = introduced[key];
    // An earlier stable release would install the plugin, show no line for the permission and refuse its requests.
    if (since && m.permissions[key] !== false)
      assert(
        m.minAppVersion !== undefined && versionNumber(m.minAppVersion) >= versionNumber(since),
        `The permission ${key} needs minAppVersion ${since} or later`,
      );
  }
  assert(
    m.commands.some((c) => c.keywords?.length),
    "Include search keywords",
  );
  const held = unreadable.found(m);
  if (held) {
    const when = Number.isFinite(opens)
      ? `before ${new Date(opens * 1000).toISOString().slice(0, 16)}Z`
      : `until 14 days after Alpscity ${unreadable.since} is out`;
    assert(
      now >= opens,
      `${held} cannot be published ${when}: desktops up to 0.0.12 refuse a catalog with one`,
    );
    assert(
      m.minAppVersion !== undefined &&
        versionNumber(m.minAppVersion) >= versionNumber(unreadable.since),
      `${held} needs minAppVersion ${unreadable.since} or later`,
    );
  }
}
export function validateRevocations(list) {
  assert(Array.isArray(list));
  const revoked = new Set();
  for (const { id, version, reason } of list) {
    identity(id);
    versionNumber(version);
    assert(
      typeof reason === "string" && reason.trim() && reason.length <= 500,
      "Provide a revocation reason of at most 500 characters",
    );
    const pair = id + "@" + version;
    assert(!revoked.has(pair), "Duplicate revocation");
    revoked.add(pair);
  }
  return revoked;
}
export function validateEntry(e, bytes, clock) {
  const { manifest: m } = e;
  checkPackage(m.id, { version: m.version, license: "MIT", alpscity: m }, undefined, clock);
  assert.equal(e.homepage, m.homepage);
  assert.equal(e.url, archive(m).url);
  assert(Number.isSafeInteger(e.publishedAt) && e.publishedAt > 0);
  assert(Number.isSafeInteger(e.size) && e.size > 0 && e.size <= maxSize);
  assert(/^[a-f0-9]{64}$/.test(e.sha256));
  if (bytes) {
    assert.equal(bytes.length, e.size, "Archive size mismatch");
    assert.equal(digest(bytes), e.sha256, "Archive SHA-256 mismatch");
  }
}
export function pin() {
  const raw = Buffer.from(
    readFileSync(new URL("../catalog-key.txt", import.meta.url), "utf8").trim(),
    "base64",
  );
  assert.equal(raw.length, 32);
  return createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") },
    format: "jwk",
  });
}
export function openCatalog(
  envelope,
  key = pin(),
  now = Math.floor(Date.now() / 1000),
  opens = readableFrom,
) {
  const bytes = Buffer.from(envelope.payload, "base64");
  assert(
    verify(null, bytes, key, Buffer.from(envelope.signature, "base64")),
    "Invalid catalog signature",
  );
  const doc = JSON.parse(bytes.toString("utf8"));
  assert.equal(doc.schema, 1);
  assert(Number.isSafeInteger(doc.sequence) && doc.sequence > 0);
  assert(Number.isSafeInteger(doc.issuedAt) && doc.issuedAt <= now + 300);
  assert(Number.isSafeInteger(doc.expiresAt) && doc.expiresAt > now, "Catalog expired");
  assert(
    doc.expiresAt > doc.issuedAt && doc.expiresAt - doc.issuedAt <= lifetime,
    "Catalog lifetime must be positive and at most 14 days",
  );
  const revoked = validateRevocations(doc.revoked);
  const ids = new Set();
  assert(Array.isArray(doc.entries));
  for (const e of doc.entries) {
    validateEntry(e, undefined, { now, opens });
    const { id, version } = e.manifest;
    assert(!revoked.has(id + "@" + version), "Cannot offer a revoked version");
    assert(!ids.has(id), "Duplicate entry");
    ids.add(id);
  }
  return doc;
}
