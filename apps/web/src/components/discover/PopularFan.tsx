import { BookOpen, Check, ChevronDown, Download, Heart, LoaderCircle, Star } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";

import type { GallerySummary } from "../../lib/api";
import { pageHref } from "../../lib/navigation";
import { AmbientCover } from "../folio/ui/AmbientCover";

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

const POPULAR_EXPANDED_KEY = "nh-discover-popular-expanded";
const SKELETON_LEAVES = [0, 1, 2, 3, 4] as const;

function readExpandedState(): boolean {
  try {
    return window.sessionStorage.getItem(POPULAR_EXPANDED_KEY) !== "0";
  } catch {
    return true;
  }
}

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
  const [expanded, setExpanded] = useState<boolean>(readExpandedState);
  const foldWrapRef = useRef<HTMLDivElement>(null);
  const visibleItems = items.slice(0, 5);
  const shouldRender = loading || visibleItems.length > 0;

  useEffect(() => {
    try {
      window.sessionStorage.setItem(POPULAR_EXPANDED_KEY, expanded ? "1" : "0");
    } catch {
      // ignore storage errors in restricted environments
    }
  }, [expanded]);

  useLayoutEffect(() => {
    const node = foldWrapRef.current;
    if (node) {
      node.inert = !expanded;
    }
  }, [expanded, shouldRender]);

  if (!shouldRender) return null;

  const isSkeleton = loading && visibleItems.length === 0;
  const count = isSkeleton ? 5 : visibleItems.length;

  function toggleExpanded() {
    setExpanded((current) => !current);
  }

  function handleOpen(item: GallerySummary) {
    return (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onOpen(item);
    };
  }

  return (
    <section
      className="popular folio-discover-popular"
      aria-label="今日热门"
      data-expanded={expanded ? "true" : "false"}
    >
      <header className="popular-header folio-discover-popular-title">
        <div className="popular-heading">
          <span className="popular-kicker">TODAY · 五帖</span>
          <div className="popular-title-row">
            <strong>今日热门</strong>
            <em>{isSkeleton ? "展开中" : `${String(visibleItems.length).padStart(2, "0")} 帖`}</em>
          </div>
        </div>
        <button
          type="button"
          className="popular-toggle"
          aria-expanded={expanded}
          onClick={toggleExpanded}
        >
          <span>{expanded ? "合上" : "展开"}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </header>

      <div className="popular-body">
        <div
          ref={foldWrapRef}
          className="popular-fold-wrap"
          data-expanded={expanded ? "true" : "false"}
          aria-hidden={!expanded}
        >
          <div className="popular-fold-inner">
            {isSkeleton ? (
              <div
                className="popular-strip is-loading"
                role="status"
                aria-label="正在展开今日热门"
                style={{ "--count": 5 } as CSSProperties}
              >
                {SKELETON_LEAVES.map((index) => (
                  <article
                    key={index}
                    className="popular-leaf is-skeleton"
                    aria-hidden="true"
                    style={{ "--i": index } as CSSProperties}
                  >
                    <div className="popular-panel">
                      <span className="popular-window is-shimmer" />
                    </div>
                    <div className="popular-caption">
                      <span className="popular-skel-line" />
                      <span className="popular-skel-line is-short" />
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div
                className="popular-strip"
                role="list"
                style={{ "--count": count } as CSSProperties}
              >
                {visibleItems.map((item, index) => {
                  const isEh = item.remote === "ehentai";
                  const busy = isImporting?.(item) ?? false;
                  const queued = isQueued?.(item) ?? false;
                  const settled = !isEh && (item.imported || queued);
                  const title = item.title_japanese || item.pretty_title || item.title || `Gallery ${item.gallery_id}`;
                  const rank = String(index + 1).padStart(2, "0");
                  const detailHref = hrefFor(item);
                  const openItem = handleOpen(item);

                  return (
                    <article
                      key={`${item.remote}-${item.gallery_id}`}
                      className="popular-leaf"
                      role="listitem"
                      style={{ "--i": index } as CSSProperties}
                    >
                      <a
                        href={detailHref}
                        className="popular-panel"
                        onClick={openItem}
                        aria-label={`打开作品详情：${title}`}
                      >
                        <span className="popular-window">
                          {item.thumbnail.url ? (
                            <AmbientCover
                              className="popular-artwork"
                              src={item.thumbnail.url}
                              alt=""
                              privateBlur={blurCovers}
                              loading="lazy"
                            />
                          ) : (
                            <span className="folio-cover-fallback">暂无封面</span>
                          )}
                        </span>
                        <span
                          className={index === 0 ? "popular-seal is-first" : "popular-seal"}
                          aria-hidden="true"
                        >
                          {rank}
                        </span>
                      </a>

                      {isEh ? (
                        <a
                          className="popular-action"
                          href={pageHref({
                            name: "readerRemote",
                            galleryId: item.gallery_id,
                            remote: "ehentai",
                            token: item.remote_token,
                          })}
                          aria-label={`在线阅读：${title}`}
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          <span>在线阅读</span>
                        </a>
                      ) : settled ? (
                        <span
                          className="popular-action is-imported"
                          aria-label={item.imported ? "已入库" : "已入队"}
                        >
                          <Check size={13} aria-hidden="true" />
                          <span>{item.imported ? "已入库" : "已入队"}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className={busy ? "popular-action is-busy" : "popular-action"}
                          disabled={busy}
                          aria-busy={busy}
                          onClick={() => onImport(item)}
                          aria-label={`快捷导入：${title}`}
                        >
                          {busy ? (
                            <LoaderCircle size={13} className="spin" aria-hidden="true" />
                          ) : (
                            <Download size={13} aria-hidden="true" />
                          )}
                          <span>快捷导入</span>
                        </button>
                      )}

                      <div className="popular-caption">
                        <a
                          className="popular-caption-link"
                          href={detailHref}
                          onClick={openItem}
                          tabIndex={-1}
                          title={title}
                        >
                          <strong>{title}</strong>
                        </a>
                        <span className="popular-meta">
                          <span>{item.page_count} 页</span>
                          <i aria-hidden="true">·</i>
                          {isEh ? (
                            <span>
                              <Star size={11} aria-hidden="true" />
                              {(item.rating ?? 0).toFixed(2)}
                            </span>
                          ) : (
                            <span>
                              <Heart size={11} aria-hidden="true" />
                              {item.favorites.toLocaleString()}
                            </span>
                          )}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div
          className="popular-closed-edge"
          data-visible={!expanded ? "true" : "false"}
          style={{ "--count": count } as CSSProperties}
          aria-hidden="true"
        />
      </div>
    </section>
  );
}
