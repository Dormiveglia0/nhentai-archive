import { useEffect, useRef } from "react";

import { api } from "../../lib/api";

const SYNC_INTERVAL_MS = 15_000;
let fallbackSessionSequence = 0;

function createSessionKey() {
  try {
    const randomUUID = globalThis.crypto?.randomUUID;
    if (typeof randomUUID === "function") return randomUUID.call(globalThis.crypto);
    const getRandomValues = globalThis.crypto?.getRandomValues;
    if (typeof getRandomValues === "function") {
      const values = new Uint32Array(2);
      getRandomValues.call(globalThis.crypto, values);
      return `reader-${Date.now().toString(36)}-${values[0].toString(36)}${values[1].toString(36)}`;
    }
  } catch {
    // Reading analytics must never prevent the reader itself from opening.
  }
  fallbackSessionSequence += 1;
  return `reader-${Date.now().toString(36)}-${fallbackSessionSequence.toString(36)}`;
}

export type ReadingSessionSource =
  | { kind: "local"; id: number; cacheLease?: string | null; sourceRevision?: string | null }
  | { kind: "remote"; id: number }
  | { kind: "ehentai"; id: number; token: string }
  | null;

export function useReadingSession(source: ReadingSessionSource, pageIndex: number, currentLease?: string | null) {
  const cacheLease = source?.kind === "local" ? source.cacheLease ?? null : null;
  const sourceRevision = source?.kind === "local" ? source.sourceRevision ?? null : null;
  const ehToken = source?.kind === "ehentai" ? source.token : null;
  const sourceKey = source
    ? source.kind === "ehentai"
      ? `ehentai:${source.id}:${source.token}`
      : `${source.kind}:${source.id}:${cacheLease ?? sourceRevision ?? ""}`
    : "";
  const sourceKind = source?.kind ?? null;
  const sourceId = source?.id ?? null;
  // Each effect retains its own page and lease while a delayed start resolves.
  // Switching sources must not write the next book's page to the previous one.
  const sessionRef = useRef({ sourceKey: "", key: "", pageIndex, lease: currentLease });
  if (sessionRef.current.sourceKey !== sourceKey) {
    sessionRef.current = { sourceKey, key: sourceKey ? createSessionKey() : "", pageIndex, lease: currentLease };
  }
  const current = sessionRef.current;
  current.pageIndex = pageIndex;
  current.lease = currentLease;

  useEffect(() => {
    if (sourceKind === null || sourceId === null) return;
    let alive = true;
    let sessionId: number | null = null;
    let elapsedMs = 0;
    let activeSince = document.visibilityState === "visible" ? performance.now() : null;

    const stopClock = () => {
      if (activeSince === null) return;
      elapsedMs += performance.now() - activeSince;
      activeSince = null;
    };
    const seconds = () => Math.max(0, Math.floor((elapsedMs + (activeSince === null ? 0 : performance.now() - activeSince)) / 1000));
    const flush = (finished = false, keepalive = false) => {
      if (sessionId === null) return;
      const update = sourceKind === "local"
        ? api.updateReadingSession(sourceId, sessionId, seconds(), current.pageIndex, finished, keepalive, current.lease)
        : sourceKind === "ehentai"
          ? api.updateEhentaiReadingSession(sourceId, sessionId, seconds(), current.pageIndex, finished, keepalive)
          : api.updateRemoteReadingSession(sourceId, sessionId, seconds(), current.pageIndex, finished, keepalive);
      void update.then(() => {
        if (finished && sourceKind !== "local") window.dispatchEvent(new Event("nh-reader-state-changed"));
      }).catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopClock();
        flush();
      } else if (activeSince === null) {
        activeSince = performance.now();
      }
    };
    const onPageHide = () => {
      stopClock();
      flush(true, true);
    };
    const onPageShow = () => {
      if (document.visibilityState === "visible" && activeSince === null) activeSince = performance.now();
    };

    const interval = window.setInterval(() => flush(), SYNC_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    const started = sourceKind === "local"
      ? api.startReadingSession(sourceId, current.key, current.pageIndex, cacheLease, sourceRevision)
      : sourceKind === "ehentai" && ehToken
        ? api.startEhentaiReadingSession(sourceId, ehToken, current.key, current.pageIndex)
        : api.startRemoteReadingSession(sourceId, current.key, current.pageIndex);
    void started
      .then((session) => {
        sessionId = session.id;
        if (!alive) flush(true, true);
      })
      .catch(() => undefined);

    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      stopClock();
      flush(true, true);
    };
  }, [cacheLease, current, ehToken, sourceId, sourceKind, sourceRevision]);
}
