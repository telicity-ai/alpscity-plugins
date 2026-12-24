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
import { createElement as h, useEffect, useState } from "react";
import { problem, search, type Repo } from "./github.ts";
import { explanation, text } from "./messages.ts";

/** Signed-out search allows ten requests a minute, so a request waits for a pause in the typing. */
const PAUSE = 350;

function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), PAUSE);
    return () => clearTimeout(timer);
  }, [value, settled]);
  return [settled, setSettled] as const;
}

export function Search({ host, initial }: { host: Host; initial: string }) {
  const [typed, setTyped] = useState(initial);
  const query = typed.trim();
  const [settled, settle] = useSettled(query);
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

  function type(value: string) {
    setTyped(value);
    // An empty field needs no request. Settling at once drops the rows of the last search, so typing again
    // before the pause is over cannot bring them back.
    if (!value.trim()) settle("");
  }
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
