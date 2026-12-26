import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type GallerySummary, type RemoteSource, type RemoteTag } from "../../lib/api";
import { navigate, pageHref } from "../../lib/navigation";
import {
  canReplaceDiscoverHash,
  defaultDiscoverState,
  discoverFilterKey,
  DISCOVER_STATE_KEY,
  type PersistedDiscoverState,
  readDiscoverStateFrom,
  serializeDiscoverHash,
} from "./discoverState";
import type { TagFilter } from "./discoverTypes";

const SURFACE = "feed" as const;
const EH_URL_RE = /https?:\/\/(?:e-hentai|exhentai)\.org\/g\/(\d+)\/([0-9a-f]{10})/i;
const EH_SHORT_RE = /^(?:g\/)?(\d+)\/([0-9a-f]{10})\/?$/i;

function parseEhentaiTarget(value: string): { gid: number; token: string } | null {
  const trimmed = value.trim();
  const urlMatch = trimmed.match(EH_URL_RE);
  if (urlMatch) return { gid: Number(urlMatch[1]), token: urlMatch[2].toLowerCase() };
  const shortMatch = trimmed.match(EH_SHORT_RE);
  if (shortMatch) return { gid: Number(shortMatch[1]), token: shortMatch[2].toLowerCase() };
  return null;
}

function galleryKey(item: Pick<GallerySummary, "remote" | "gallery_id">): string {
  return `${item.remote}:${item.gallery_id}`;
}

