import assert from "node:assert/strict";

export function selectBundle(sources, id) {
  const source = sources.find((s) => s.id === id);
  assert(source && !source.published, "Expected a new version of " + id);
  return source;
}

export function verifyPublisher(release, asset) {
  const publisher = "github-actions[bot]";
  assert.equal(release.author?.login, publisher, "Unexpected release publisher");
  assert.equal(asset.uploader?.login, publisher, "Unexpected archive publisher");
}
