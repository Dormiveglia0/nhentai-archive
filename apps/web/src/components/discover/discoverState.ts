import type { RemoteSource } from "../../lib/api";
import { DiscoverSurface, TagFilter } from "./discoverTypes";

export const DISCOVER_STATE_KEY = "nh-archive:discover-state";

export type PersistedDiscoverState = {
  remoteSource: RemoteSource;
  surface: DiscoverSurface;
  query: string;
  submittedQuery: string;
  language: string;
  kind: string;
  sort: string;
  minRating: number;
  unimportedOnly: boolean;
  selectedTags: TagFilter[];
  page: number;
  ehCursor: string;
  ehCursorDir: "next" | "prev" | "";
  scrollY: number;
};

export type DiscoverFilterKeyInput = {
  remoteSource: RemoteSource;
  activeQuery: string;
  kind: string;
  language: string;
  minRating: number;
  selectedTags: TagFilter[];
  sort: string;
  surface: DiscoverSurface;
  unimportedOnly: boolean;
};

export function defaultDiscoverState(remoteSource: RemoteSource = "nhentai"): PersistedDiscoverState {
  return {
    remoteSource,
    surface: "feed",
    query: "",
    submittedQuery: "",
    language: "all",
    kind: "all",
    sort: "date",
    minRating: 0,
    unimportedOnly: false,
    selectedTags: [],
    page: 1,
    ehCursor: "",
    ehCursorDir: "",
    scrollY: 0,
  };
}

export function readDiscoverStateFrom(hash: string, rawSession: string | null): PersistedDiscoverState {
  const defaults = defaultDiscoverState();
  if (!rawSession) return readDiscoverHashState(defaults, hash);

  try {
    const parsed = JSON.parse(rawSession) as Partial<PersistedDiscoverState>;
    return readDiscoverHashState({
      ...defaults,
      ...parsed,
      remoteSource: parsed.remoteSource === "ehentai" ? "ehentai" : "nhentai",
      minRating: Number.isFinite(Number(parsed.minRating)) ? Math.max(0, Math.min(5, Number(parsed.minRating))) : 0,
      page: Math.max(1, Number(parsed.page) || 1),
      ehCursor: typeof parsed.ehCursor === "string" ? parsed.ehCursor : "",
      ehCursorDir: parsed.ehCursorDir === "next" || parsed.ehCursorDir === "prev" ? parsed.ehCursorDir : "",
      scrollY: Math.max(0, Number(parsed.scrollY) || 0),
      selectedTags: Array.isArray(parsed.selectedTags) ? parsed.selectedTags : [],
      surface: isDiscoverSurface(parsed.surface) ? parsed.surface : defaults.surface,
    }, hash);
  } catch {
    return readDiscoverHashState(defaults, hash);
  }
}

export function serializeDiscoverHash(state: PersistedDiscoverState): string {
  const params = new URLSearchParams();
  params.set("source", state.remoteSource);
  params.set("page", String(Math.max(1, state.page)));
  if (state.surface !== "feed") params.set("surface", state.surface);
  if (state.submittedQuery) params.set("q", state.submittedQuery);
  if (state.language !== "all") params.set("language", state.language);
  if (state.kind !== "all") params.set("kind", state.kind);
  if (state.remoteSource === "nhentai") {
    if (state.sort !== "date") params.set("sort", state.sort);
    if (state.unimportedOnly) params.set("unimported", "true");
  } else {
    if (state.minRating >= 2) params.set("min_rating", String(state.minRating));
    if (state.ehCursor && state.ehCursorDir === "next") params.set("eh_next", state.ehCursor);
    else if (state.ehCursor && state.ehCursorDir === "prev") params.set("eh_prev", state.ehCursor);
  }
  if (state.selectedTags.length === 1) {
    const tag = state.selectedTags[0];
    params.set("tag_id", String(tag.id));
    if (tag.type) params.set("tag_type", tag.type);
    if (tag.namespace) params.set("tag_ns", tag.namespace);
    if (tag.name) params.set("tag_name", tag.name);
    if (tag.slug) params.set("tag_slug", tag.slug);
    if (tag.display) params.set("tag_display", tag.display);
    if (tag.excluded) params.set("tag_excluded", "true");
  } else if (state.selectedTags.length > 1) {
    params.set("tags", JSON.stringify(state.selectedTags.map((tag) => ({
      id: tag.id,
      type: tag.type,
      namespace: tag.namespace,
      name: tag.name,
      slug: tag.slug,
      display: tag.display,
      excluded: Boolean(tag.excluded),
    }))));
  }
  return `#discover?${params.toString()}`;
}

