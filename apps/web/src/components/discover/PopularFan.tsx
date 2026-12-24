import { BookOpen, Check, ChevronDown, Download, Flame, Heart, LoaderCircle, Star } from "lucide-react";
import { Fragment, useState, type CSSProperties } from "react";

import type { GallerySummary } from "../../lib/api";
import { pageHref } from "../../lib/navigation";
import { AmbientCover } from "../folio/ui/AmbientCover";

const POPULAR_MIN_RATIO = 0.7;
const POPULAR_MAX_RATIO = 1.15;

function clampPopularRatio(ratio: number) {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0.75;
  return Math.max(POPULAR_MIN_RATIO, Math.min(POPULAR_MAX_RATIO, ratio));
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
  const [expanded, setExpanded] = useState(true);
  const visibleItems = items.slice(0, 5);

  if (!loading && visibleItems.length === 0) return null;

  return (
    <section className="folio-discover-popular" aria-label="今日热门">
      <header className="folio-discover-popular-title">
        <span className="folio-discover-popular-mark" aria-hidden="true"><Flame size={16} /></span>
        <span><strong>今日热门</strong></span>
        <em>{loading ? "读取中" : `${visibleItems.length} 部`}</em>
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? "收起热门" : "展开热门"}<ChevronDown size={15} />
        </button>
      </header>

      {!expanded ? null : loading && !visibleItems.length ? (
        <div className="folio-discover-popular-loading" role="status">正在读取热门作品…</div>
      ) : (
        <div className="folio-discover-popular-track" role="list">
          {visibleItems.map((item, index) => {
            const isEh = item.remote === "ehentai";
            const busy = isImporting?.(item) ?? false;
            const queued = isQueued?.(item) ?? false;
            const title = item.title_japanese || item.pretty_title || item.title || `Gallery ${item.gallery_id}`;
            const coverRatio = clampPopularRatio(
              item.thumbnail.width && item.thumbnail.height
                ? item.thumbnail.width / item.thumbnail.height
                : 3 / 4,
            );
            return (
              <Fragment key={`${item.remote}-${item.gallery_id}`}>
                {index === 2 ? <span className="folio-discover-popular-break" aria-hidden="true" /> : null}
                <article
                  className="folio-discover-popular-card"
                  role="listitem"
                  style={{
                    "--popular-ratio": coverRatio,
                  } as CSSProperties}
                >
                  <a
                    href={hrefFor(item)}
                    className="folio-discover-popular-open"
                    onClick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      onOpen(item);
                    }}
                    aria-label={`打开作品详情：${title}`}
                  >
                    <span className="folio-discover-popular-media">
                      {item.thumbnail.url ? (
                        <AmbientCover
                          className="folio-discover-popular-artwork"
                          src={item.thumbnail.url}
                          alt=""
                          privateBlur={blurCovers}
                          loading="lazy"
                          onLoad={event => {
                            const image = event.currentTarget;
                            if (!image.naturalWidth || !image.naturalHeight) return;
                            image.closest<HTMLElement>(".folio-discover-popular-card")?.style.setProperty(
                              "--popular-ratio",
                              String(clampPopularRatio(image.naturalWidth / image.naturalHeight)),
                            );
                          }}
                        />
                      ) : (
                        <span className="folio-cover-fallback">暂无封面</span>
                      )}
                      <b>{String(index + 1).padStart(2, "0")}</b>
                    </span>
                    <span className="folio-discover-popular-copy">
                      <strong>{title}</strong>
                      <span>
                        <em>{item.page_count} 页</em>
                        {isEh ? (
                          <em><Star size={12} />{(item.rating ?? 0).toFixed(2)}</em>
                        ) : (
                          <em><Heart size={12} />{item.favorites.toLocaleString()}</em>
                        )}
                      </span>
                    </span>
                  </a>

                  {isEh ? (
                    <a
                      className="folio-discover-popular-import"
                      href={pageHref({ name: "readerRemote", galleryId: item.gallery_id, remote: "ehentai", token: item.remote_token })}
                      aria-label={`直接阅读：${title}`}
                    >
                      <BookOpen size={13} /><span>在线阅读</span>
                    </a>
                  ) : item.imported || queued ? (
                    <span className="folio-discover-popular-import is-imported" aria-label={item.imported ? "已入库" : "已入队"}>
                      <Check size={13} /><span>{item.imported ? "已入库" : "已入队"}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="folio-discover-popular-import"
                      disabled={busy}
                      aria-busy={busy}
                      onClick={() => onImport(item)}
                      aria-label={`快捷导入：${title}`}
                    >
                      {busy ? <LoaderCircle size={13} className="spin" /> : <Download size={13} />}
                      <span>快捷导入</span>
                    </button>
                  )}
                </article>
              </Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
}
