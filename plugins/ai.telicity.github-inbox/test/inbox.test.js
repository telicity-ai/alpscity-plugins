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
  const { rows, hasMore } = await search(host, "one & two");
  assert.deepEqual(
    rows.map((r) => r.url),
    ["https://github.com/octo/docs"],
  );
  assert.equal(hasMore, false);
  assert.deepEqual(await search(host, "  "), { rows: [], hasMore: false });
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

test("reads elsewhere lower the count even with the same Last-Modified, and reconnecting starts quietly", async () => {
  const { host, status, notices } = fixture();
  const accounts = host.connectors.accounts;
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  const date = "Sat, 03 Oct 2026 10:01:00 GMT";
  host.connectors.fetch = async () => response(threads, 200, { "last-modified": date });
  await check();
  host.connectors.fetch = async (_, url, { headers }) => {
    return headers["If-Modified-Since"]
      ? response(null, 304)
      : response(threads.slice(1), 200, { "last-modified": date });
  };
  await check();
  assert.equal(status.at(-1), "2 unread");
  host.connectors.accounts = async () => [];
  await check();
  host.connectors.accounts = accounts;
  host.connectors.fetch = async () => response([{ ...threads[0], id: "99" }]);
  await check();
  assert.deepEqual(notices, []);
  assert.equal(status.at(-1), "1 unread");
});

for (const op of ["open", "read", "all", "unsubscribe"]) {
  test(op + " survives deferred checks and stale replies without a second notice", async () => {
    const { host, status, notices } = fixture();
    const check = () => refresh({ host, launchType: "background", preferences: {} });
    let gets = 0,
      writes = 0;
    let items = threads;
    host.confirm = async () => true;
    host.connectors.fetch = async (_, url, { method, headers }) => {
      if (method !== "GET") {
        writes++;
        return response(null, op === "all" ? 202 : 204);
      }
      gets++;
      if (headers["If-Modified-Since"]) return response(null, 304);
      return response(items, 200, {
        "last-modified": "Sat, 03 Oct 2026 10:01:00 GMT",
        "x-poll-interval": "600",
      });
    };
    await check();
    const rows = await list(host, false);
    await action(host, rows, rows[0], op);
    const expected = op === "all" ? undefined : "2 unread";
    assert.equal(status.at(-1), expected);
    await check();
    assert.equal(gets, 2);
    assert.equal(status.at(-1), expected);
    const later = await list(host, false);
    if (op === "unsubscribe") assert.ok(!later.some((r) => r.id === rows[0].id));
    else assert.equal(later[0].unread, false);
    const original = Date.now;
    try {
      Date.now = () => original() + 601_000;
      if (op !== "unsubscribe")
        items = threads.map((t) =>
          op === "all" || t.id === rows[0].id ? { ...t, unread: false } : t,
        );
      await check();
      assert.equal(status.at(-1), expected);
      assert.equal(writes, 1);
      assert.deepEqual(notices, []);
      Date.now = () => original() + 1202_000;
      items = [{ ...threads[0], updated_at: "2026-10-03T10:05:00Z" }, ...items.slice(1)];
      await check();
      assert.equal(status.at(-1), op === "all" ? "1 unread" : "3 unread");
      assert.deepEqual(notices, ["1 new notification"]);
    } finally {
      Date.now = original;
    }
  });
}

test("a check started before a successful write cannot restore its stale result", async () => {
  const { host, notices, status } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const fetch = host.connectors.fetch;
  host.connectors.fetch = async (...args) => {
    if (args[2].method === "GET") {
      started.resolve();
      await resume.promise;
    }
    return fetch(...args);
  };
  const pending = check();
  await started.promise;
  host.confirm = async () => true;
  await action(host, rows, rows[0], "all");
  resume.resolve();
  await pending;
  assert.equal(status.at(-1), undefined);
  assert.deepEqual(notices, []);
});

test("a cancelled or rejected write never changes the snapshot and dismissals stay with the account", async () => {
  const { host, values, status } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  const before = structuredClone(values);
  await action(host, rows, rows[0], "all");
  const fetch = host.connectors.fetch;
  host.connectors.fetch = async () => response(null, 403);
  await assert.rejects(action(host, rows, rows[0], "read"));
  assert.deepEqual(values, before);
  host.connectors.fetch = fetch;
  await action(host, rows, rows[0], "unsubscribe");
  assert.equal((await list(host, true)).length, 3);
  host.connectors.accounts = async () => [
    { id: "github:2", isDefault: true, status: "ok", missingScopes: [] },
  ];
  assert.equal((await list(host, true)).length, 4);
  await check();
  assert.equal(status.at(-1), "3 unread");
});

test("a background save racing a read cannot have the last word", async () => {
  const { host, values, status, notices } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  const saving = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const save = host.storage.set;
  host.storage.set = async (key, value) => {
    if (key === "unread") {
      host.storage.set = save;
      saving.resolve();
      await resume.promise;
    }
    return save(key, value);
  };
  const pending = check();
  await saving.promise;
  await action(host, rows, rows[0], "read");
  resume.resolve();
  await pending;
  assert.equal(status.at(-1), "2 unread");
  assert.equal(values.get("unread").items.length, 2);
  assert.deepEqual(notices, []);
});

