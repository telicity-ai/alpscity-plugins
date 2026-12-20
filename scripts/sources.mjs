import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { archive, checkPackage, validateRevocations } from "./catalog.mjs";

export const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
export const read = (path) => JSON.parse(readFileSync(path, "utf8"));
export const tags = new Set(git("tag", "--list").split("\n"));
export const revoked = read("revocations.json");

export function checkSourceFiles(dir) {
  for (const file of ["package.json", "package-lock.json", "LICENSE", "README.md"]) {
    assert(lstatSync(dir + "/" + file).isFile(), dir + ": expected a regular " + file);
  }
  for (const folder of ["src", "test"]) {
    assert(lstatSync(dir + "/" + folder).isDirectory(), dir + ": expected a " + folder + " directory");
  }
  const entries = ["index.ts", "index.tsx"]
    .map((name) => lstatSync(dir + "/src/" + name, { throwIfNoEntry: false }))
    .filter(Boolean);
  assert(
    entries.length === 1 && entries[0].isFile(),
    dir + ": expected one regular entry at src/index.ts or src/index.tsx",
  );
}

export function sources(base) {
  validateRevocations(revoked);
  const oldDirs = base
    ? new Set(git("ls-tree", "--name-only", base, "plugins/").split("\n"))
    : new Set();
  return readdirSync("plugins")
    .sort()
    .map((id) => {
      const dir = "plugins/" + id;
      assert(lstatSync(dir).isDirectory(), "Expected one directory per plugin");
      const tree = git("ls-tree", "-r", "HEAD", "--", dir);
      assert(!/^(120000|160000) /m.test(tree), "No symlinks or submodules");
      checkSourceFiles(dir);
      const pkg = read(dir + "/package.json");
      const m = pkg.alpscity;
      const changed =
        oldDirs.has(dir) && git("rev-parse", base + ":" + dir) !== git("rev-parse", "HEAD:" + dir);
      const previous = changed
        ? JSON.parse(git("show", base + ":" + dir + "/package.json")).alpscity.version
        : null;
      checkPackage(id, pkg, previous);
      const { tag } = archive(m);
      const prefix = "plugin-" + id + "-v";
      for (const released of tags) {
        if (released.startsWith(prefix) && released !== tag) {
          const version = released.slice(prefix.length);
          if (/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) checkPackage(id, pkg, version);
        }
      }
      const published = tags.has(tag);
      if (published) {
        // The pull request merge ref includes candidate commits. Compare against the base instead.
        const main = process.env.GITHUB_EVENT_NAME === "pull_request" ? base : "HEAD";
        git("merge-base", "--is-ancestor", "refs/tags/" + tag, main);
        assert.equal(
          git("rev-parse", "refs/tags/" + tag + ":" + dir),
          git("rev-parse", "HEAD:" + dir),
          id + ": published version is immutable",
        );
      }
      return { id, dir, m, published };
    });
}