export function canReplaceDiscoverHash(hash: string): boolean {
  const normalized = hash.replace(/^#/, "");
  const [route, query] = normalized.split("?");
  const view = new URLSearchParams(query).get("view");
  return route === "discover" && view !== "updates" && view !== "subscriptions";
}

export function discoverFilterKey(input: DiscoverFilterKeyInput): string {
  return JSON.stringify({
    remoteSource: input.remoteSource,
    activeQuery: input.activeQuery,
    kind: input.kind,
    language: input.language,
    minRating: input.minRating,
    selectedTags: input.selectedTags.map((tag) => ({
      id: tag.id,
      namespace: tag.namespace,
      name: tag.name,
      slug: tag.slug,
      type: tag.type,
      excluded: Boolean(tag.excluded),
    })),
    sort: input.sort,
    surface: input.surface,
    unimportedOnly: input.unimportedOnly,
  });
}

export function nextDiscoverFeedLoad(
  previousFilterKey: string | null,
  currentFilterKey: string,
  restoredPage: number
): { page: number; isInitialLoad: boolean } {
  // Treat "no previous key" and "same key as before" both as an initial load so
  // that React StrictMode's double-invoked effect (dev only) doesn't mistake the
  // second run for a real filter change and reset the restored page to 1.
  const isInitialLoad = previousFilterKey === null || previousFilterKey === currentFilterKey;
  return {
    page: isInitialLoad ? Math.max(1, restoredPage) : 1,
    isInitialLoad,
  };
}

function readDiscoverHashState(base: PersistedDiscoverState, hash: string): PersistedDiscoverState {
  const normalized = hash.replace(/^#/, "");
  const [route, rawQuery = ""] = normalized.split("?");
  if (route && route !== "discover") return base;

  const params = new URLSearchParams(rawQuery);
  const hashSource = params.get("source");
  const hasAnyParam = rawQuery.length > 0;
  const tagId = Number(params.get("tag_id"));
  const hasTag = Number.isFinite(tagId) && tagId > 0;
  const rawTags = params.get("tags");
  let parsedMultiTags: TagFilter[] | null = null;
  if (rawTags) {
    try {
      const candidate = JSON.parse(rawTags);
      if (Array.isArray(candidate) && candidate.length > 0) {
        parsedMultiTags = candidate.filter((item): item is TagFilter => Boolean(item && typeof item === "object" && typeof item.id === "number"));
      }
    } catch {
      parsedMultiTags = null;
    }
  }
  const hasPage = params.has("page");
  const page = Number(params.get("page"));
  // An explicit URL with parameters (page/tag/q/source) is authoritative; bare #discover restores session.
  const remoteSource: RemoteSource = hashSource === "ehentai"
    ? "ehentai"
    : hashSource === "nhentai"
      ? "nhentai"
      : (hasTag || hasPage || params.has("q"))
        ? "nhentai"
        : base.remoteSource;
  const authoritativeUrl = hasAnyParam;
  const source = authoritativeUrl ? defaultDiscoverState(remoteSource) : { ...base, remoteSource };

  const minRatingRaw = Number(params.get("min_rating"));
  const ehNext = params.get("eh_next") || "";
  const ehPrev = params.get("eh_prev") || "";
  const ehCursor = ehNext || ehPrev || (authoritativeUrl ? "" : source.ehCursor);
  const ehCursorDir: "next" | "prev" | "" = ehNext ? "next" : ehPrev ? "prev" : (authoritativeUrl ? "" : source.ehCursorDir);

  const nextPage = hasPage && Number.isFinite(page) && page > 0 ? page : authoritativeUrl ? 1 : source.page;
  const nextQuery = params.get("q") ?? source.query;
  const nextTags = parsedMultiTags
    ? parsedMultiTags
    : hasTag
      ? [{
          id: tagId,
          type: params.get("tag_type") || undefined,
          namespace: params.get("tag_ns") || undefined,
          name: params.get("tag_name") || undefined,
          slug: params.get("tag_slug") || undefined,
          display: params.get("tag_display") || undefined,
          excluded: params.get("tag_excluded") === "true",
        }]
      : source.selectedTags;
  const sameContextAsBase = remoteSource === base.remoteSource
    && nextPage === base.page
    && nextQuery === base.submittedQuery
    && ehCursor === base.ehCursor
    && ehCursorDir === base.ehCursorDir
    && JSON.stringify(nextTags.map((t) => [t.id, Boolean(t.excluded)])) === JSON.stringify(base.selectedTags.map((t) => [t.id, Boolean(t.excluded)]));

  return {
    ...source,
    remoteSource,
    page: nextPage,
    ehCursor,
    ehCursorDir,
    scrollY: sameContextAsBase ? base.scrollY : 0,
    surface: isDiscoverSurface(params.get("surface")) ? (params.get("surface") as DiscoverSurface) : source.surface,
    query: nextQuery,
    submittedQuery: nextQuery,
    language: params.get("language") ?? source.language,
    kind: params.get("kind") ?? source.kind,
    sort: params.get("sort") ?? source.sort,
    minRating: Number.isFinite(minRatingRaw) && minRatingRaw >= 2 && minRatingRaw <= 5 ? minRatingRaw : source.minRating,
    unimportedOnly: params.get("unimported") === "true" ? true : source.unimportedOnly,
    selectedTags: nextTags,
  };
}

function isDiscoverSurface(value: unknown): value is DiscoverSurface {
  return value === "feed" || value === "upload" || value === "scan";
}
