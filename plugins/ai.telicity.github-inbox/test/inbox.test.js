import test from "node:test";
import assert from "node:assert/strict";
import { HOST_ERROR, HostError } from "@alpscity/api";
import { groups, search, list, action, refresh, problem, age } from "../src/github.ts";
import threads from "./threads.json" with { type: "json" };
import repos from "./search.json" with { type: "json" };

const response = (data, status = 200, headers = {}) => ({
  headers,
  status,
  body: JSON.stringify(data),
  truncated: false,
});
function fixture() {
  const calls = [],
    values = new Map(),
    status = [],
    notices = [],
    links = [];
  const host = {
    connectors: {
      accounts: async () => [{ id: "github:1", isDefault: true, status: "ok", missingScopes: [] }],
      fetch: async (provider, url, init) => {
        assert.equal(provider, "github");
        calls.push([url, init]);
        return init.method === "GET" ? response(threads) : response(null, 204);
      },
    },
    storage: {
      get: async (k) => values.get(k),
      set: async (k, v) => values.set(k, v),
    },
    command: {
      setStatus: async (cmd, value) => {
        assert.equal(cmd, "notifications");
        status.push(value.subtitle);
      },
    },
    toast: async (message) => notices.push(message),
    openUrl: async (url) => links.push(url),
    clipboard: { write: async (url) => links.push(url) },
    confirm: async () => false,
  };
  return { host, calls, values, status, notices, links };
}

test("public search receives no credentials and links only to GitHub", async () => {
  const host = {
    fetch: async (url, init) => {
      assert.match(url, /q=one%20%26%20two/);
      assert.doesNotMatch(JSON.stringify(init), /authorization/i);
      return response({
        items: [...repos.items, { full_name: "../bad", html_url: "https://example.org" }],
      });
    },
  };
  const rows = await search(host, "one & two");
  assert.deepEqual(
    rows.map((r) => r.url),
    ["https://github.com/octo/docs"],
  );
  assert.deepEqual(await search(host, "  "), []);
});

test("unread first, then recent within repository, with reasons, age and participating filter", async () => {
  const { host, calls } = fixture();
  const rows = await list(host, true);
  assert.match(calls[0][0], /participating=true/);
  assert.match(calls[0][0], /all=true/);
  assert.deepEqual(
    groups(rows).map((g) => g.items.map((i) => i.id)),
    [["11", "14"], ["13"], ["12"]],
  );
  assert.equal(rows[0].reason, "Review requested");
  assert.equal(age(rows[0].time, Date.parse("2026-10-03T10:02:00Z")), "2m");
  assert.equal(rows[0].url, "https://github.com/octo/docs/pull/18");
  assert.equal(rows[2].url, "https://github.com/octo/editor/issues/32");
});

test("opening marks one thread, copying only copies and unsubscribing sends one delete", async () => {
  const { host, calls, links } = fixture();
  const rows = await list(host, false);
  const updated = await action(host, rows, rows[0], "open");
  assert.deepEqual(links, [rows[0].url]);
  assert.equal(updated[0].unread, false);
  assert.match(calls[1][0], /threads\/11$/);
  assert.equal(calls[1][1].method, "PATCH");
  await action(host, rows, rows[0], "copy");
  assert.equal(links[1], rows[0].url);
  assert.equal(calls.length, 2);
  assert.equal((await action(host, rows, rows[0], "unsubscribe")).length, 3);
  assert.equal(calls.length, 3);
  assert.equal(calls[2][1].method, "DELETE");
  assert.match(calls[2][0], /threads\/11\/subscription$/);
});

test("mark all requires confirmation and clears the row", async () => {
  const { host, calls, status } = fixture();
  const rows = await list(host, false);
  assert.equal(await action(host, rows, rows[0], "all"), rows);
  assert.equal(calls.length, 1);
  host.confirm = async () => true;
  assert.equal(
    (await action(host, rows, rows[0], "all")).some((r) => r.unread),
    false,
  );
  assert.equal(calls[1][1].method, "PUT");
  assert.equal(status.at(-1), undefined);
});

