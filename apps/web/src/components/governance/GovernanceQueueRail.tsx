import { CheckCircle2, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { GovernanceQueue, GovernanceQueueFilter } from "../../lib/api";
import { workTitle } from "../../lib/format";
import { SlidingIndicator } from "../../lib/motion";
import { IconPager } from "../folio/ui/IconPager";
import { FolioSelect } from "../folio/ui/FolioPrimitives";

const categories: Record<GovernanceQueueFilter, string> = {
  review: "待核对", metadata: "元数据", dictionary: "词典", files: "文件", approved: "已核对", all: "全部",
};
type Filters = { q: string; status: GovernanceQueueFilter; page: number };
type Props = {
  queue: GovernanceQueue | null;
  filters: Filters;
  onChange: (next: Partial<Filters>) => void;
  loading: boolean;
  bulkMode: boolean;
};

export function GovernanceFilters({ queue, filters, onChange, loading, compact, bulkMode, onBulk }: Props & {
  compact: boolean;
  onBulk: () => void;
}) {
  const [draft, setDraft] = useState(filters.q);
  useEffect(() => setDraft(filters.q), [filters.q]);
  const options = (Object.keys(categories) as GovernanceQueueFilter[]).map(value => ({
    value, label: categories[value], count: queue?.counts[value] ?? "–",
  }));

  return <>
    <div className="folio-review-filters governance-filters">
      <form role="search" onSubmit={event => { event.preventDefault(); onChange({ q: draft.trim() }); }}>
        <input type="search" aria-label="搜索整理作品" placeholder="作品、作者或文件名" value={draft} onChange={event => setDraft(event.target.value)} maxLength={240} />
        <button className="folio-line-button" type="submit" aria-label="搜索" disabled={loading}><Search size={16} />{!compact && "搜索"}</button>
      </form>
      {compact && <FolioSelect label="问题类型" value={filters.status} disabled={loading}
        options={options.map(({ value, label, count }) => ({ value, label: label + " · " + count }))}
        onChange={status => onChange({ status: status as GovernanceQueueFilter })} />}
      <button type="button" className="folio-line-button" aria-pressed={bulkMode} disabled={loading} onClick={onBulk}>
        {bulkMode ? "退出批量" : compact ? "批量编辑" : "进入批量"}
      </button>
    </div>
    {!compact && <div className="folio-review-counts folio-governance-queue-filters" role="group" aria-label="按问题类型筛选整理队列">
      {options.map(({ value, label, count }) => (
        <button key={value} type="button" aria-pressed={filters.status === value} disabled={loading} onClick={() => onChange({ status: value })}>
          {filters.status === value && <SlidingIndicator layoutId="governance-queue-filter" />}
          <span>{label}</span><strong>{count}</strong>
        </button>
      ))}
    </div>}
  </>;
}

export function GovernanceQueueRail({ queue, loadedQuery, filters, onChange, loading, selectedId, onSelect, bulkMode, selectedIds, overview, blurCovers }: Props & {
  queue: GovernanceQueue;
  loadedQuery: string;
  selectedId: number | null;
  onSelect: (id: number) => void;
  selectedIds: Set<number>;
  overview: boolean;
  blurCovers: boolean;
}) {
  const offset = (queue.page - 1) * queue.per_page;
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rows.current) rows.current.scrollTop = 0;
  }, [loadedQuery]);
  useEffect(() => {
    if (bulkMode || !rows.current) return;
    const active = rows.current.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!active) return;
    const box = rows.current.getBoundingClientRect();
    const row = active.getBoundingClientRect();
    const pager = rows.current.nextElementSibling;
    const bottom = pager ? Math.min(box.bottom, pager.getBoundingClientRect().top) : box.bottom;
    if (row.top < box.top) rows.current.scrollTop += row.top - box.top;
    else if (bottom > box.top && row.bottom > bottom) rows.current.scrollTop += row.bottom - bottom;
  }, [selectedId, bulkMode, overview, loadedQuery]);

  return <aside className="folio-review-list folio-governance-queue" aria-label="整理作品清单" aria-busy={loading}>
    <header><h2>{categories[filters.status]}</h2>
      <span>{queue.total ? `${offset + 1}–${offset + queue.result.length} / ${queue.total} 部` : "0 部"}</span>
    </header>
    <div ref={rows} className="folio-review-rows folio-governance-queue-list">
      {queue.result.map(({ work, review, reasons }, index) => {
        const title = workTitle(work);
        const status = review.state === "approved" ? "已人工核对" : review.state === "stale" ? "内容变化" : "待人工核对";
        const issues = reasons.map(reason => reason.label).join(" · ");
        const checked = selectedIds.has(work.id);
        return <button key={`${loadedQuery}:${work.id}`} type="button" className="folio-governance-queue-card-body"
          aria-pressed={bulkMode ? checked : selectedId === work.id} disabled={loading} onClick={() => onSelect(work.id)}>
          {bulkMode ? <span className="governance-check" aria-hidden="true">{checked && <CheckCircle2 size={18} />}</span>
            : overview && work.cover_path ? <img alt="" loading="lazy" className={blurCovers ? "folio-media-blurred" : ""} src={`/api/works/${work.id}/cover?w=160`} />
            : <span className="review-index">{offset + index + 1}</span>}
          <span className="review-copy">
            <strong title={title}>{title}</strong>
            <small>{work.remote_gallery_id ? `ID ${work.remote_gallery_id}` : work.source} · {status}</small>
            <small className={reasons.some(reason => reason.severity === "danger") ? "is-danger" : ""} title={issues}>{issues || "系统检查无提示"}</small>
          </span>
        </button>;
      })}
      {!queue.result.length && <div className="folio-governance-queue-clear">
        <CheckCircle2 size={20} />
        <strong>{loading ? "正在读取作品…" : filters.q ? "没有匹配的作品" : "这个分类已经处理完"}</strong>
        <button type="button" disabled={loading} onClick={() => onChange({ status: "all", q: "" })}>查看全部作品</button>
      </div>}
    </div>
    <IconPager className="folio-governance-pager" page={queue.page} totalPages={Math.ceil(queue.total / queue.per_page)} loading={loading} onPage={page => onChange({ page })} />
  </aside>;
}
