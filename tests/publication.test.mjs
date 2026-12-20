import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { selectBundle, verifyPublisher } from "../scripts/publication.mjs";

const ids = ["ai.telicity.catalog-hello", "org.example.plugin"];
test("each archive job downloads exactly its own named bundle", () => {
  for (const group of [[ids[0]], ids]) {
    const items = group.map((id) => ({ id, published: false }));
    for (const id of group) assert.equal(selectBundle(items, id).id, id);
    assert.throws(() => selectBundle(items, "other.id"));
    assert.throws(() => selectBundle([{ id: ids[0], published: true }], ids[0]));
  }
  const workflow = readFileSync(".github/workflows/catalog.yml", "utf8");
  const download = workflow.split("uses: actions/download-artifact@")[1];
  assert.ok(download.includes("name: ${{ matrix.plugin }}"));
  assert.ok(download.includes("path: ${{ runner.temp }}/bundles/${{ matrix.plugin }}"));
});

test("require the Actions publisher for both release and asset", () => {
  const bot = { login: "github-actions[bot]" };
  const other = { login: "external" };
  verifyPublisher({ author: bot }, { uploader: bot });
  assert.throws(() => verifyPublisher({ author: other }, { uploader: bot }));
  assert.throws(() => verifyPublisher({ author: bot }, { uploader: other }));
});