test("switching the active account before confirming a write reloads the new account instead", async () => {
  const { host, calls, status } = fixture();
  const rows = await list(host, false);
  host.confirm = async () => {
    host.connectors.accounts = async () => [
      { id: "github:2", isDefault: true, status: "ok", missingScopes: [] },
    ];
    return true;
  };
  const updated = await action(host, rows, rows[0], "all");
  assert.equal(updated[0].account, "github:2");
  assert.ok(calls.every(([, req]) => req.method === "GET"));
  assert.deepEqual(status, []);
});

test("a pending bulk read remains quiet on the next five-minute check", async () => {
  const { host, status, notices } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  host.confirm = async () => true;
  host.connectors.fetch = async (_, url, init) =>
    init.method === "GET" ? response(threads) : response(null, 202);
  await action(host, rows, rows[0], "all");
  const original = Date.now;
  try {
    Date.now = () => original() + 301_000;
    await check();
    assert.equal(status.at(-1), undefined);
    assert.deepEqual(notices, []);
  } finally {
    Date.now = original;
  }
});

test("an action never overwrites a worker snapshot that has already announced a new arrival", async () => {
  const { host, status, notices, values } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  const save = host.storage.set;
  const saving = Promise.withResolvers(),
    resume = Promise.withResolvers();
  host.storage.set = async (key, value) => {
    if (key === "changes") {
      saving.resolve();
      await resume.promise;
    }
    return save(key, value);
  };
  const read = action(host, rows, rows[0], "read");
  await saving.promise;
  host.connectors.fetch = async () => response([...threads, { ...threads[0], id: "21" }]);
  await check();
  assert.deepEqual(notices, ["1 new notification"]);
  resume.resolve();
  await read;
  assert.ok(values.get("unread").items.some((t) => t.id === "21"));
  assert.equal(status.at(-1), "3 unread");
  await check();
  assert.equal(status.at(-1), "3 unread");
  assert.deepEqual(notices, ["1 new notification"]);
});

test("new activity in a thread read between two polls is announced once", async () => {
  const { host, status, notices } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  await action(host, rows, rows[0], "read");
  host.connectors.fetch = async () =>
    response([{ ...threads[0], updated_at: "2026-10-03T11:15:00Z" }, ...threads.slice(1)]);
  await check();
  await check();
  assert.deepEqual(notices, ["1 new notification"]);
  assert.equal(status.at(-1), "3 unread");
});

test("a stale unread flag after the read window never announces the same thread again", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { host, notices } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  await action(host, rows, rows[0], "read");
  await check();
  now += 300_000;
  await check();
  await check();
  assert.deepEqual(notices, []);
});

test("the count includes a still-unread thread again when its two-minute window ends", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { host, status } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  const rows = await list(host, false);
  await action(host, rows, rows[0], "read");
  now += 119_999;
  await check();
  assert.equal(status.at(-1), "2 unread");
  now++;
  await check();
  assert.equal(status.at(-1), "3 unread");
  const current = await list(host, false);
  await action(host, current, current[2], "read");
  assert.equal(status.at(-1), "2 unread");
});

test("an action on a fresher complete list counts arrivals missing from the last check", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { host, status } = fixture();
  await refresh({ host, launchType: "background", preferences: {} });
  now++;
  host.connectors.fetch = async (_, url, { method }) =>
    method === "GET"
      ? response([...threads, { ...threads[0], id: "21" }])
      : response(null, 204);
  const rows = await list(host, false);
  await action(host, rows, rows[0], "read");
  assert.equal(status.at(-1), "3 unread");
});

for (const op of ["read", "all"]) {
  test(op + " preserves arrivals announced while its row update is in flight", async () => {
    const { host, status, notices } = fixture();
    const check = () => refresh({ host, launchType: "background", preferences: {} });
    await check();
    const rows = await list(host, false);
    const writing = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const view = {
      ...host,
      confirm: async () => true,
      command: {
        setStatus: async (...args) => {
          writing.resolve();
          await resume.promise;
          return host.command.setStatus(...args);
        },
      },
    };
    const pending = action(view, rows, rows[0], op);
    await writing.promise;
    host.connectors.fetch = async () => response([...threads, { ...threads[0], id: "21" }]);
    await check();
    const expected = op === "all" ? "1 unread" : "3 unread";
    assert.equal(status.at(-1), expected);
    assert.deepEqual(notices, ["1 new notification"]);
    resume.resolve();
    await pending;
    assert.equal(status.at(-1), expected);
    await check();
    assert.deepEqual(notices, ["1 new notification"]);
  });
}

test("Mark All preserves a thread announced while waiting for the write response", async () => {
  const { host, status, notices, values } = fixture();
  const check = () => refresh({ host, launchType: "background", preferences: {} });
  await check();
  const rows = await list(host, false);
  host.confirm = async () => true;
  const accepted = Promise.withResolvers();
  const reply = Promise.withResolvers();
  host.connectors.fetch = async (_, url, { method }) => {
    if (method === "PUT") {
      accepted.resolve();
      await reply.promise;
      return response(null, 204);
    }
    return response([{ ...threads[0], id: "21" }]);
  };
  const pending = action(host, rows, rows[0], "all");
  await accepted.promise;
  await check();
  assert.equal(status.at(-1), "1 unread");
  reply.resolve();
  await pending;
  assert.equal(status.at(-1), "1 unread");
  assert.ok(!values.get("changes").items.some((change) => change.id === "21"));
  await check();
  assert.equal(status.at(-1), "1 unread");
  assert.deepEqual(notices, ["1 new notification"]);
});
