// The signing runner reads reviewed sources and immutable release metadata only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { archive, lifetime, repository, validateEntry } from "./catalog.mjs";
import { verifyPublisher } from "./publication.mjs";
import { revoked, sources, tags } from "./sources.mjs";

const api = (path) =>
  JSON.parse(execFileSync("gh", ["api", "repos/" + repository + "/" + path], { encoding: "utf8" }));
assert.equal(api("commits/main").sha, process.env.GITHUB_SHA, "Superseded by a newer main commit");
const entries = [];
for (const { m, published } of sources()) {
  const { tag, name, url } = archive(m);
  assert(published, "Missing release tag " + tag);
  const release = api("releases/tags/" + tag);
  assert(
    release.immutable && !release.draft && release.tag_name === tag,
    "Expected immutable release " + tag,
  );
  const asset = release.assets.find((a) => a.name === name);
  assert(
    asset?.state === "uploaded" &&
      asset.browser_download_url === url &&
      asset.digest?.startsWith("sha256:"),
  );
  verifyPublisher(release, asset);
  const entry = {
    manifest: m,
    homepage: m.homepage,
    publishedAt: Math.floor(Date.parse(release.published_at) / 1000),
    url,
    size: asset.size,
    sha256: asset.digest.slice(7),
  };
  validateEntry(entry);
  entries.push(entry);
}
const issuedAt = Math.floor(Date.now() / 1000);
let sequence = Date.now();
for (const tag of tags) {
  if (/^catalog-[0-9]+$/.test(tag)) sequence = Math.max(sequence, Number(tag.slice(8)) + 1);
}
const payload = { schema: 1, sequence, issuedAt, expiresAt: issuedAt + lifetime, entries, revoked };
writeFileSync("index.json", JSON.stringify(payload), { flag: "wx" });
console.log("tag=catalog-" + sequence);
