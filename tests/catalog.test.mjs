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
  commands: [{ name: "hello", title: "Hello", mode: "view", keywords: ["hello"] }],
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
  const since = [
    ["localNetwork", "0.0.12", "0.0.11"],
    ["appleScript", "0.0.12", "0.0.11"],
    ["clipboardRead", "0.0.13", "0.0.12"],
    ["selectedText", "0.0.13", "0.0.12"],
  ];
  for (const [key, first, before] of since) {
    const asking = (minAppVersion, value = true) => () =>
      checkPackage(id, {
        ...pkg,
        alpscity: { ...manifest, minAppVersion, permissions: { [key]: value } },
      });
    const needs = new RegExp(`The permission ${key} needs minAppVersion ${first.replaceAll(".", "\\.")}`);
    for (const version of [first, "0.1.0", "1.0.0"]) asking(version)();
    for (const version of [undefined, before, "0.0.9"]) assert.throws(asking(version), needs);
    assert.throws(asking(first + ".1"), /x\.y\.z/);
    asking(undefined, false)();
    assert.throws(asking(undefined, "yes"), needs);
  }
  const both = (minAppVersion) => () =>
    checkPackage(id, {
      ...pkg,
      alpscity: { ...manifest, minAppVersion, permissions: { localNetwork: true, appleScript: true } },
    });
  both("0.0.12")();
  assert.throws(both("0.0.11"), /needs minAppVersion 0\.0\.12/);
});
test("directory preferences and menuBar commands are accepted with minAppVersion 0.0.13", () => {
  const folder = { name: "vault", type: "directory", title: "Notes folder" };
  const inPlugin = { preferences: [folder] };
  const cases = [
    ["A directory preference", inPlugin],
    [
      "A directory preference",
      { commands: [{ ...manifest.commands[0], preferences: [folder] }] },
    ],
    [
      "A menuBar command",
      { commands: [...manifest.commands, { name: "unread", title: "Unread", mode: "menuBar" }] },
    ],
  ];
  for (const [what, changes] of cases) {
    const check = (minAppVersion) => () =>
      checkPackage(id, { ...pkg, alpscity: { ...manifest, ...changes, minAppVersion } });
    for (const version of ["0.0.13", "1.0.0"]) check(version)();
    for (const version of [undefined, "0.0.12"])
      assert.throws(check(version), new RegExp(what + " needs minAppVersion 0\\.0\\.13"));
  }
  // A realistic folder plugin declares permissions.folders as well and passes at 0.0.13.
  const folderPlugin = { ...inPlugin, permissions: { folders: true } };
  checkPackage(id, { ...pkg, alpscity: { ...manifest, ...folderPlugin, minAppVersion: "0.0.13" } });
  // Other preferences and modes need no minimum version.
  checkPackage(id, {
    ...pkg,
    alpscity: {
      ...manifest,
      preferences: [{ name: "greeting", type: "textfield", title: "Greeting" }],
      commands: [{ ...manifest.commands[0], mode: "noView" }],
    },
  });
  // Signed catalogs accept both entries with minAppVersion 0.0.13 and refuse an earlier version.
  const notes = { ...manifest, ...folderPlugin, id: "com.example.notes", minAppVersion: "0.0.13" };
  const bar = {
    ...manifest,
    commands: [...manifest.commands, { name: "unread", title: "Unread", mode: "menuBar" }],
    id: "com.example.bar",
    minAppVersion: "0.0.13",
  };
  const valid = envelope({
    entries: [
      entry,
      { ...entry, manifest: notes, url: archive(notes).url },
      { ...entry, manifest: bar, url: archive(bar).url },
    ],
  });
  assert.equal(openCatalog(valid, publicKey, 1030).entries.length, 3);
  const oldBar = { ...bar, minAppVersion: "0.0.12" };
  const invalid = envelope({
    entries: [entry, { ...entry, manifest: oldBar, url: archive(oldBar).url }],
  });
  assert.throws(() => openCatalog(invalid, publicKey, 1030), /A menuBar command needs minAppVersion 0\.0\.13/);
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
