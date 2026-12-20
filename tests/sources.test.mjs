import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkSourceFiles } from "../scripts/sources.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "catalog-entry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ["package.json", "package-lock.json", "LICENSE", "README.md"]) {
    writeFileSync(join(dir, file), "");
  }
  for (const name of ["src", "test"]) mkdirSync(join(dir, name));
  return dir;
}

test("the catalog accepts a single TypeScript or React entry", (t) => {
  for (const entry of ["index.ts", "index.tsx"]) {
    const dir = fixture(t);
    writeFileSync(join(dir, "src", entry), "export {}");
    checkSourceFiles(dir);
  }
});

test("missing, ambiguous, non-file and linked entry points are rejected", (t) => {
  const dir = fixture(t);
  const ts = join(dir, "src/index.ts");
  const tsx = join(dir, "src/index.tsx");
  assert.throws(() => checkSourceFiles(dir), /entry/);
  writeFileSync(ts, "");
  writeFileSync(tsx, "");
  assert.throws(() => checkSourceFiles(dir), /entry/);
  rmSync(ts);
  rmSync(tsx);
  symlinkSync("../README.md", tsx);
  assert.throws(() => checkSourceFiles(dir), /entry/);
  rmSync(tsx);
  mkdirSync(tsx);
  assert.throws(() => checkSourceFiles(dir), /entry/);
});
