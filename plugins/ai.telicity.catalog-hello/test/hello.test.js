import { renderCommand } from "@alpscity/api/testing";
import assert from "node:assert/strict";
import { test } from "node:test";
import { plugin } from "../src/plugin.ts";

test("shows a greeting", async () => {
  const view = await renderCommand(plugin, "greet");
  assert.equal(view.find("ListItem").props.title, "Hello from Alpscity");
  view.unmount();
});