export function useDiscoverState(
  initialSource: RemoteSource | undefined,
  initialTag: RemoteTag | undefined,
  perPage: number,
  active = true,
) {
  const restored = useMemo(readDiscoverState, []);
  const [remoteSource, setRemoteSourceState] = useState<RemoteSource>(() => initialSource ?? restored.remoteSource);
  const [query, setQuery] = useState(restored.query);
  const [submittedQuery, setSubmittedQuery] = useState(restored.submittedQuery);
  const [language, setLanguage] = useState(restored.language);
  const [kind, setKind] = useState(restored.kind);
  const [sort, setSort] = useState(restored.sort);
  const [minRating, setMinRating] = useState(restored.minRating);
  const [unimportedOnly, setUnimportedOnly] = useState(restored.unimportedOnly);
  const [selectedTags, setSelectedTags] = useState<TagFilter[]>(() => initialTag ? [initialTag] : restored.selectedTags);
  const [page, setPage] = useState(restored.page);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState<number | null>(0);
  const [totalApprox, setTotalApprox] = useState(false);
  const [ehCursor, setEhCursor] = useState(restored.ehCursor);
  const [ehCursorDir, setEhCursorDir] = useState<"next" | "prev" | "">(restored.ehCursorDir);
  const [ehNextCursor, setEhNextCursor] = useState<string | null>(null);
  const [ehPrevCursor, setEhPrevCursor] = useState<string | null>(null);
  const [ehHost, setEhHost] = useState<string>("e-hentai.org");
  const [items, setItems] = useState<GallerySummary[]>([]);
  const [popularBySource, setPopularBySource] = useState<Partial<Record<RemoteSource, GallerySummary[]>>>({});
  const [popularLoading, setPopularLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [importingKeys, setImportingKeys] = useState<Set<string>>(() => new Set());
  const [queuedKeys, setQueuedKeys] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeQuery = submittedQuery;
  const initialTagKey = initialTag ? `${initialSource ?? ""}:${initialTag.id}` : null;
  const initialPageRef = useRef(restored.page);
  const initialEhCursorRef = useRef<{ cursor: string; dir: "next" | "prev" | "" }>({
    cursor: restored.ehCursor,
    dir: restored.ehCursorDir,
  });
  const currentPageRef = useRef(restored.page);
  const lastFilterKeyRef = useRef<string | null>(null);
  const historyPageRef = useRef<{ page: number; cursor: string; dir: "next" | "prev" | "" } | null>(null);
  const restoreScrollRef = useRef(restored.scrollY);
  const initialTagSeenRef = useRef(initialTagKey);
  const lastInitialSourceRef = useRef<RemoteSource | undefined>(initialSource);
  const feedRequestRef = useRef(0);
  const randomRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const activeSourceRef = useRef(remoteSource);
  activeSourceRef.current = remoteSource;
  const effectivePerPage = remoteSource === "ehentai" ? 25 : perPage;

  const filterKey = useMemo(
    () => discoverFilterKey({
      remoteSource,
      activeQuery,
      kind,
      language,
      minRating,
      selectedTags,
      sort,
      surface: SURFACE,
      unimportedOnly,
    }),
    [remoteSource, activeQuery, kind, language, minRating, selectedTags, sort, unimportedOnly],
  );

  const loadFeed = useCallback(async (
    nextPage: number,
    options?: { queryOverride?: string; cursor?: string; cursorDir?: "next" | "prev" | "" },
  ) => {
    if (effectivePerPage < 1) return;
    const request = ++feedRequestRef.current;
    randomRequestRef.current += 1;
    setLoading(true);
    setError(null);
    setNotice(null);
    const remoteQuery = options?.queryOverride ?? activeQuery;

    try {
      if (remoteSource === "ehentai") {
        const cursor = options?.cursor ?? "";
        const cursorDir = options?.cursorDir ?? "";
        const payload = await api.ehentaiFeed({
          q: remoteQuery,
          category: kind,
          language,
          min_rating: minRating >= 2 ? minRating : null,
          tag_names: selectedTags.map(ehTagQueryValue).filter(Boolean),
          next: cursorDir === "next" && cursor ? cursor : null,
          prev: cursorDir === "prev" && cursor ? cursor : null,
        });
        if (feedRequestRef.current !== request) return;
        setItems(payload.result);
        setQueuedKeys((prev) => {
          if (!prev.size) return prev;
          const imported = new Set(payload.result.filter((item) => item.imported).map(galleryKey));
          if (!imported.size) return prev;
          const next = new Set(prev);
          imported.forEach((k) => next.delete(k));
          return next.size === prev.size ? prev : next;
        });
        setTotal(typeof payload.total === "number" ? payload.total : null);
        setTotalApprox(Boolean(payload.total_approx));
        setTotalPages(1);
        setEhNextCursor(payload.next_cursor ?? null);
        setEhPrevCursor(payload.prev_cursor ?? null);
        if (payload.host) setEhHost(payload.host);
        setEhCursor(cursor);
        setEhCursorDir(cursorDir);
        currentPageRef.current = nextPage;
        setPage(nextPage);
        if (selectedTags.length) {
          setNotice(tagFilterNotice(selectedTags, "ehentai"));
        }
        return;
      }

      const payload = await api.feed({
        q: remoteQuery,
        page: nextPage,
        per_page: effectivePerPage,
        sort,
        language,
        type: kind,
        tag_id: shouldUseTagged(selectedTags, remoteQuery, language, kind) ? selectedTags[0].id : null,
        tag_names: shouldUseTagged(selectedTags, remoteQuery, language, kind)
          ? []
          : selectedTags.map(tagQueryValue).filter(Boolean),
        unimported_only: unimportedOnly,
      });
      if (feedRequestRef.current !== request) return;

      setItems(payload.result);
      setTotal(typeof payload.total === "number" ? payload.total : null);
      setTotalApprox(false);
      setTotalPages(payload.num_pages || 1);
      setEhNextCursor(null);
      setEhPrevCursor(null);
      currentPageRef.current = nextPage;
      setPage(nextPage);
      if (selectedTags.length) {
        setNotice(tagFilterNotice(selectedTags, "nhentai"));
      } else if (payload.reason === "min_query_length") {
        setNotice("请输入关键词，或使用语言、类型、tag 组成远端查询。");
      }
    } catch (exception) {
      if (feedRequestRef.current === request) {
        setError(exception instanceof Error ? exception.message : String(exception));
      }
    } finally {
      if (feedRequestRef.current === request) setLoading(false);
    }
  }, [activeQuery, effectivePerPage, kind, language, minRating, remoteSource, selectedTags, sort, unimportedOnly]);

  useEffect(() => {
    if (!active || effectivePerPage < 1) return;
    const previousKey = lastFilterKeyRef.current;
    const filterChanged = previousKey !== null && previousKey !== filterKey;
    const historyEntry = historyPageRef.current;
    const nextPage = historyEntry?.page ?? (previousKey === null ? initialPageRef.current : filterChanged ? 1 : currentPageRef.current);
    const nextCursor = historyEntry ? historyEntry.cursor : (previousKey === null ? initialEhCursorRef.current.cursor : filterChanged ? "" : ehCursor);
    const nextCursorDir = historyEntry ? historyEntry.dir : (previousKey === null ? initialEhCursorRef.current.dir : filterChanged ? "" : ehCursorDir);
    historyPageRef.current = null;
    lastFilterKeyRef.current = filterKey;
    if (filterChanged && historyEntry === null) {
      currentPageRef.current = 1;
      setPage(1);
      setEhCursor("");
      setEhCursorDir("");
      restoreScrollRef.current = 0;
      scrollDiscoverTo(0);
    }
    void loadFeed(nextPage, { cursor: nextCursor, cursorDir: nextCursorDir });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, effectivePerPage, filterKey, loadFeed]);

  useEffect(() => {
    mountedRef.current = true;
    const refreshRuntime = () => {
      void api.ehentaiRuntime()
        .then((runtime) => {
          if (mountedRef.current && runtime.host) setEhHost(runtime.host);
        })
        .catch(() => undefined);
    };
    const handleSettingsChanged = () => {
      setPopularBySource({});
      setQueuedKeys(new Set());
      refreshRuntime();
    };
    refreshRuntime();
    window.addEventListener("nh-settings-changed", handleSettingsChanged);
    return () => {
      mountedRef.current = false;
      feedRequestRef.current += 1;
      randomRequestRef.current += 1;
      window.removeEventListener("nh-settings-changed", handleSettingsChanged);
    };
  }, []);

  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previous;
    };
  }, []);

  useEffect(() => {
    const restoreHistoryEntry = (event: PopStateEvent) => {
      if (!canReplaceDiscoverHash(window.location.hash)) return;
      const next = readDiscoverState(event.state);
      const nextFilterKey = discoverFilterKey({
        remoteSource: next.remoteSource,
        activeQuery: next.submittedQuery,
        kind: next.kind,
        language: next.language,
        minRating: next.minRating,
        selectedTags: next.selectedTags,
        sort: next.sort,
        surface: SURFACE,
        unimportedOnly: next.unimportedOnly,
      });
      const filtersChanged = nextFilterKey !== filterKey;
      const returningFromReader = Boolean(document.querySelector(".app-route-reader"));

      if (returningFromReader && !filtersChanged) {
        restoreScrollRef.current = 0;
        return;
      }

      historyPageRef.current = filtersChanged ? { page: next.page, cursor: next.ehCursor, dir: next.ehCursorDir } : null;
      currentPageRef.current = next.page;
      restoreScrollRef.current = next.scrollY;
      setRemoteSourceState(next.remoteSource);
      setQuery(next.query);
      setSubmittedQuery(next.submittedQuery);
      setLanguage(next.language);
      setKind(next.kind);
      setSort(next.sort);
      setMinRating(next.minRating);
      setUnimportedOnly(next.unimportedOnly);
      setSelectedTags(next.selectedTags);
      setPage(next.page);
      setEhCursor(next.ehCursor);
      setEhCursorDir(next.ehCursorDir);
      scrollDiscoverTo(next.scrollY);
      if (!filtersChanged) void loadFeed(next.page, { cursor: next.ehCursor, cursorDir: next.ehCursorDir });
    };
    window.addEventListener("popstate", restoreHistoryEntry);
    return () => window.removeEventListener("popstate", restoreHistoryEntry);
  }, [filterKey, loadFeed]);

  useEffect(() => {
    if (!active) return;
    persistDiscoverState(currentDiscoverState({
      remoteSource,
      surface: SURFACE,
      query,
      submittedQuery,
      language,
      kind,
      sort,
      minRating,
      unimportedOnly,
      selectedTags,
      page,
      ehCursor,
      ehCursorDir,
    }), true);
  }, [active, ehCursor, ehCursorDir, kind, language, minRating, page, query, remoteSource, selectedTags, sort, submittedQuery, unimportedOnly]);

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    const persistScroll = () => {
      timer = 0;
      persistDiscoverState({
        remoteSource,
        surface: SURFACE,
        query,
        submittedQuery,
        language,
        kind,
        sort,
        minRating,
        unimportedOnly,
        selectedTags,
        page,
        ehCursor,
        ehCursorDir,
        scrollY: discoverScrollTop(),
      }, false);
    };
    const handleScroll = () => {
      if (!timer) timer = window.setTimeout(persistScroll, 250);
    };
    const target = discoverScrollElement() ?? window;
    target.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", handleScroll);
      if (timer) window.clearTimeout(timer);
    };
  }, [active, ehCursor, ehCursorDir, kind, language, minRating, page, query, remoteSource, selectedTags, sort, submittedQuery, unimportedOnly]);

  useEffect(() => {
    if (loading || !items.length || !restoreScrollRef.current) return;
    const top = restoreScrollRef.current;
    restoreScrollRef.current = 0;
    const timers = [0, 120, 320].map((delay) => window.setTimeout(() => scrollDiscoverTo(top), delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [items.length, loading]);

  useEffect(() => {
    if (!initialSource || lastInitialSourceRef.current === initialSource) return;
    lastInitialSourceRef.current = initialSource;
    if (initialTagKey) return;
    if (initialSource === activeSourceRef.current) return;
    randomRequestRef.current += 1;
    setRemoteSourceState(initialSource);
    setKind("all");
    setSort("date");
    setMinRating(0);
    setUnimportedOnly(false);
    setSelectedTags([]);
    setEhCursor("");
    setEhCursorDir("");
    setEhNextCursor(null);
    setEhPrevCursor(null);
    setItems([]);
    setError(null);
    setNotice(null);
    currentPageRef.current = 1;
    setPage(1);
  }, [initialSource, initialTagKey]);

  useEffect(() => {
    if (!initialTagKey || !initialTag || initialTagSeenRef.current === initialTagKey) return;
    initialTagSeenRef.current = initialTagKey;
    if (initialSource) {
      lastInitialSourceRef.current = initialSource;
      setRemoteSourceState(initialSource);
    }
    setQuery("");
    setSubmittedQuery("");
    setLanguage("all");
    setKind("all");
    setSort("date");
    setMinRating(0);
    setUnimportedOnly(false);
    setSelectedTags([initialTag]);
    setEhCursor("");
    setEhCursorDir("");
    currentPageRef.current = 1;
    setPage(1);
  }, [initialSource, initialTag, initialTagKey]);

  const popularItems = popularBySource[remoteSource] ?? [];
  const showPopular = !activeQuery && !selectedTags.length && page === 1 && !ehCursor && kind === "all" && language === "all" && minRating === 0;
  useEffect(() => {
    if (!active || !showPopular || popularItems.length) {
      setPopularLoading(false);
      return;
    }
    let cancelled = false;
    setPopularLoading(true);
    const request = remoteSource === "ehentai" ? api.ehentaiPopular() : api.popular();
    void request
      .then((payload) => {
        if (!cancelled) {
          setPopularBySource((previous) => ({ ...previous, [remoteSource]: payload.result }));
        }
      })
      .catch((exception) => {
        if (!cancelled) setNotice(exception instanceof Error ? exception.message : String(exception));
      })
      .finally(() => {
        if (!cancelled) setPopularLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, showPopular, popularItems.length, remoteSource]);

  function setRemoteSource(nextSource: RemoteSource) {
    if (nextSource === remoteSource) return;
    randomRequestRef.current += 1;
    lastInitialSourceRef.current = nextSource;
    setRemoteSourceState(nextSource);
    setKind("all");
    setSort("date");
    setMinRating(0);
    setUnimportedOnly(false);
    setSelectedTags([]);
    setEhCursor("");
    setEhCursorDir("");
    setEhNextCursor(null);
    setEhPrevCursor(null);
    setItems([]);
    setError(null);
    setNotice(null);
    currentPageRef.current = 1;
    setPage(1);
  }

  function openDetail(item: GallerySummary) {
    const state = snapshot();
    persistDiscoverState(state, true);
    navigate({
      name: "gallery",
      galleryId: item.gallery_id,
      remote: item.remote,
      token: item.remote_token,
      returnTo: serializeDiscoverHash(state).replace(/^#/, ""),
    });
  }

  const returnToHash = useMemo(
    () => serializeDiscoverHash({
      remoteSource,
      surface: SURFACE,
      query: submittedQuery,
      submittedQuery,
      language,
      kind,
      sort,
      minRating,
      unimportedOnly,
      selectedTags,
      page,
      ehCursor,
      ehCursorDir,
      scrollY: 0,
    }).replace(/^#/, ""),
    [ehCursor, ehCursorDir, kind, language, minRating, page, remoteSource, selectedTags, sort, submittedQuery, unimportedOnly],
  );

  function detailHref(item: GallerySummary) {
    return pageHref({
      name: "gallery",
      galleryId: item.gallery_id,
      remote: item.remote,
      token: item.remote_token,
      returnTo: returnToHash,
    });
  }

  async function openRandom() {
    const requestId = ++randomRequestRef.current;
    const requestedSource = remoteSource;
    const returnTo = serializeDiscoverHash(snapshot()).replace(/^#/, "");
    setLoading(true);
    setError(null);
    try {
      if (requestedSource === "ehentai") {
        const detail = await api.ehentaiRandom();
        if (!mountedRef.current || randomRequestRef.current !== requestId || activeSourceRef.current !== requestedSource) return;
        navigate({ name: "gallery", galleryId: detail.gallery_id, remote: "ehentai", token: detail.remote_token, returnTo });
      } else {
        const detail = await api.random();
        if (!mountedRef.current || randomRequestRef.current !== requestId || activeSourceRef.current !== requestedSource) return;
        navigate({ name: "gallery", galleryId: detail.gallery_id, remote: "nhentai", returnTo });
      }
    } catch (exception) {
      if (mountedRef.current && randomRequestRef.current === requestId) {
        setError(exception instanceof Error ? exception.message : String(exception));
      }
    } finally {
      if (mountedRef.current && randomRequestRef.current === requestId) {
        setLoading(false);
      }
    }
  }

  async function submitToolbar() {
    const nextQuery = query.trim();
    const ehTarget = parseEhentaiTarget(nextQuery);
    if (ehTarget) {
      navigate({ name: "gallery", galleryId: ehTarget.gid, remote: "ehentai", token: ehTarget.token });
      return;
    }
    if (remoteSource === "nhentai" && /^\d+$/.test(nextQuery)) {
      navigate({ name: "gallery", galleryId: Number(nextQuery), remote: "nhentai" });
      return;
    }
    if (nextQuery === submittedQuery) {
      setEhCursor("");
      setEhCursorDir("");
      await loadFeed(1, { queryOverride: nextQuery, cursor: "", cursorDir: "" });
      return;
    }
    setEhCursor("");
    setEhCursorDir("");
    currentPageRef.current = 1;
    setPage(1);
    setSubmittedQuery(nextQuery);
  }

  function clearQuery() {
    setQuery("");
    if (!submittedQuery) return;
    setEhCursor("");
    setEhCursorDir("");
    currentPageRef.current = 1;
    setPage(1);
    setSubmittedQuery("");
  }

  const isImporting = useCallback((item: GallerySummary) => importingKeys.has(galleryKey(item)), [importingKeys]);
  const isQueued = useCallback((item: GallerySummary) => queuedKeys.has(galleryKey(item)), [queuedKeys]);

  async function enqueueGallery(item: GallerySummary) {
    const key = galleryKey(item);
    if (importingKeys.has(key) || queuedKeys.has(key)) return;
    setError(null);
    if (item.remote === "ehentai" && !item.remote_token) {
      setError(`EH #${item.gallery_id} 缺少访问凭证（token），无法加入下载队列。`);
      return;
    }
    setImportingKeys((prev) => new Set(prev).add(key));
    try {
      if (item.remote === "ehentai" && item.remote_token) {
        const job = await api.importEhentaiGallery(item.gallery_id, item.remote_token);
        if (!mountedRef.current) return;
        setQueuedKeys((prev) => new Set(prev).add(key));
        setNotice(`EH #${item.gallery_id} 已加入下载队列（任务 #${job.id}），完成后自动迁入默认媒体库。`);
      } else {
        await api.importGallery(item.gallery_id);
        if (!mountedRef.current) return;
        setQueuedKeys((prev) => new Set(prev).add(key));
        setNotice(`Gallery ${item.gallery_id} 已加入真实导入队列。`);
      }
    } catch (exception) {
      if (mountedRef.current) {
        setError(exception instanceof Error ? exception.message : String(exception));
      }
    } finally {
      if (mountedRef.current) {
        setImportingKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    }
  }

  function pickTag(tag: RemoteTag) {
    const defaults = defaultDiscoverState(remoteSource);
    setQuery(defaults.query);
    setSubmittedQuery(defaults.submittedQuery);
    setLanguage(defaults.language);
    setKind(defaults.kind);
    setSort(defaults.sort);
    setMinRating(defaults.minRating);
    setUnimportedOnly(defaults.unimportedOnly);
    setSelectedTags([{ ...tag, excluded: false }]);
    setEhCursor("");
    setEhCursorDir("");
    currentPageRef.current = 1;
    setPage(1);
  }

  function loadPage(nextPage: number) {
    const boundedPage = Math.max(1, nextPage);
    const current = snapshot();
    persistDiscoverState(current, false);
    currentPageRef.current = boundedPage;
    setPage(boundedPage);
    persistDiscoverState({ ...current, page: boundedPage, scrollY: 0 }, true, "push");
    scrollDiscoverFeedToTop();
    void loadFeed(boundedPage).then(scrollDiscoverFeedToTop);
  }

  function navigateEhCursor(action: "first" | "prev" | "next") {
    if (loading) return;
    const current = snapshot();
    persistDiscoverState(current, false);
    let nextPage = 1;
    let cursor = "";
    let cursorDir: "next" | "prev" | "" = "";
    if (action === "next" && ehNextCursor) {
      nextPage = page + 1;
      cursor = ehNextCursor;
      cursorDir = "next";
    } else if (action === "prev" && ehPrevCursor) {
      nextPage = Math.max(1, page - 1);
      cursor = ehPrevCursor;
      cursorDir = "prev";
    } else if (action !== "first") {
      return;
    }
    currentPageRef.current = nextPage;
    setPage(nextPage);
    setEhCursor(cursor);
    setEhCursorDir(cursorDir);
    persistDiscoverState(
      { ...current, page: nextPage, ehCursor: cursor, ehCursorDir: cursorDir, scrollY: 0 },
      true,
      "push",
    );
    scrollDiscoverFeedToTop();
    void loadFeed(nextPage, { cursor, cursorDir }).then(scrollDiscoverFeedToTop);
  }

  function currentHash() {
    return serializeDiscoverHash(snapshot());
  }

  function snapshot(): PersistedDiscoverState {
    return {
      remoteSource,
      surface: SURFACE,
      query,
      submittedQuery,
      language,
      kind,
      sort,
      minRating,
      unimportedOnly,
      selectedTags,
      page,
      ehCursor,
      ehCursorDir,
      scrollY: discoverScrollTop(),
    };
  }

  return {
    remoteSource,
    setRemoteSource,
    ehHost,
    query,
    language,
    kind,
    sort,
    minRating,
    unimportedOnly,
    selectedTags,
    page,
    totalPages,
    total,
    totalApprox,
    ehNextCursor,
    ehPrevCursor,
    items,
    loading,
    error,
    notice,
    showPopular,
    popularLoading,
    popularItems,
    openDetail,
    detailHref,
    currentHash,
    openRandom,
    enqueueGallery,
    isImporting,
    isQueued,
    submitToolbar,
    clearQuery,
    pickTag,
    loadPage,
    navigateEhCursor,
    setQuery,
    setLanguage,
    setKind,
    setSort,
    setMinRating,
    setUnimportedOnly,
    setSelectedTags,
  };
}

function shouldUseTagged(tags: TagFilter[], query: string, language: string, kind: string) {
  return tags.length === 1 && !tags[0].excluded && !query.trim() && language === "all" && kind === "all";
}

function tagQueryValue(tag: TagFilter) {
  const value = tag.name || tag.slug || "";
  const clause = value && tag.type ? `${tag.type}:${value}` : value;
  return clause && tag.excluded ? `-${clause}` : clause;
}

function ehTagQueryValue(tag: TagFilter) {
  const ns = tag.namespace || (tag.type && tag.type !== "tag" ? tag.type : "");
  const value = tag.name || tag.slug || "";
  if (!value) return "";
  const clause = ns && !value.includes(":") ? `${ns}:${value}` : value;
  return tag.excluded ? `-${clause}` : clause;
}

function displayTag(tag: TagFilter) {
  return tag.display || tag.name || tag.slug || String(tag.id);
}

function tagFilterNotice(tags: TagFilter[], source: RemoteSource) {
  const included = tags.filter((tag) => !tag.excluded).map(displayTag);
  const excluded = tags.filter((tag) => tag.excluded).map(displayTag);
  const suffix = source === "ehentai" ? "；使用 E-Hentai 标签语法检索。" : "；远端查询使用原始 tag 标识。";
  return [
    included.length ? `包含「${included.join(" / ")}」` : "",
    excluded.length ? `排除「${excluded.join(" / ")}」` : "",
  ].filter(Boolean).join("；") + suffix;
}

function readDiscoverState(historyState: unknown = window.history.state): PersistedDiscoverState {
  try {
    const saved = historyState && typeof historyState === "object"
      ? (historyState as Record<string, unknown>)[DISCOVER_STATE_KEY]
      : null;
    const raw = saved ? JSON.stringify(saved) : window.sessionStorage.getItem(DISCOVER_STATE_KEY);
    return readDiscoverStateFrom(window.location.hash, raw);
  } catch {
    return readDiscoverStateFrom(window.location.hash, null);
  }
}

function persistDiscoverState(state: PersistedDiscoverState, syncUrl: boolean, historyMode: "replace" | "push" = "replace") {
  try {
    window.sessionStorage.setItem(DISCOVER_STATE_KEY, JSON.stringify(state));
  } catch {
    // Session storage only preserves navigation context; unavailable storage is non-fatal.
  }
  const currentHistory = window.history.state;
  const nextHistory = {
    ...(currentHistory && typeof currentHistory === "object" ? currentHistory : {}),
    [DISCOVER_STATE_KEY]: state,
  };
  const nextHash = syncUrl && canReplaceDiscoverHash(window.location.hash) ? serializeDiscoverHash(state) : undefined;
  if (historyMode === "push" && nextHash && window.location.hash !== nextHash) {
    window.history.pushState(nextHistory, "", nextHash);
    return;
  }
  if (nextHash) window.history.replaceState(nextHistory, "", nextHash);
  else window.history.replaceState(nextHistory, "");
}

function currentDiscoverState(state: Omit<PersistedDiscoverState, "scrollY">): PersistedDiscoverState {
  return { ...state, scrollY: discoverScrollTop() };
}

function discoverScrollElement() {
  return document.querySelector<HTMLElement>(".folio-scroll");
}

function discoverScrollTop() {
  return discoverScrollElement()?.scrollTop ?? window.scrollY;
}

function scrollDiscoverTo(top: number) {
  const scroll = discoverScrollElement();
  if (scroll) scroll.scrollTo({ top, behavior: "auto" });
  else window.scrollTo({ top, behavior: "auto" });
}

function scrollDiscoverFeedToTop() {
  window.requestAnimationFrame(() => {
    const scroll = discoverScrollElement();
    const feed = document.querySelector<HTMLElement>(".folio-discover-feed");
    if (scroll && feed) scroll.scrollTo({ top: scroll.scrollTop + feed.getBoundingClientRect().top - scroll.getBoundingClientRect().top, behavior: "auto" });
  });
}
