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
export type Repo = { name: string; url: string; detail: string; stars: number };
export async function search(host: Host, query: string): Promise<Repo[]> {
  if (!query.trim()) return [];
  const res = await host.fetch(
    api + "/search/repositories?q=" + encodeURIComponent(query.trim()) + "&per_page=30",
    { headers },
  );
  check(res);
  const { items } = JSON.parse(res.body);
  if (!Array.isArray(items)) throw new Failure("failed");
  return items.flatMap((item) =>
    repoName(item?.full_name)
      ? [
          {
            name: item.full_name,
            url: "https://github.com/" + item.full_name,
            detail: [item.language, item.description]
              .filter((v) => typeof v === "string")
              .join(" · "),
            stars: Number(item.stargazers_count) || 0,
          },
        ]
      : [],
  );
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
  modified?: string,
) {
  const rows = new Map<string, Thread>();
  let interval = 0;
  let lastModified: string | undefined;
  let more = false;
  for (let page = 1; page <= pages; page++) {
    const url =
      inbox + "?all=" + all + "&participating=" + participating + "&per_page=50&page=" + page;
    const res = await host.connectors.fetch("github", url, {
      method: "GET",
      account,
      headers: page === 1 && modified ? { ...headers, "If-Modified-Since": modified } : headers,
    });
    interval = Math.max(interval, Number(res.headers["x-poll-interval"]) || 0);
    if (page === 1 && modified && res.status === 304) return { unchanged: true as const, interval };
    check(res);
    const data = JSON.parse(res.body);
    if (!Array.isArray(data)) throw new Failure("failed");
    for (const raw of data) {
      const row = thread(raw);
      if (row) rows.set(row.id, row);
    }
    more = /rel="next"/.test(res.headers.link ?? "");
    if (page === 1 && !more) lastModified = res.headers["last-modified"];
    if (!more) break;
  }
  return { unchanged: false as const, items: [...rows.values()], more, interval, lastModified };
}

export type Item = Thread & { account: string; partial: boolean; moreUnread: boolean };
export async function list(host: Host, participating: boolean): Promise<Item[]> {
  const id = await account(host);
  // A single mixed page is sufficient for small accounts. Fetch unread separately when
  // history runs longer, so a busy repository cannot bury pending work in older pages.
  const recent = await load(host, id, participating, true, 1);
  if (recent.unchanged) throw new Failure("failed");
  let items = recent.items;
  let moreUnread = false;
  if (recent.more) {
    const pending = await load(host, id, participating, false, 2);
    if (pending.unchanged) throw new Failure("failed");
    const unread = new Map(pending.items.filter((t) => t.unread).map((t) => [t.id, t]));
    items = [...unread.values(), ...items.filter((t) => !t.unread && !unread.has(t.id))];
    moreUnread = pending.more;
  }
  return items.map((item) => ({ ...item, account: id, partial: recent.more, moreUnread }));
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
  const next = remove
    ? rows.filter((r) => r.id !== item.id)
    : rows.map((r) => (op === "all" || r.id === item.id ? { ...r, unread: false } : r));
  if (op === "all" || !item.moreUnread) await status(host, next.filter((r) => r.unread).length);
  return next;
}

interface Snapshot {
  account: string;
  participating: boolean;
  ids: string[];
  next: number;
  more: boolean;
  lastModified?: string;
}
export async function refresh({ host, preferences, launchType }: CommandContext) {
  const background = launchType === "background";
  const participating = preferences.participating === true;
  try {
    const id = await account(host);
    const old = (await host.storage.get("unread")) as Snapshot | null;
    const baseline =
      old?.account === id && old.participating === participating && Array.isArray(old.ids)
        ? old
        : null;
    if (background && baseline && baseline.next > Date.now()) {
      await status(host, baseline.ids.length, baseline.more);
      return;
    }
    const page = await load(
      host,
      id,
      participating,
      false,
      10,
      background ? baseline?.lastModified : undefined,
    );
    const next = Date.now() + page.interval * 1000;
    if (page.unchanged) {
      if (!baseline) throw new Failure("failed");
      await host.storage.set("unread", { ...baseline, next });
      await status(host, baseline.ids.length, baseline.more);
      return;
    }
    const ids = page.items.filter((i) => i.unread).map((i) => i.id);
    const previous = new Set(baseline?.ids ?? ids);
    const added = ids.filter((id) => !previous.has(id)).length;
    await host.storage.set("unread", {
      account: id,
      participating,
      ids,
      next,
      more: page.more,
      lastModified: page.lastModified,
    });
    await status(host, ids.length, page.more);
    if (!background) await host.hud(unreadLabel(ids.length, page.more));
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
