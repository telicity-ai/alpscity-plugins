import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  archive,
  checkPackage,
  digest,
  openCatalog,
  validateEntry,
  validateRevocations,
} from "../scripts/catalog.mjs";

const id = "com.example.hello";
const manifest = {
  id,
  title: "Hello",
  version: "1.1.0",
  author: "Example",
  description: "Say hello",
  homepage: "https://example.com",
  main: "dist/plugin.js",
  protocol: 1,
  permissions: {},
  commands: [{ name: "hello", title: "Hello", keywords: ["hello"] }],
};
const pkg = { version: manifest.version, alpscity: manifest, license: "MIT" };
const data = Buffer.from("fixture");
const entry = {
  manifest,
  homepage: manifest.homepage,
  publishedAt: 900,
  url: archive(manifest).url,
  size: data.length,
  sha256: digest(data),
};
const payload = {
  schema: 1,
  issuedAt: 1000,
  expiresAt: 1100,
  sequence: 5,
  entries: [entry],
  revoked: [],
};
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
function envelope(changes = {}) {
  const bytes = Buffer.from(JSON.stringify({ ...payload, ...changes }));
  return {
    payload: bytes.toString("base64"),
    signature: sign(null, bytes, privateKey).toString("base64"),
  };
}

test("directory ownership, reserved namespaces and increasing releases", () => {
  checkPackage(id, pkg, "1.0.9");
  assert.throws(() => checkPackage("com.example.other", pkg), /directory/);
  for (const name of [
    "app.bad",
    "builtin.bad",
    "pane.bad",
    "ai.telicity.apple-calendar",
    "ai.telicity.apple-reminders",
    "x",
  ]) {
    assert.throws(
      () => checkPackage(name, { ...pkg, alpscity: { ...manifest, id: name } }),
      /reserved|reverse-domain/,
    );
  }
  for (const version of ["1.1.0", "1.2.0", "2.0.0"])
    assert.throws(() => checkPackage(id, pkg, version), /increase/);
  for (const key of ["automation", "files", "browser", "apple", "unrecognized"]) {
    assert.throws(
      () => checkPackage(id, { ...pkg, alpscity: { ...manifest, permissions: { [key]: ["*"] } } }),
      /permission/,
    );
  }
  for (const key of ["localNetwork", "appleScript"]) {
    const asking = (minAppVersion, value = true) => () =>
      checkPackage(id, {
        ...pkg,
        alpscity: { ...manifest, minAppVersion, permissions: { [key]: value } },
      });
    for (const version of ["0.0.12", "0.1.0", "1.0.0"]) asking(version)();
    for (const version of [undefined, "0.0.11", "0.0.9"])
      assert.throws(asking(version), /needs minAppVersion 0\.0\.12/);
    assert.throws(asking("0.0.12.1"), /x\.y\.z/);
    asking(undefined, false)();
    assert.throws(asking(undefined, "yes"), /needs minAppVersion 0\.0\.12/);
  }
  const both = (minAppVersion) => () =>
    checkPackage(id, {
      ...pkg,
      alpscity: { ...manifest, minAppVersion, permissions: { localNetwork: true, appleScript: true } },
    });
  both("0.0.12")();
  assert.throws(both("0.0.11"), /needs minAppVersion 0\.0\.12/);
});
test("signed bytes, expiration, order, duplicates and revocations", () => {
  const signed = envelope();
  assert.deepEqual(openCatalog(signed, publicKey, 1030), payload);
  assert.throws(() => openCatalog({ ...signed, payload: "bm8=" }, publicKey, 1030), /signature/);
  assert.throws(() => openCatalog(signed, publicKey, 1100), /expired/);
  for (const bad of [
    { schema: 2 },
    { sequence: 0 },
    { issuedAt: 1450, expiresAt: 1600 },
    { expiresAt: 1250000 },
    { entries: [entry, entry] },
  ]) {
    assert.throws(() => openCatalog(envelope(bad), publicKey, 1030));
  }
  validateRevocations([{ id, version: "1.0.0", reason: "Retired" }]);
  assert.throws(() => validateRevocations([{ id, version: "1.0.0", reason: "" }]));
});
test("canonical asset URLs, size limits and digest", () => {
  validateEntry(entry, data);
  for (const bad of [
    { url: "https://example.com" },
    { size: 11111111 },
    { size: 8 },
    { sha256: "0".repeat(64) },
  ]) {
    assert.throws(() => validateEntry({ ...entry, ...bad }, data));
  }
});
