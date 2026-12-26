import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  archive,
  checkPackage,
  digest,
  openCatalog,
  readableFrom,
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
test("a manifest that desktops up to 0.0.12 cannot read waits for its date", () => {
  const folder = { name: "vault", type: "directory", title: "Notes folder" };
  const inPlugin = { preferences: [folder], permissions: { folders: true } };
  const cases = [
    ["A directory preference", inPlugin],
    [
      "A directory preference",
      {
        commands: [{ ...manifest.commands[0], preferences: [folder] }],
        permissions: { folders: true },
      },
    ],
    [
      "A menuBar command",
      { commands: [...manifest.commands, { name: "unread", title: "Unread", mode: "menuBar" }] },
    ],
  ];
  // 2001-09-09 at 01:46:40 UTC.
  const opens = 1000000000;
  for (const [what, changes] of cases) {
    const held = (minAppVersion, clock) => () =>
      checkPackage(
        id,
        { ...pkg, alpscity: { ...manifest, ...changes, minAppVersion } },
        undefined,
        clock,
      );
    const refusal = new RegExp(
      what + " cannot be published before 2001-09-09T01:46Z: desktops up to 0\\.0\\.12 refuse",
    );
    // No version in the manifest opens the catalog early.
    for (const version of ["0.0.13", "1.0.0"]) {
      assert.throws(held(version, { now: opens - 1, opens }), refusal);
      held(version, { now: opens, opens })();
    }
    for (const version of [undefined, "0.0.12"])
      assert.throws(held(version, { now: opens, opens }), /needs minAppVersion 0\.0\.13/);
    assert.throws(
      held("0.0.13", { now: opens, opens: Infinity }),
      /until 14 days after Alpscity 0\.0\.13 is out/,
    );
    // Without a date of its own the check uses the date of the catalog, as publication does.
    assert.throws(held("0.0.13", { now: 0 }), /cannot be published/);
    // The date of the catalog: 2027-01-09 at 06:00 UTC, the first full hour 14 days after Alpscity 0.0.13.
    assert.equal(readableFrom, Date.parse("2027-01-09T06:00:00Z") / 1000);
    assert(readableFrom >= Date.parse("2026-12-26T05:06:43Z") / 1000 + 14 * 86400);
    assert.throws(
      held("0.0.13", { now: readableFrom - 1 }),
      new RegExp(what + " cannot be published before 2027-01-09T06:00Z"),
    );
    held("0.0.13", { now: readableFrom })();
  }
  // Other preferences and modes are read by every desktop.
  checkPackage(id, {
    ...pkg,
    alpscity: {
      ...manifest,
      preferences: [{ name: "greeting", type: "textfield", title: "Greeting" }],
      commands: [{ ...manifest.commands[0], mode: "noView" }],
    },
  });
  // A signed list with such an entry is not published, and one that was is not accepted, before the date.
  const notes = { ...manifest, ...inPlugin, id: "com.example.notes", minAppVersion: "0.0.13" };
  const both = [entry, { ...entry, manifest: notes, url: archive(notes).url }];
  const early = envelope({ entries: both });
  assert.throws(() => openCatalog(early, publicKey, 1030, opens), /cannot be published before/);
  const late = envelope({ issuedAt: opens, expiresAt: opens + 100, entries: both });
  assert.equal(openCatalog(late, publicKey, opens + 30, opens).entries.length, 2);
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
