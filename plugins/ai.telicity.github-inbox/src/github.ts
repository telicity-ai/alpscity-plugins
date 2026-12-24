import { HOST_ERROR, type CommandContext, type FetchResponse, type Host } from "@alpscity/api";
import { explanation, type Problem, reason, text } from "./messages.ts";

const api = "https://api.github.com";
const inbox = api + "/notifications";
const headers = {
  Accept: "application/vnd.github+json",
  "User-Agent": "Alpscity-GitHub",
};
class Failure extends Error {
  kind: Problem;
  constructor(kind: Problem) {
    super(kind);
    this.kind = kind;
  }
}
export function problem(e: unknown): Problem {
  if (e instanceof Failure) return e.kind;
  const err = e as { code?: number; data?: { reason?: string } } | undefined;
  switch (err?.code) {
    case HOST_ERROR.connectorAuthRequired:
      return err.data?.reason === "expired" ? "expired" : "connect";
    case HOST_ERROR.connectorRateLimited:
    case HOST_ERROR.limitExceeded:
      return "limited";
    case HOST_ERROR.network:
      return "offline";
    default:
      return "failed";
  }
}
function check(res: FetchResponse) {
  if (res.status === 401) throw new Failure("expired");
  if (
    res.status === 429 ||
    (res.status === 403 &&
      (res.headers["x-ratelimit-remaining"] === "0" ||
        res.headers["retry-after"] ||
        /rate limit/i.test(res.body)))
  )
    throw new Failure("limited");
  if (res.status === 403) throw new Failure("refused");
  if (res.status < 200 || res.status >= 300) throw new Failure("failed");
  if (res.truncated) throw new Failure("large");
}

function repoName(value: unknown): value is string {
  return (
    typeof value === "string" && /^[a-z0-9-]+\/[\w.-]+$/i.test(value) && !/\/\.{1,2}$/.test(value)
  );
}
export type Repo = { name: string; url: string; detail: string; stars: number; avatar?: string };
// Only GitHub's own image server, at the size of a row icon on a Retina display.
function avatar(value: unknown) {
  return typeof value === "string" &&
    /^https:\/\/avatars\.githubusercontent\.com\/[\w/-]+\?v=\d+$/.test(value)
    ? value + "&s=80"
    : undefined;
}
function hasNext(res: FetchResponse) {
  return /rel="next"/.test(res.headers.link ?? "");
}
/** One page of 30. GitHub stops after 1,000 results and then sends no link to a next page. */
export async function search(
  host: Host,
  query: string,
  page = 1,
): Promise<{ rows: Repo[]; hasMore: boolean }> {
  if (!query.trim()) return { rows: [], hasMore: false };
  const res = await host.fetch(
    api +
      "/search/repositories?q=" +
      encodeURIComponent(query.trim()) +
      "&per_page=30&page=" +
      page,
    { headers },
  );
  check(res);
  const { items } = JSON.parse(res.body);
  if (!Array.isArray(items)) throw new Failure("failed");
  const rows = items.flatMap((item) =>
    repoName(item?.full_name)
      ? [
          {
            name: item.full_name,
            url: "https://github.com/" + item.full_name,
            detail: [item.language, item.description]
              .filter((v) => typeof v === "string")
              .join(" · "),
            stars: Number(item.stargazers_count) || 0,
            avatar: avatar(item.owner?.avatar_url),
          },
        ]
      : [],
  );
  return { rows, hasMore: hasNext(res) };
}

export type Thread = {
  id: string;
  repo: string;
  url: string;
  title: string;
  time: number;
  unread: boolean;
  reason: string;
};
function thread(item: any): Thread | null {
  const repo = item?.repository?.full_name;
  const subject = item?.subject;
  const id = item?.id;
  const time = Date.parse(item?.updated_at);
  if (
    !repoName(repo) ||
    typeof id !== "string" ||
    !/^\d{1,30}$/.test(id) ||
    typeof item.unread !== "boolean" ||
    typeof subject?.title !== "string" ||
    !Number.isFinite(time)
  )
    return null;
  const prefix = api + "/repos/" + repo + "/";
  const path =
    typeof subject.url === "string" && subject.url.startsWith(prefix)
      ? subject.url.slice(prefix.length)
      : "";
  const match = /^(pulls|issues|discussions|commits)\/([a-f0-9]+)$/.exec(path);
  const target = match
    ? "/" + ({ pulls: "pull", commits: "commit" }[match[1]] ?? match[1]) + "/" + match[2]
    : subject.type === "Release"
      ? "/releases"
      : subject.type === "CheckSuite"
        ? "/actions"
        : "";
  return {
    id,
    repo,
    url: "https://github.com/" + repo + target,
    title: subject.title,
    time,
    unread: item.unread,
    reason: reason(String(item.reason ?? "")),
  };
}

