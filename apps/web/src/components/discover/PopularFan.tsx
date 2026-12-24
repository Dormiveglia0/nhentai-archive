import { Check, ChevronDown, Download, Flame, Heart, Library, LoaderCircle, Star } from "lucide-react";
import { useState } from "react";

import type { GallerySummary } from "../../lib/api";
import { pageHref } from "../../lib/navigation";
import { AmbientCover } from "../folio/ui/AmbientCover";

const POPULAR_EXPANDED_KEY = "nh-archive:popular-expanded";

function readExpandedState(): boolean {
  try {
    return window.sessionStorage.getItem(POPULAR_EXPANDED_KEY) !== "false";
  } catch {
    return true;
  }
}

type Props = {
  loading: boolean;
  items: GallerySummary[];
  blurCovers: boolean;
  onOpen: (item: GallerySummary) => void;
  hrefFor: (item: GallerySummary) => string;
  onImport: (item: GallerySummary) => void;
  isImporting?: (item: GallerySummary) => boolean;
  isQueued?: (item: GallerySummary) => boolean;
};

export function PopularFan({
  loading,
  items,
  blurCovers,
  onOpen,
  hrefFor,
  onImport,
  isImporting,
  isQueued,
}: Props) {
  const [expanded, setExpanded] = useState(readExpandedState);
  const [landscapeKeys, setLandscapeKeys] = useState<Record<string, boolean>>({});
  const visibleItems = items.slice(0, 5);

  if (!loading && visibleItems.length === 0) return null;

  function toggleExpanded() {
    setExpanded((previous) => {
      const next = !previous;
      try {
        window.sessionStorage.setItem(POPULAR_EXPANDED_KEY, String(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  return (
    <section className="folio-discover-popular" aria-label="今日热门">
      <header className="folio-discover-popular-title">
        <span className="folio-discover-popular-mark" aria-hidden="true"><Flame size={16} /></span>
        <span><strong>今日热门</strong></span>
        <em>{loading && !visibleItems.length ? "读取中" : `${visibleItems.length} 部`}</em>
        <button type="button" aria-expanded={expanded} onClick={toggleExpanded}>
          {expanded ? "收起热门" : "展开热门"}<ChevronDown size={15} />
        </button>
      </header>

      {!expanded ? null : loading && !visibleItems.length ? (
        <div className="folio-discover-popular-track is-skeleton" data-count="5" role="status" aria-label="正在读取热门作品">
          {Array.from({ length: 5 }, (_, idx) => (
            <div key={idx} className={`folio-discover-popular-card is-skeleton-card${idx === 0 ? " is-lead" : ""}`}>
              <div className="folio-discover-popular-media is-skeleton-box" />
              <div className="folio-discover-popular-copy">
                <span className="folio-discover-popular-skel-line" />
                <span className="folio-discover-popular-skel-line is-short" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <ol className="folio-discover-popular-track" data-count={visibleItems.length}>
          {visibleItems.map((item, index) => {
            const key = `${item.remote}-${item.gallery_id}`;
            const isEh = item.remote === "ehentai";
            const isLead = index === 0;
            const title = item.title_japanese || item.pretty_title || item.title || `Gallery ${item.gallery_id}`;
            const knownLandscape = Boolean(item.thumbnail.width && item.thumbnail.height && item.thumbnail.width > item.thumbnail.height);
            const isLandscape = landscapeKeys[key] ?? knownLandscape;
            const busy = isImporting?.(item) ?? false;
            const queued = isQueued?.(item) ?? false;
            const rankText = String(index + 1).padStart(2, "0");

            return (
              <li
                key={key}
                className={`folio-discover-popular-card${isLead ? " is-lead" : ""}`}
                style={{ "--popular-index": index } as React.CSSProperties}
              >
                <article className="folio-discover-popular-entry">
                  <a
                    href={hrefFor(item)}
                    className="folio-discover-popular-open"
                    onClick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      onOpen(item);
                    }}
                    aria-label={`第 ${index + 1} 名：${title}`}
                  >
                    <span className={`folio-discover-popular-media${isLandscape ? " is-landscape" : ""}`}>
                      {item.thumbnail.url ? (
                        <AmbientCover
                          className={`folio-discover-popular-artwork${isLead ? "" : isLandscape ? " is-landscape" : " is-fill-portrait"}`}
                          src={item.thumbnail.url}
                          alt=""
                          privateBlur={blurCovers}
                          loading={index < 2 ? "eager" : "lazy"}
                          onLoad={(event) => {
                            const img = event.currentTarget;
                            if (!img.naturalWidth || !img.naturalHeight) return;
                            const nextLandscape = img.naturalWidth > img.naturalHeight * 1.06;
                            setLandscapeKeys((prev) => (prev[key] === nextLandscape ? prev : { ...prev, [key]: nextLandscape }));
                          }}
                        />
                      ) : (
                        <span className="folio-cover-fallback">暂无封面</span>
                      )}
                    </span>

                    <span className="folio-discover-popular-copy">
                      <span className="folio-discover-popular-rank-row">
                        <b className={isLead ? "is-lead-rank" : undefined}>{rankText}</b>
                        {item.category_display ? <small>{item.category_display}</small> : null}
                      </span>
                      <strong title={title}>{title}</strong>
                      <span className="folio-discover-popular-meta">
                        <em>{item.page_count} 页</em>
                        {isEh ? (
                          <em><Star size={12} />{(item.rating ?? 0).toFixed(2)}</em>
                        ) : (
                          <em><Heart size={12} />{item.favorites.toLocaleString()}</em>
                        )}
                      </span>
                    </span>
                  </a>

                  <div className="folio-discover-popular-action-slot">
                    {item.imported && item.work_id ? (
                      <a
                        className="folio-discover-popular-import is-imported"
                        href={pageHref({ name: "reader", workId: item.work_id })}
                        aria-label={`本地阅读：${title}`}
                        title="已入库，点击本地阅读"
                      >
                        <Library size={14} /><span>本地</span>
                      </a>
                    ) : item.imported ? (
                      <span className="folio-discover-popular-import is-imported" aria-label="已入库" title="已入库">
                        <Check size={14} /><span>已入库</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`folio-discover-popular-import${queued ? " is-queued" : ""}`}
                        disabled={busy || queued}
                        aria-busy={busy}
                        onClick={() => onImport(item)}
                        aria-label={queued ? `已加入队列：${title}` : `加入下载队列：${title}`}
                        title={queued ? "已加入队列" : "加入下载队列"}
                      >
                        {busy ? <LoaderCircle size={14} className="spin" /> : queued ? <Check size={14} /> : <Download size={14} />}
                        <span>{busy ? "加入中" : queued ? "已入队" : "入库"}</span>
                      </button>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