test("five-minute checks are quiet at baseline and after disconnect, count each new thread once", async () => {
  const { host, notices, status } = fixture();
  let data = threads.filter((t) => t.unread);
  host.connectors.fetch = async (_, url, init) => {
    assert.match(url, /all=false/);
    assert.equal(init.method, "GET");
    return response(data);
  };
  const check = (preferences = {}) => refresh({ host, preferences, launchType: "background" });
  await check();
  assert.deepEqual(status, ["3 unread"]);
  assert.deepEqual(notices, []);
  data = [...data, ...["15", "16"].map((id) => ({ ...data[0], id }))];
  await check();
  await check();
  assert.equal(status.at(-1), "5 unread");
  assert.deepEqual(notices, ["2 new notifications"]);
  data.push({ ...data[0], id: "17" });
  await check({ notify: false });
  assert.equal(status.at(-1), "6 unread");
  host.connectors.accounts = async () => [];
  await check();
  assert.equal(status.at(-1), undefined);
  assert.equal(notices.length, 1);
});

test("authentication, throttling and offline replies are distinct and never retried by the worker", async () => {
  const { host, status, notices } = fixture();
  for (const [err, kind] of [
    [response(null, 401), "expired"],
    [response(null, 403, { "x-ratelimit-remaining": "0" }), "limited"],
    [new HostError(HOST_ERROR.network, "offline"), "offline"],
  ]) {
    let n = 0;
    host.connectors.fetch = async () => {
      n++;
      if (err instanceof Error) throw err;
      return err;
    };
    await assert.rejects(list(host, false), (e) => problem(e) === kind);
    await refresh({ host, launchType: "background", preferences: {} });
    assert.equal(n, 2);
    assert.equal(status.at(-1), undefined);
    assert.deepEqual(notices, []);
  }
});

test("long history cannot hide unread actions or clear the count", async () => {
  const { host, status } = fixture();
  host.connectors.fetch = async (_, url) => {
    const all = url.includes("all=true");
    const page = Number(new URL(url).searchParams.get("page"));
    const items = Array.from({ length: 50 }, (_, i) => ({
      ...threads[0],
      id: String((all ? 1000 : 0) + 50 * page + i),
      unread: !all,
    }));
    return response(items, 200, {
      link: '<https://api.github.com/notifications?page=2>; rel="next"',
    });
  };
  const rows = await list(host, false);
  assert.equal(rows[0].unread, true);
  assert.equal(rows[0].partial, true);
  assert.ok(rows.length <= 150);
  await refresh({ host, launchType: "background", preferences: {} });
  assert.equal(status.at(-1), "500+ unread");
});

test("skip a malformed row without dropping nearby notifications", async () => {
  const { host } = fixture();
  host.connectors.fetch = async () => response([threads[0], null, { ...threads[1], id: "../12" }]);
  const rows = await list(host, false);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["11"],
  );
});

test("reconnecting starts a new baseline and conditional checks restore counts", async () => {
  const { host, status, notices } = fixture();
  const accounts = host.connectors.accounts;
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  const date = "Sat, 03 Oct 2026 10:01:00 GMT";
  host.connectors.fetch = async () => response(threads, 200, { "last-modified": date });
  await check();
  host.connectors.fetch = async (_, url, { headers }) => {
    assert.equal(headers["If-Modified-Since"], date);
    return response(null, 304);
  };
  await check();
  assert.equal(status.at(-1), "3 unread");
  host.connectors.accounts = async () => [];
  await check();
  host.connectors.accounts = accounts;
  host.connectors.fetch = async () => response([{ ...threads[0], id: "99" }]);
  await check();
  assert.deepEqual(notices, []);
  assert.equal(status.at(-1), "1 unread");
});
