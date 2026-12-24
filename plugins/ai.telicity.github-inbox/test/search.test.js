import { createFakeHost, renderCommand } from "@alpscity/api/testing";
import { reactRenderer } from "@alpscity/react";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { search } from "../src/github.ts";
import { Search } from "../src/search.ts";
import recorded from "./search.json" with { type: "json" };

const plugin = {
  renderer: reactRenderer,
  commands: { "search-repos": ({ host, query }) => createElement(Search, { host, initial: query }) },
};
const limited = { status: 403, headers: { "x-ratelimit-remaining": "0" }, body: "{}", truncated: false };

// Three pages of 30 made from the recorded item. Page 2 repeats the last row of page 1.
function pages(url) {
  const query = decodeURIComponent(/[?&]q=([^&]*)/.exec(url)[1]);
  const page = Number(/[?&]page=(\d+)/.exec(url)[1]);
  const first = (page - 1) * 30 - (page === 2 ? 1 : 0);
  const items = Array.from({ length: 30 }, (_, i) => ({
    ...recorded.items[0],
    full_name: `octo/${query}-${first + i}`,
  }));
  return {
    status: 200,
    headers: page < 3 ? { link: `<${url}>; rel="next", <${url}>; rel="last"` } : {},
    body: JSON.stringify({ total_count: 90, items }),
    truncated: false,
  };
}
const open = async (fetch, query = "tauri") => {
  const host = createFakeHost({ permissions: { clipboard: true }, fetch });
  const view = await renderCommand(plugin, "search-repos", { host, query });
  const titles = () => view.findAll("ListItem").map((row) => row.props.title);
  return { host, view, titles, sent: () => host.requestsOf("host/fetch").map((r) => r.url) };
};

test("later pages follow the first until GitHub sends no next link", async () => {
  const { view, titles, sent } = await open(({ url }) => pages(url));
  assert.equal(titles().length, 30);
  assert.equal(await view.loadMore(), true);
  assert.equal(titles().length, 59, "the row both pages return shows once");
  assert.equal(await view.loadMore(), true);
  assert.equal(new Set(titles()).size, 89);
  assert.equal(await view.loadMore(), false);
  assert.deepEqual(
    sent().map((url) => /&page=\d+/.exec(url)[0]),
    ["&page=1", "&page=2", "&page=3"],
  );
  view.unmount();
});

test("a rate limit on a later page keeps the rows and explains itself, and Retry loads that page", async () => {
  let refuse = true;
  const { view, titles } = await open(({ url }) =>
    refuse && /&page=2/.test(url) ? limited : pages(url),
  );
  await view.loadMore();
  assert.equal(titles().length, 30);
  assert.match(view.find("List").props.loadMoreError, /rate limit/);
  refuse = false;
  await view.loadMore();
  assert.equal(titles().length, 59);
  assert.equal(view.find("List").props.loadMoreError, undefined);
  view.unmount();
});

test("a failed first page offers Retry", async () => {
  let refuse = true;
  const { view, titles } = await open(({ url }) => (refuse ? limited : pages(url)));
  assert.deepEqual(titles(), ["Retry"]);
  assert.match(view.find("ListItem").props.subtitle, /rate limit/);
  refuse = false;
  await view.dispatch(view.find("ListItem"), "onAction");
  assert.equal(titles().length, 30);
  view.unmount();
});

test("typing sends one request after a pause, and clearing the field shows nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { view, titles, sent } = await open(({ url }) => pages(url), "");
  assert.deepEqual(sent(), []);
  assert.equal(view.find("ListEmptyView").props.title, "Search public repositories");
  const type = (text) => view.dispatch(view.find("List"), "onSearchTextChange", text);
  for (const text of ["d", "do", "doc", "docs"]) {
    await type(text);
    assert.equal(view.find("List").props.isLoading, true);
    t.mock.timers.tick(100);
  }
  assert.deepEqual(sent(), []);
  t.mock.timers.tick(350);
  await view.settle();
  assert.equal(sent().length, 1);
  assert.equal(titles()[0], "octo/docs-0");
  assert.equal(view.find("List").props.isLoading, false);
  await type("");
  assert.deepEqual(titles(), []);
  assert.equal(await view.loadMore(), false, "no page is loaded for an empty field");
  view.unmount();
});

test("typing again right after clearing the field does not bring the last results back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const together of [false, true])
    for (const next of ["new", "old"]) {
      const { view, titles, sent } = await open(({ url }) => pages(url), "old");
      assert.equal(titles()[0], "octo/old-0");
      const type = (text) => view.dispatch(view.find("List"), "onSearchTextChange", text);
      if (together) await Promise.all([type(""), type(next)]);
      else {
        await type("");
        t.mock.timers.tick(160);
        await type(next);
      }
      await view.settle();
      assert.deepEqual(titles(), [], "a row of the last search could still be opened or copied");
      assert.equal(view.findAll("Action").length, 0);
      assert.equal(view.find("List").props.isLoading, true);
      t.mock.timers.tick(350);
      await view.settle();
      assert.equal(titles()[0], `octo/${next}-0`);
      assert.equal(sent().length, 2);
      view.unmount();
    }
});

test("every input starts the pause again, also when the text ends up the same", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const inputs of [["", "old"], ["old"], ["older", "old"]]) {
    const { view, sent } = await open(({ url }) => pages(url), "");
    const type = (text) => view.dispatch(view.find("List"), "onSearchTextChange", text);
    await type("old");
    t.mock.timers.tick(300);
    await Promise.all(inputs.map(type));
    t.mock.timers.tick(300);
    await view.settle();
    assert.deepEqual(sent(), []);
    t.mock.timers.tick(50);
    await view.settle();
    assert.equal(sent().length, 1);
    // The pause that is over between a clear and its drawing belongs to no search.
    await type("next");
    t.mock.timers.tick(340);
    const cleared = type("");
    t.mock.timers.tick(20);
    await cleared;
    await view.settle();
    assert.equal(await view.loadMore(), false);
    assert.equal(sent().length, 1);
    view.unmount();
  }
});

test("a view that closes during the pause sends nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { view, sent } = await open(({ url }) => pages(url), "");
  await view.dispatch(view.find("List"), "onSearchTextChange", "old");
  view.unmount();
  t.mock.timers.tick(1000);
  assert.deepEqual(sent(), []);
});

test("a row shows the owner's avatar from GitHub's image server only", async () => {
  const from = async (avatar_url) => {
    const item = { ...recorded.items[0], owner: { avatar_url } };
    const body = JSON.stringify({ items: [item] });
    const host = { fetch: async () => ({ status: 200, headers: {}, body, truncated: false }) };
    return (await search(host, "docs")).rows[0].avatar;
  };
  const real = "https://avatars.githubusercontent.com/u/1?v=4";
  assert.equal(await from(real), real + "&s=80");
  for (const other of ["https://example.org/u/1?v=4", real + "&next=https://example.org", null, undefined])
    assert.equal(await from(other), undefined);
  const { view } = await open(({ url }) => pages(url));
  assert.deepEqual(view.findAll("ListItem")[0].props.icon, {
    source: real + "&s=80",
    fallback: "code",
    mask: "circle",
  });
  view.unmount();
});

test("a link that cannot be opened keeps the results", async () => {
  const { host, view, titles } = await open(({ url }) => pages(url));
  host.openUrl = async () => {
    throw new Error("refused");
  };
  await view.dispatch(view.findAll("Action")[0], "onAction");
  assert.deepEqual(host.toasts, [{ title: "Could not open the link", style: "failure" }]);
  assert.equal(titles().length, 30);
  view.unmount();
});