export function groups<T extends Thread>(rows: T[]) {
  const sections = new Map<string, { repo: string; unread: boolean; items: T[] }>();
  for (const row of [...rows].sort(
    (a, b) => Number(b.unread) - Number(a.unread) || b.time - a.time,
  )) {
    const key = String(row.unread) + ":" + row.repo;
    let section = sections.get(key);
    if (!section) {
      section = { repo: row.repo, unread: row.unread, items: [] };
      sections.set(key, section);
    }
    section.items.push(row);
  }
  return Array.from(sections.values());
}
export function age(time: number, now = Date.now()) {
  const mins = Math.max(0, Math.floor((now - time) / 60000));
  if (mins < 1) return text("Now", "방금");
  if (mins < 60) return mins + text("m", "분 전");
  if (mins < 1440) return Math.floor(mins / 60) + text("h", "시간 전");
  return Math.floor(mins / 1440) + text("d", "일 전");
}

async function account(host: Host) {
  const accounts = await host.connectors.accounts("github");
  const a = accounts.find((a) => a.isDefault) ?? accounts[0];
  if (!a || a.missingScopes.length) throw new Failure("connect");
  if (a.status !== "ok") throw new Failure("expired");
  return a.id;
}
async function load(
  host: Host,
  account: string,
  participating: boolean,
  all: boolean,
  pages: number,
) {
  const rows = new Map<string, Thread>();
  let interval = 0;
  let more = false;
  for (let page = 1; page <= pages; page++) {
    const url =
      inbox + "?all=" + all + "&participating=" + participating + "&per_page=50&page=" + page;
    const res = await host.connectors.fetch("github", url, {
      method: "GET",
      account,
      headers,
    });
    interval = Math.max(interval, Number(res.headers["x-poll-interval"]) || 0);
    check(res);
    const data = JSON.parse(res.body);
    if (!Array.isArray(data)) throw new Failure("failed");
    for (const raw of data) {
      const row = thread(raw);
      if (row) rows.set(row.id, row);
    }
    more = hasNext(res);
    if (!more) break;
  }
  return { items: [...rows.values()], more, interval };
}

export type Item = Thread & {
  account: string;
  participating: boolean;
  partial: boolean;
  moreUnread: boolean;
  listedAt: number;
};
export async function list(host: Host, participating: boolean): Promise<Item[]> {
  const id = await account(host);
  // A single mixed page is sufficient for small accounts. Fetch unread separately when
  // history runs longer, so a busy repository cannot bury pending work in older pages.
  const recent = await load(host, id, participating, true, 1);
  let items = recent.items;
  let moreUnread = false;
  if (recent.more) {
    const pending = await load(host, id, participating, false, 2);
    const unread = new Map(pending.items.filter((t) => t.unread).map((t) => [t.id, t]));
    items = [...unread.values(), ...items.filter((t) => !t.unread && !unread.has(t.id))];
    moreUnread = pending.more;
  }
  const current = reconcile(items, (await changesFor(host, id)).items);
  const listedAt = Date.now();
  return current.map((item) => ({
    ...item,
    account: id,
    participating,
    listedAt,
    partial: recent.more,
    moreUnread,
  }));
}
export type Operation = "copy" | "open" | "all" | "unsubscribe" | "read";
function unreadLabel(count: number, more: boolean) {
  const n = String(count) + (more ? "+" : "");
  return text(n + " unread", "읽지 않음 " + n + "개");
}
function status(host: Host, count: number, more = false) {
  return host.command.setStatus(
    "notifications",
    count ? { subtitle: unreadLabel(count, more) } : {},
  );
}
export async function action(host: Host, rows: Item[], item: Item, op: Operation) {
  if (op === "copy") {
    await host.clipboard.write(item.url);
    return rows;
  }
  if (op === "open") await host.openUrl(item.url);
  if ((op === "read" || op === "open") && !item.unread) return rows;
  if (
    op === "all" &&
    !(await host.confirm({
      title: text(
        "Mark all GitHub notifications as read?",
        "GitHub 알림을 모두 읽음으로 표시할까요?",
      ),
      message: text(
        "This includes threads hidden by your filters.",
        "필터로 숨긴 대화도 포함됩니다.",
      ),
      primary: text("Mark All as Read", "모두 읽음으로 표시"),
    }))
  )
    return rows;
  // A poll may announce a new thread after GitHub applies the write but before it responds.
  const all = op === "all";
  const snapshot = all ? await baselineFor(host, item.account) : null;
  if ((await account(host)) !== item.account) return list(host, item.participating);
  const remove = op === "unsubscribe";
  const url =
    op === "all" ? inbox : inbox + "/threads/" + item.id + (remove ? "/subscription" : "");
  const result = await host.connectors.fetch("github", url, {
    account: item.account,
    headers,
    method: remove ? "DELETE" : op === "all" ? "PUT" : "PATCH",
    ...(remove
      ? {
          summary: {
            title: text("Unsubscribe from this thread?", "이 대화 구독을 취소할까요?"),
          },
        }
      : {}),
  });
  check(result);
  const affected = all ? [...(snapshot?.items ?? []), ...rows.filter((r) => r.unread)] : [item];
  const actions = await remember(host, item, affected, remove, result.status === 202);
  const next = remove
    ? rows.filter((r) => r.id !== item.id)
    : rows.map((r) => (op === "all" || r.id === item.id ? { ...r, unread: false } : r));
  await updateActionStatus(host, item, next, actions, all);
  return next;
}

