import { definePlugin, HOST_ERROR, type Host } from "@alpscity/api";
import {
  Action,
  ActionPanel,
  List,
  ListEmptyView,
  ListItem,
  ListSection,
  reactRenderer,
} from "@alpscity/react";
import { useEffect, useRef, useState } from "react";
import {
  action,
  age,
  groups,
  list,
  problem,
  refresh,
  search,
  type Item,
  type Operation,
  type Repo,
} from "./github.ts";
import { explanation, type Problem, text } from "./messages.ts";

function Recovery({
  kind,
  retry,
  connect,
}: {
  kind: Problem;
  retry: () => void;
  connect?: () => void;
}) {
  const login = connect && (kind === "connect" || kind === "expired" || kind === "refused");
  const label = login ? text("Connect GitHub", "GitHub 연결") : text("Retry", "다시 시도");
  return (
    <ListItem
      title={label}
      subtitle={explanation(kind)}
      actions={
        <ActionPanel>
          <Action title={label} onAction={login ? connect : retry} />
          {login && <Action title={text("Retry", "다시 시도")} onAction={retry} />}
        </ActionPanel>
      }
    />
  );
}

function Search({ host, initial }: { host: Host; initial: string }) {
  const [query, setQuery] = useState(initial);
  const [attempt, retry] = useState(0);
  const [rows, setRows] = useState<Repo[]>([]);
  const [failure, setFailure] = useState<Problem>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!query.trim()) setRows([]);
    setFailure(undefined);
    setLoading(!!query.trim());
    if (!query.trim()) return;
    let active = true;
    const timer = setTimeout(() => {
      search(host, query)
        .then(
          (items) => {
            if (active) setRows(items);
          },
          (e) => {
            if (active) setFailure(problem(e));
          },
        )
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [host, query, attempt]);

  async function visit(url: string, copy: boolean) {
    try {
      if (copy) {
        await host.clipboard.write(url);
        await host.toast(text("Link copied", "링크 복사됨"), "success");
      } else await host.openUrl(url);
    } catch (e) {
      setFailure(problem(e));
    }
  }
  return (
    <List
      searchBarPlaceholder={text("Search GitHub repositories", "GitHub 저장소 검색")}
      isLoading={loading}
      onSearchTextChange={setQuery}
    >
      {failure ? (
        <Recovery kind={failure} retry={() => retry(attempt + 1)} />
      ) : (
        <>
          <ListEmptyView
            icon="code"
            title={
              loading
                ? text("Searching…", "검색 중…")
                : query.trim()
                  ? text("No repositories found", "검색 결과가 없습니다")
                  : text("Search public repositories", "공개 저장소 검색")
            }
          />
          {rows.map((repo) => (
            <ListItem
              key={repo.name}
              title={repo.name}
              subtitle={repo.detail}
              icon="code"
              accessories={[{ tag: "★ " + repo.stars }]}
              actions={
                <ActionPanel>
                  <Action
                    title={text("Open in Browser", "브라우저에서 열기")}
                    icon="browser"
                    onAction={() => void visit(repo.url, false)}
                  />
                  <Action
                    title={text("Copy Link", "링크 복사")}
                    shortcut="cmd+c"
                    onAction={() => void visit(repo.url, true)}
                  />
                </ActionPanel>
              }
            />
          ))}
        </>
      )}
    </List>
  );
}

function Inbox({ host, participating }: { host: Host; participating: boolean }) {
  const [rows, setRows] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Problem>();
  const busy = useRef(false);
  async function run(op: () => Promise<Item[]>) {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setFailure(undefined);
    try {
      setRows(await op());
    } catch (e) {
      if ((e as { code?: number })?.code !== HOST_ERROR.userCancelled) setFailure(problem(e));
      else if (!rows.length) setFailure("connect");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  const retry = () => void run(() => list(host, participating));
  const connect = () =>
    void run(async () => {
      await host.connectors.connect("github");
      return list(host, participating);
    });
  useEffect(retry, [host, participating]);
  const execute = (item: Item, op: Operation) => () =>
    void run(async () => {
      const result = await action(host, rows, item, op);
      if (op === "copy") await host.toast(text("Link copied", "링크 복사됨"), "success");
      return result;
    });
  const hasUnread = rows.some((r) => r.unread);
  return (
    <List isLoading={loading} searchBarPlaceholder={text("Filter notifications", "알림 필터링")}>
      {failure ? (
        <Recovery kind={failure} retry={retry} connect={connect} />
      ) : (
        <>
          {!rows.length && !loading && (
            <ListItem
              title={text("No notifications", "알림 없음")}
              subtitle={text("Refresh", "새로고침")}
              onAction={retry}
            />
          )}
          {groups(rows).map((section, index) => (
            <ListSection
              key={String(section.unread) + section.repo}
              title={
                (index === 0 && rows[0].partial
                  ? text("Recent items only · ", "최근 항목만 · ")
                  : "") +
                (section.unread ? text("Unread", "읽지 않음") : text("Read", "읽음")) +
                " · " +
                section.repo
              }
            >
              {section.items.map((item) => (
                <ListItem
                  key={item.id}
                  title={item.title}
                  subtitle={item.reason}
                  keywords={[item.repo, item.reason]}
                  accessories={[age(item.time)]}
                  actions={
                    <ActionPanel>
                      <Action
                        title={text("Open in Browser", "브라우저에서 열기")}
                        icon="browser"
                        onAction={execute(item, "open")}
                      />
                      <Action
                        title={text("Copy Link", "링크 복사")}
                        shortcut="cmd+c"
                        onAction={execute(item, "copy")}
                      />
                      {item.unread && (
                        <Action
                          title={text("Mark as Read", "읽음으로 표시")}
                          onAction={execute(item, "read")}
                        />
                      )}
                      {hasUnread && (
                        <Action
                          title={text("Mark All as Read", "모두 읽음으로 표시")}
                          onAction={execute(item, "all")}
                        />
                      )}
                      <Action title={text("Refresh", "새로고침")} onAction={retry} />
                      <Action
                        title={text("Unsubscribe", "구독 취소")}
                        style="destructive"
                        onAction={execute(item, "unsubscribe")}
                      />
                    </ActionPanel>
                  }
                />
              ))}
            </ListSection>
          ))}
        </>
      )}
    </List>
  );
}

await definePlugin({
  renderer: reactRenderer,
  commands: {
    "search-repos": ({ host, query }) => <Search host={host} initial={query} />,
    notifications: ({ host, preferences }) => (
      <Inbox host={host} participating={preferences.participating === true} />
    ),
    check: refresh,
  },
});
