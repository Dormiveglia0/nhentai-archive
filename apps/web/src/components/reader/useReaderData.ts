import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type GalleryDetail, type Job, type LibraryWork, type PageInfo } from "../../lib/api";
import type { ReadingSessionSource } from "./useReadingSession";
import { workCoverHref } from "../../lib/format";
import { clamp, PERSIST_DEBOUNCE_MS, type ReaderPageItem } from "./readerHelpers";

export type ReaderSource =
  | { kind: "local"; workId: number }
  | { kind: "remote"; galleryId: number }
  | { kind: "ehentai"; galleryId: number; token: string };

export type ReaderTag = { id: number | null; key?: string; type: string; namespace?: string; name?: string; slug?: string; display: string };

export function useReaderData(source: ReaderSource) {
  const localWorkId = source.kind === "local" ? source.workId : null;
  const remoteGalleryId = source.kind === "remote" ? source.galleryId : null;
  const ehGalleryId = source.kind === "ehentai" ? source.galleryId : null;
  const ehToken = source.kind === "ehentai" ? source.token : null;
  const stableSource = useMemo<ReaderSource>(
    () => localWorkId !== null
      ? { kind: "local", workId: localWorkId }
      : ehGalleryId !== null && ehToken !== null
        ? { kind: "ehentai", galleryId: ehGalleryId, token: ehToken }
        : { kind: "remote", galleryId: remoteGalleryId! },
    [ehGalleryId, ehToken, localWorkId, remoteGalleryId],
  );
  const sourceKey = stableSource.kind === "local"
    ? `local:${stableSource.workId}`
    : stableSource.kind === "ehentai"
      ? `ehentai:${stableSource.galleryId}:${stableSource.token}`
      : `remote:${stableSource.galleryId}`;

  const [work, setWork] = useState<LibraryWork | null>(null);
  const [gallery, setGallery] = useState<GalleryDetail | null>(null);
  const [sessionSource, setSessionSource] = useState<ReadingSessionSource>(null);
  const [localPages, setLocalPages] = useState<PageInfo[]>([]);
  const [pageIndex, setPageIndex] = useState(1);
  const [completed, setCompleted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [queued, setQueued] = useState(false);
  const [revision, setRevision] = useState(0);
  const [cacheLease, setCacheLease] = useState<string | null>(null);
  const [sourceRevision, setSourceRevision] = useState<string | null>(null);
  const [preparingJob, setPreparingJob] = useState<Job | null>(null);

  const loadRequest = useRef(0);
  const importRequest = useRef(0);
  const mounted = useRef(true);
  const currentSourceKey = useRef(sourceKey);
  currentSourceKey.current = sourceKey;
  const currentReadingVersion = useRef<string | null>(null);
  currentReadingVersion.current = cacheLease || sourceRevision;
  const persistTimer = useRef<number | null>(null);
  const pendingPersist = useRef<{ workId: number; next: number; done: boolean; lease: string | null; sourceRevision: string | null } | null>(null);
  const persistTail = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      loadRequest.current += 1;
      importRequest.current += 1;
    };
  }, []);

  useEffect(() => {
    const request = ++loadRequest.current;
    let openedLease: string | null = null;
    importRequest.current += 1;
    setLoading(true);
    setError(null);
    setActionError(null);
    setNotice(null);
    setImporting(false);
    setQueued(false);
    setWork(null);
    setGallery(null);
    setLocalPages([]);
    setSessionSource(null);
    setPageIndex(1);
    setCompleted(false);
    setCacheLease(null);
    setSourceRevision(null);
    setPreparingJob(null);

    async function load() {
      try {
        if (stableSource.kind === "local") {
          let failed = false, remoteReady = false, localReady = false;
          let localCount: number | null = null;
          const snapshot = api.readerBridge(stableSource.workId).catch(() => null);
          const preparation = api.prepareReadingSource(stableSource.workId).then(value => {
            if (request !== loadRequest.current || failed) {
              if (value.lease) void api.releaseReadingSource(stableSource.workId, value.lease).catch(() => undefined);
            } else openedLease = value.lease;
            return value;
          });
          void preparation.catch(() => undefined);

          try {
            const [nextWork, nextState] = await Promise.all([
              api.work(stableSource.workId), api.readerState(stableSource.workId),
            ]);
            if (request !== loadRequest.current) return;
            setWork(nextWork);
            setPageIndex(clamp(nextState.page_index || 1, 1, Math.max(nextWork.page_count, 1)));
            setCompleted(Boolean(nextState.completed) && nextState.page_count === nextWork.page_count);
            if (nextWork.remote_gallery_id) void api.gallery(nextWork.remote_gallery_id).then(detail => {
              if (request !== loadRequest.current || (localCount !== null && detail.page_count !== localCount) || detail.pages?.length !== nextWork.page_count || detail.page_count !== nextWork.page_count || !detail.pages.every(page => page.url)) return;
              remoteReady = true; setGallery(detail); setLoading(false); setError(null);
              void snapshot.then(source => {
                if (request !== loadRequest.current || localReady || !source?.source_revision) return;
                setSourceRevision(source.source_revision);
                setSessionSource({ kind: "local", id: stableSource.workId, sourceRevision: source.source_revision });
              });
            }).catch(() => undefined);
            let prepared = await preparation;
            while (!["ready", "direct", "failed", "cancelled"].includes(prepared.status)) {
              if (request !== loadRequest.current) return;
              setPreparingJob(prepared.job ?? null);
              await new Promise(resolve => window.setTimeout(resolve, 800));
              if (request !== loadRequest.current) return;
              prepared = await api.prepareReadingSource(stableSource.workId);
            }
            openedLease = prepared.lease;
            if (request !== loadRequest.current) {
              if (openedLease) void api.releaseReadingSource(stableSource.workId, openedLease).catch(() => undefined);
              return;
            }
            setPreparingJob(prepared.job ?? null);
            if (prepared.status === "failed" || prepared.status === "cancelled") throw new Error(prepared.error || prepared.job?.error || "阅读准备已取消");
            localReady = true;
            const readyPages = prepared.pages ?? [], pageCount = readyPages.length;
            localCount = pageCount;
            if (pageCount !== nextWork.page_count) setGallery(null);
            const sameSource = remoteReady && pageCount === nextWork.page_count;
            if (sameSource) await flush();
            if (request !== loadRequest.current) return;
            setLocalPages(readyPages);
            setCacheLease(openedLease); setSourceRevision(openedLease ? null : prepared.source_revision ?? null);
            setSessionSource(previous => sameSource && previous ? previous : { kind: "local", id: stableSource.workId, cacheLease: openedLease, sourceRevision: openedLease ? null : prepared.source_revision });
            setPageIndex(previous => pageCount ? clamp(sameSource ? previous : nextState.page_index || 1, 1, pageCount) : 1);
            if (!sameSource) setCompleted(Boolean(nextState.completed) && nextState.page_count === pageCount);
          } catch (reason) {
            failed = true;
            if (remoteReady && request === loadRequest.current) setActionError(`本地准备失败，当前使用远端页面：${reason instanceof Error ? reason.message : String(reason)}`);
            else {
              if (openedLease) { void api.releaseReadingSource(stableSource.workId, openedLease).catch(() => undefined); openedLease = null; }
              throw reason;
            }
          }
        } else if (stableSource.kind === "ehentai") {
          const [detail, saved] = await Promise.all([
            api.ehentaiGallery(stableSource.galleryId, stableSource.token),
            api.ehentaiReaderState(stableSource.galleryId).catch(() => null),
          ]);
          if (request !== loadRequest.current) return;
          const count = detail.pages?.filter(page => page.url).length ?? 0;
          if (count && saved?.page_count === count) {
            setPageIndex(clamp(saved.page_index, 1, count));
            setCompleted(saved.page_index >= count);
          }
          setGallery(detail);
          if (count) setSessionSource({ kind: "ehentai", id: stableSource.galleryId, token: stableSource.token });
        } else {
          const [detail, saved] = await Promise.all([
            api.gallery(stableSource.galleryId),
            api.remoteReaderState(stableSource.galleryId).catch(() => null),
          ]);
          if (request !== loadRequest.current) return;
          const count = detail.pages?.filter(page => page.url).length ?? 0;
          if (count && saved?.page_count === count) {
            setPageIndex(clamp(saved.page_index, 1, count));
            setCompleted(saved.page_index >= count);
          }
          setGallery(detail);
          if (count) setSessionSource({ kind: "remote", id: stableSource.galleryId });
        }
      } catch (reason) {
        if (request === loadRequest.current) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (request === loadRequest.current) setLoading(false);
      }
    }

    const flush = () => {
      if (persistTimer.current) window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
      const pending = pendingPersist.current;
      pendingPersist.current = null;
      if (pending) persistTail.current = persistTail.current.catch(() => undefined)
        .then(() => api.updateReaderState(pending.workId, pending.next, pending.done, pending.lease, true, pending.sourceRevision)).catch(() => undefined);
      return persistTail.current;
    };
    const release = () => {
      const flushed = flush();
      if (openedLease && stableSource.kind === "local") {
        const lease = openedLease;
        void flushed.then(() => api.releaseReadingSource(stableSource.workId, lease)).catch(() => undefined);
      }
    };
    const onPageHide = (event: PageTransitionEvent) => { if (event.persisted) void flush(); else release(); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setRevision((value) => value + 1); };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    void load();
    return () => {
      loadRequest.current += 1;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      release();
    };
  }, [revision, sourceKey, stableSource]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!actionError) return;
    const timer = window.setTimeout(() => setActionError(null), 5600);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  const pages = useMemo<ReaderPageItem[]>(() => {
    if (stableSource.kind === "local") {
      const query = cacheLease ? `?lease=${cacheLease}` : sourceRevision ? `?source_revision=${sourceRevision}` : "";
      if (localPages.length) return localPages.map((page) => ({
        key: `local-${stableSource.workId}-${revision}-${page.page_index}`,
        pageIndex: page.page_index,
        width: page.width ?? gallery?.pages?.[page.page_index - 1]?.width ?? undefined,
        height: page.height ?? gallery?.pages?.[page.page_index - 1]?.height ?? undefined,
        src: `/api/works/${stableSource.workId}/pages/${page.page_index}${query}`,
        thumbSrc: `/api/works/${stableSource.workId}/pages/${page.page_index}/thumb${query}`,
        alternateSrc: gallery?.pages?.length === localPages.length ? gallery.pages[page.page_index - 1]?.url : undefined,
      }));
      return (gallery?.pages ?? []).map((page, index) => ({
        key: `local-${stableSource.workId}-${revision}-${index + 1}`,
        pageIndex: index + 1, width: page.width ?? undefined, height: page.height ?? undefined, src: page.url || "",
      }));
    }
    const isEh = stableSource.kind === "ehentai";
    return (gallery?.pages ?? []).filter((page) => Boolean(page.url)).map((page, index) => ({
      key: `${isEh ? "ehentai" : "remote"}-${page.index ?? index + 1}`,
      pageIndex: index + 1,
      src: page.url!,
      thumbSrc: page.thumb_url,
      width: page.width ?? undefined,
      height: page.height ?? undefined,
      deferUntilVisible: isEh,
    }));
  }, [cacheLease, gallery?.pages, localPages, sourceRevision, stableSource, revision]);

  const isEhentai = stableSource.kind === "ehentai";
  const isRemote = stableSource.kind !== "local";
  const pageCount = pages.length;
  const title = isRemote
    ? gallery?.title.japanese || gallery?.title.pretty || gallery?.title.english || `Gallery ${ehGalleryId ?? remoteGalleryId}`
    : work?.display_title || work?.title || "NH Archive";
  const coverSrc = isRemote ? gallery?.thumbnail?.url || gallery?.cover?.url || null : work ? workCoverHref(work) : null;
  const tags = useMemo<ReaderTag[]>(() => {
    const sourceTags = isRemote ? gallery?.tags : work?.tags;
    return (sourceTags ?? []).map((tag) => ({
      id: tag.id,
      key: "key" in tag ? tag.key : undefined,
      type: tag.type || "tag",
      namespace: "namespace" in tag ? tag.namespace : undefined,
      name: tag.name,
      slug: tag.slug,
      display: tag.display || tag.name || tag.slug || String(tag.id),
    }));
  }, [gallery?.tags, isRemote, work?.tags]);
  const progressPercent = pageCount ? Math.round((clamp(pageIndex, 1, pageCount) / pageCount) * 100) : 0;

  const persistLocal = useCallback((next: number, done: boolean) => {
    if (stableSource.kind !== "local" || (!cacheLease && !sourceRevision)) return;
    if (persistTimer.current) window.clearTimeout(persistTimer.current);
    const workId = stableSource.workId;
    const requestSource = sourceKey;
    pendingPersist.current = { workId, next, done, lease: cacheLease, sourceRevision };
    persistTimer.current = window.setTimeout(() => {
      persistTimer.current = null;
      pendingPersist.current = null;
      persistTail.current = persistTail.current.catch(() => undefined)
        .then(() => api.updateReaderState(workId, next, done, cacheLease, false, sourceRevision))
        .catch((reason) => {
          if (mounted.current && currentSourceKey.current === requestSource && currentReadingVersion.current === (cacheLease || sourceRevision)) setActionError(reason instanceof Error ? reason.message : String(reason));
        });
    }, PERSIST_DEBOUNCE_MS);
  }, [cacheLease, sourceKey, sourceRevision, stableSource]);

  const setPage = useCallback((next: number, done = false) => {
    if (!pageCount) return;
    const bounded = clamp(next, 1, pageCount);
    const isDone = done || bounded >= pageCount;
    setPageIndex(bounded);
    setCompleted(isDone);
    setActionError(null);
    persistLocal(bounded, isDone);
  }, [pageCount, persistLocal]);

  const markCompleted = useCallback(() => setPage(pageCount, true), [pageCount, setPage]);

  const retrySource = useCallback(async () => {
    if (stableSource.kind !== "local" || !sourceRevision) return true;
    try {
      const prepared = await api.prepareReadingSource(stableSource.workId);
      if (prepared.lease) await api.releaseReadingSource(stableSource.workId, prepared.lease);
      if (!mounted.current || currentSourceKey.current !== sourceKey || currentReadingVersion.current !== sourceRevision) return false;
      if (prepared.status === "direct" && prepared.source_revision === sourceRevision) return true;
      setRevision((value) => value + 1);
    } catch (reason) {
      if (mounted.current && currentSourceKey.current === sourceKey && currentReadingVersion.current === sourceRevision) setActionError(reason instanceof Error ? reason.message : String(reason));
    }
    return false;
  }, [sourceKey, sourceRevision, stableSource]);

  const toggleFavorite = useCallback(async () => {
    if (!work) return;
    setActionError(null);
    try {
      const updated = await api.setWorkFavorite(work.id, !work.favorite);
      if (!mounted.current || currentSourceKey.current !== sourceKey) return;
      setWork(updated);
      setNotice(updated.favorite ? "已加入收藏。" : "已取消收藏。");
    } catch (reason) {
      if (mounted.current && currentSourceKey.current === sourceKey) {
        setActionError(reason instanceof Error ? reason.message : String(reason));
      }
    }
  }, [sourceKey, work]);

  const importRemote = useCallback(async () => {
    if (stableSource.kind !== "remote" || importing || queued) return;
    const request = ++importRequest.current;
    setImporting(true);
    setActionError(null);
    try {
      await api.importGallery(stableSource.galleryId);
      if (!mounted.current || request !== importRequest.current) return;
      setQueued(true);
      setNotice(`Gallery ${stableSource.galleryId} 已提交到导入队列。`);
    } catch (reason) {
      if (mounted.current && request === importRequest.current) setActionError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current && request === importRequest.current) setImporting(false);
    }
  }, [importing, queued, stableSource]);

  return {
    loading,
    error,
    actionError,
    notice,
    importing,
    queued,
    cacheLease,
    sourceRevision,
    sessionSource,
    preparingJob,
    isRemote,
    isEhentai,
    remoteToken: ehToken,
    sourceKey,
    title,
    coverSrc,
    tags,
    pages,
    pageIndex,
    pageCount,
    progressPercent,
    completed,
    work,
    gallery,
    setPage,
    markCompleted,
    retrySource,
    toggleFavorite,
    importRemote,
    reload: () => {
      if (preparingJob && ["failed", "cancelled"].includes(preparingJob.status)) {
        void api.retryJob(preparingJob.id).then(() => setRevision((value) => value + 1))
          .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
      } else setRevision((value) => value + 1);
    },
  };
}