async function updateActionStatus(
  host: Host,
  item: Item,
  rows: Item[],
  actions: Change[],
  all: boolean,
) {
  const visible = rows.filter((row) => row.unread).length;
  let sent: { count: number; more: boolean } | undefined;
  // Only refresh writes the snapshot. A poll can publish an arrival while setStatus
  // is in flight, so check again after each write without repeating the GitHub request.
  for (;;) {
    const latest = await baselineFor(host, item.account);
    let count = visible;
    let more = false;
    if (
      latest?.participating === item.participating &&
      (item.moreUnread || latest.checkedAt >= item.listedAt)
    ) {
      count = remaining(latest.items, actions.filter(active)).length;
      more = latest.more;
    } else if (item.moreUnread && !all) return;
    if (sent?.count === count && sent.more === more) return;
    await status(host, count, more);
    sent = { count, more };
  }
}

type Stamp = Pick<Thread, "id" | "time">;
interface Snapshot {
  account: string;
  participating: boolean;
  items: Stamp[];
  checkedAt: number;
  next: number;
  more: boolean;
}
async function baselineFor(host: Host, account: string) {
  const value = (await host.storage.get("unread")) as Snapshot | null;
  return value?.account === account && Array.isArray(value.items) ? value : null;
}

// A check can finish after a write, and GitHub can accept a bulk read asynchronously.
// Keep this record separate from the worker snapshot so an older fetch cannot undo a write.
type Change = Stamp & { removed: boolean; until: number };
type Changes = { account: string; revision: number; items: Change[] };
async function changesFor(host: Host, account: string): Promise<Changes> {
  const value = (await host.storage.get("changes")) as Changes | null;
  if (value?.account !== account) return { account, revision: 0, items: [] };
  return value;
}
async function remember(
  host: Host,
  item: Item,
  affected: Stamp[],
  removed: boolean,
  pending: boolean,
) {
  const previous = await changesFor(host, item.account);
  const changes = new Map(previous.items.map((c) => [c.id, c]));
  const until = Date.now() + (pending ? 600_000 : 120_000);
  for (const { id, time } of affected) {
    if ((changes.get(id)?.time ?? -Infinity) > time) continue;
    changes.delete(id);
    changes.set(id, { id, time, removed, until });
  }
  const items = [...changes.values()];
  await host.storage.set("changes", {
    account: item.account,
    revision: previous.revision + 1,
    items: items.slice(-500),
  });
  return items;
}
// Read stamps also distinguish a later update to a thread read between two polls.
function remaining(items: Stamp[], actions: Change[]) {
  const read = new Map(actions.map((c) => [c.id, c.time]));
  return items.filter((t) => (read.get(t.id) ?? -Infinity) < t.time);
}
// Expired read stamps still suppress repeat notices, but no longer reduce the count.
function active(change: Change) {
  return change.removed || change.until > Date.now();
}
function reconcile(items: Thread[], actions: Change[]) {
  const changes = new Map(actions.map((c) => [c.id, c]));
  return items.flatMap((row) => {
    const change = changes.get(row.id);
    if (!change || row.time > change.time || !active(change)) return [row];
    return change.removed ? [] : [{ ...row, unread: false }];
  });
}

export async function refresh({ host, preferences, launchType }: CommandContext) {
  const background = launchType === "background";
  const participating = preferences.participating === true;
  try {
    const id = await account(host);
    const old = await baselineFor(host, id);
    const baseline = old?.participating === participating ? old : null;
    if (background && baseline && baseline.next > Date.now()) return;
    // Last-Modified can stay unchanged when someone reads a thread in another client.
    const page = await load(host, id, participating, false, 10);
    const checkedAt = Date.now();
    const next = checkedAt + page.interval * 1000;
    let changes = await changesFor(host, id);
    let items: Stamp[];
    // The view can finish an action while this worker saves its snapshot.
    // If that happened, apply the new revision to the same page without another GET.
    for (;;) {
      items = reconcile(page.items, changes.items)
        .filter((i) => i.unread)
        .map(({ id, time }) => ({ id, time }));
      await host.storage.set("unread", {
        account: id,
        participating,
        items,
        checkedAt,
        next,
        more: page.more,
      });
      await status(host, items.length, page.more);
      const latest = await changesFor(host, id);
      if (latest.revision === changes.revision) break;
      changes = latest;
    }
    const previous = new Set(remaining(baseline?.items ?? [], changes.items).map((i) => i.id));
    const added = baseline
      ? remaining(items, changes.items).filter((i) => !previous.has(i.id)).length
      : 0;
    if (!background) await host.hud(unreadLabel(items.length, page.more));
    else if (added && preferences.notify !== false)
      await host.toast(
        text(
          added === 1 ? "1 new notification" : added + " new notifications",
          "새 알림 " + added + "개",
        ),
      );
  } catch (e) {
    const kind = problem(e);
    await status(host, 0);
    if (kind === "connect" || kind === "expired") await host.storage.set("unread", null);
    if (!background) await host.hud(explanation(kind));
  }
}
