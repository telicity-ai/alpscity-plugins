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
 * Manifest values that desktops up to 0.0.12 cannot read. Alpscity 0.0.13 is the first release that
 * supports them and keeps an entry it cannot read when parsing the catalog. The catalog accepts both
 * now with `minAppVersion` 0.0.13 or later.
 */
const unreadable = {
  since: "0.0.13",
  found(m) {
    const preferences = [m, ...(m.commands ?? [])].flatMap((owner) => owner.preferences ?? []);
    if (preferences.some((p) => p?.type === "directory")) return "A directory preference";
    if ((m.commands ?? []).some((c) => c?.mode === "menuBar")) return "A menuBar command";
  },
};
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
export function checkPackage(dir, pkg, previous) {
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
  const feature = unreadable.found(m);
  if (feature) {
    assert(
      m.minAppVersion !== undefined &&
        versionNumber(m.minAppVersion) >= versionNumber(unreadable.since),
      `${feature} needs minAppVersion ${unreadable.since} or later`,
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
export function validateEntry(e, bytes) {
  const { manifest: m } = e;
  checkPackage(m.id, { version: m.version, license: "MIT", alpscity: m });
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
export function openCatalog(envelope, key = pin(), now = Math.floor(Date.now() / 1000)) {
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
    validateEntry(e);
    const { id, version } = e.manifest;
    assert(!revoked.has(id + "@" + version), "Cannot offer a revoked version");
    assert(!ids.has(id), "Duplicate entry");
    ids.add(id);
  }
  return doc;
}
