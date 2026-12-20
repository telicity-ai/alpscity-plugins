import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { archive, maxSize, openCatalog, releases, validateEntry } from "./catalog.mjs";

async function download(url, limit) {
  const signal = AbortSignal.timeout(30000);
  let response = await fetch(url, { redirect: "manual", signal });
  if (response.status === 302 && url === releases + "/latest/download/catalog.json") {
    const target = response.headers.get("location") ?? "";
    if (target.startsWith(releases + "/download/")) {
      assert(
        /^catalog-[0-9]+\/catalog\.json$/.test(target.slice((releases + "/download/").length)),
      );
      response = await fetch(target, { redirect: "manual", signal });
    }
  }
  if (response.status === 302) {
    const dest = new URL(response.headers.get("location"));
    assert.equal(dest.origin, "https://release-assets.githubusercontent.com");
    response = await fetch(dest, { redirect: "error", signal });
  }
  assert.equal(response.status, 200, "Download failed: " + url);
  let length = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    length += chunk.length;
    assert(length <= limit, "Download too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const index = await download(releases + "/latest/download/catalog.json", 2 * 1024 * 1024);
const doc = openCatalog(JSON.parse(index.toString("utf8")));
const id = process.argv[2];
const entry = id ? doc.entries.find((e) => e.manifest.id === id) : doc.entries[0];
assert(entry, "Plugin missing from catalog");
const bytes = await download(entry.url, maxSize);
validateEntry(entry, bytes);
if (process.argv.includes("--save"))
  writeFileSync(archive(entry.manifest).name, bytes, { flag: "wx" });
console.log(
  "Verified",
  doc.sequence,
  entry.manifest.id,
  entry.manifest.version,
  entry.size,
  entry.sha256,
);
