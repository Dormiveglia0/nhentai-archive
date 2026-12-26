import { AlertTriangle, ChevronLeft, ChevronRight, ChevronsLeft, Info, Search } from "lucide-react";
import type { Ref } from "react";

import type { GallerySummary, RemoteSource } from "../../lib/api";
import { Stagger, StaggerItem } from "../../lib/motion";
import type { balanceGridRows } from "../../lib/useGridColumns";
import { FolioEmptyState, FolioPanelHeading } from "../folio/ui/FolioPrimitives";
import { DiscoverCard } from "./DiscoverCard";
import type { TagFilter } from "./discoverTypes";
import { IconPager } from "../folio/ui/IconPager";

type Props = {
  remoteSource: RemoteSource;
  gridRef: Ref<HTMLDivElement>;
  gridRows: ReturnType<typeof balanceGridRows>;
  items: GallerySummary[];
  total: number | null;
  totalApprox?: boolean;
  page: number;
  totalPages: number;
  ehNextCursor?: string | null;
  ehPrevCursor?: string | null;
  loading: boolean;
  error: string | null;
  notice: string | null;
  blurCovers: boolean;
  onOpen: (item: GallerySummary) => void;
  hrefFor: (item: GallerySummary) => string;
  onImport: (item: GallerySummary) => void;
  isImporting?: (item: GallerySummary) => boolean;
  isQueued?: (item: GallerySummary) => boolean;
  onPickTag: (tag: TagFilter) => void;
  onPage: (page: number) => void;
  onEhCursor: (action: "first" | "prev" | "next") => void;
};

export function DiscoverFeed(props: Props) {
  const isEh = props.remoteSource === "ehentai";
  const showEhPager = isEh && (props.page > 1 || Boolean(props.ehPrevCursor) || Boolean(props.ehNextCursor));

  return (
    <section className="folio-discover-feed" aria-busy={props.loading}>
      <header className="folio-discover-feed-head">
        <FolioPanelHeading title="作品" />
        <span>{props.loading ? "读取中…" : discoverCount(props.items.length, props.total, props.totalApprox)}</span>
      </header>

      {props.error ? (
        <div className="folio-discover-message is-error" role="alert"><AlertTriangle size={16} /><span>{props.error}</span></div>
      ) : null}
      {props.notice && props.notice !== props.error ? (
        <div className="folio-discover-message" role="status"><Info size={16} /><span>{props.notice}</span></div>
      ) : null}

      {props.loading && !props.items.length ? (
        <div className="folio-discover-loading" role="status">正在读取远端结果…</div>
      ) : null}

      {!props.loading && !props.error && props.items.length === 0 ? (
        <FolioEmptyState
          icon={Search}
          title="暂无结果"
          copy="试试其他关键词，或调整标签和筛选条件。"
        />
      ) : null}

      {props.items.length || props.loading ? (
        <div className={props.loading ? "folio-discover-results is-loading" : "folio-discover-results"}>
          <div ref={props.gridRef} className="folio-discover-grid-measure" aria-hidden="true" />
          <Stagger
            key={`${props.remoteSource}:${props.page}:${props.items.length}:${props.items[0]?.gallery_id ?? "none"}`}
            className="folio-discover-grid"
            style={props.gridRows.style}
          >
            {props.items.map((item, index) => (
              <StaggerItem key={`${item.remote}-${item.gallery_id}`} className={`folio-discover-card-cell${index >= props.gridRows.tailStart ? " is-balanced-tail" : ""}`}>
                <DiscoverCard
                  item={item}
                  blurCovers={props.blurCovers}
                  onOpen={() => props.onOpen(item)}
                  href={props.hrefFor(item)}
                  onImport={() => props.onImport(item)}
                  importing={props.isImporting?.(item)}
                  queued={props.isQueued?.(item)}
                  onPickTag={props.onPickTag}
                />
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      ) : null}

      {isEh ? (
        showEhPager ? (
          <nav className="folio-icon-pager folio-discover-pager folio-eh-cursor-pager" aria-label="E-Hentai 翻页">
            <button
              type="button"
              onClick={() => props.onEhCursor("first")}
              disabled={props.loading || (props.page <= 1 && !props.ehPrevCursor)}
              aria-label="回到首页"
              title="回到首页"
            >
              <ChevronsLeft size={17} />
            </button>
            <button
              type="button"
              onClick={() => props.onEhCursor("prev")}
              disabled={props.loading || !props.ehPrevCursor}
              aria-label="上一页"
              title="上一页"
            >
              <ChevronLeft size={17} />
            </button>
            <span className="folio-eh-page-indicator">第 {props.page} 页</span>
            <button
              type="button"
              onClick={() => props.onEhCursor("next")}
              disabled={props.loading || !props.ehNextCursor}
              aria-label="下一页"
              title="下一页"
            >
              <ChevronRight size={17} />
            </button>
          </nav>
        ) : null
      ) : (
        <IconPager
          className="folio-discover-pager"
          page={props.page}
          totalPages={props.totalPages}
          loading={props.loading}
          onPage={props.onPage}
        />
      )}
    </section>
  );
}

function discoverCount(pageCount: number, total: number | null, approx?: boolean) {
  if (total === null) return `本页 ${pageCount} 项 · 远端未返回总量`;
  return `本页 ${pageCount} 项 · 远端${approx ? "约 " : " "}${total.toLocaleString()}${approx ? "+" : ""}`;
}
