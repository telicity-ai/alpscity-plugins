// Runs on a clean runner. Copy only the built JS bytes, never the build's manifest or tools.
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { archive, maxSize, repository } from "./catalog.mjs";
import { sources } from "./sources.mjs";

const root = process.argv[2];
const write = process.argv.includes("--publish");
for (const { id, dir, m, published } of sources()) {
  if (published) continue;
  const input = join(root, id, "plugin.js");
  const info = lstatSync(input);
  assert(
    info.isFile() && info.size > 0 && info.size <= 5 * 1024 * 1024,
    "Invalid bundle size or type",
  );
  const { tag, name } = archive(m);
  mkdirSync(dir + "/dist", { recursive: true });
  copyFileSync(input, dir + "/dist/plugin.js");
  const out = join(root, name);
  execFileSync("node_modules/.bin/alpscity-plugin", ["pack", dir, "--out", out], {
    stdio: "inherit",
  });
  assert(statSync(out).size <= maxSize);
  if (write) {
    execFileSync(
      "gh",
      [
        "release",
        "create",
        tag,
        "--repo",
        repository,
        "--target",
        process.env.GITHUB_SHA,
        "--prerelease",
        "--title",
        id + " " + m.version,
        "--notes",
        "MIT plugin archive for protocol 1.",
        out,
      ],
      { stdio: "inherit" },
    );
  }
}
