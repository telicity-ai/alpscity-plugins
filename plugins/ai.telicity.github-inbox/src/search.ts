import type { Host } from "@alpscity/api";
import {
  Action,
  ActionPanel,
  List,
  ListEmptyView,
  ListItem,
  usePagedRows,
  type Page,
} from "@alpscity/react";
import { createElement as h, useEffect, useRef, useState } from "react";
import { problem, search, type Repo } from "./github.ts";
import { explanation, text } from "./messages.ts";

/** Signed-out search allows ten requests a minute, so a request waits for a pause in the typing. */
const PAUSE = 350;

/**
 * `query` is the text in the field and `settled` is what is searched: the same text after a pause in the typing.
 * Every input cancels the wait of the one before it, whether or not React has drawn it yet. An empty field
 * needs no request and settles at once, so the rows of the last search cannot come back.
 */
function useQuery(initial: string) {
  const [query, setQuery] = useState(initial.trim());
  const [settled, setSettled] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (value: string) => {
    const next = value.trim();
    clearTimeout(timer.current);
    setQuery(next);
    if (next) timer.current = setTimeout(() => setSettled(next), PAUSE);
    else setSettled("");
  };
  return { query, settled, type };
}

export function Search({ host, initial }: { host: Host; initial: string }) {
  const { query, settled, type } = useQuery(initial);
  const paged = usePagedRows<Repo>(
    async (page): Promise<Page<Repo>> => {
      try {
        return await search(host, settled, page);
      } catch (e) {
        throw new Error(explanation(problem(e)));
      }
    },
    settled,
    { keyOf: (repo) => repo.name },
  );
  const loading = !!query && (query !== settled || paged.isLoading);
  const rows = query ? paged.rows : [];
  const error = query && !loading ? paged.error : undefined;

  async function visit(url: string, copy: boolean) {
    try {
      if (copy) {
        await host.clipboard.write(url);
        await host.toast(text("Link copied", "링크 복사됨"), "success");
      } else await host.openUrl(url);
    } catch {
      await host.toast(
        copy
          ? text("Could not copy the link", "링크를 복사하지 못했습니다")
          : text("Could not open the link", "링크를 열지 못했습니다"),
        "failure",
      );
    }
  }
  return h(
    List,
    {
      searchBarPlaceholder: text("Search GitHub repositories", "GitHub 저장소 검색"),
      isLoading: loading,
      onSearchTextChange: type,
      pagination: paged.pagination,
    },
    error !== undefined
      ? h(ListItem, {
          title: text("Retry", "다시 시도"),
          subtitle: error,
          onAction: paged.reload,
        })
      : h(ListEmptyView, {
          icon: "code",
          title: loading
            ? text("Searching…", "검색 중…")
            : query
              ? text("No repositories found", "검색 결과가 없습니다")
              : text("Search public repositories", "공개 저장소 검색"),
        }),
    ...rows.map((repo) =>
      h(ListItem, {
        key: repo.name,
        id: repo.name,
        title: repo.name,
        subtitle: repo.detail,
        icon: repo.avatar ? { source: repo.avatar, fallback: "code", mask: "circle" } : "code",
        accessories: [{ tag: "★ " + repo.stars }],
        actions: h(
          ActionPanel,
          null,
          h(Action, {
            title: text("Open in Browser", "브라우저에서 열기"),
            icon: "link",
            onAction: () => void visit(repo.url, false),
          }),
          h(Action, {
            title: text("Copy Link", "링크 복사"),
            shortcut: "cmd+c",
            onAction: () => void visit(repo.url, true),
          }),
        ),
      }),
    ),
  );
}
