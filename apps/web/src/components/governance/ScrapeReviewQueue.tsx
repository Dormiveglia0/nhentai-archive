import { ArrowLeft, ArrowUpRight, FolderOpen, PenLine, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GovernanceAggregate, type MediaLibrary, type ScrapeQueue, type ScrapeQueueItem } from "../../lib/api";
import { FolioSelect, FolioToggleRow } from "../folio/ui/FolioPrimitives";
import { useCompactWorkspace } from "../folio/useCompactWorkspace";
import { SlidingIndicator } from "../../lib/motion";
import { IconPager } from "../folio/ui/IconPager";
import { MetadataScrapePanel } from "../library/MetadataScrapePanel";
import { GovernanceWorkHeader } from "./GovernanceWorkHeader";
import { MetadataCard } from "./MetadataEditor";
import { buildInitialEdits, normalize, type FieldEdit } from "./governanceHelpers";
import "../settings/StorageSection.css";
import "./ScrapeReviewQueue.css";

const STATES = { review: "待确认", error: "失败", pending: "等待", running: "处理中", completed: "已完成", ignored: "已跳过", all: "全部" };
function readFilters() {
  const p = new URLSearchParams(window.location.hash.split("?")[1]);
  const page = Number(p.get("page"));
  return { status: Object.prototype.hasOwnProperty.call(STATES, p.get("status") ?? "") ? p.get("status")! : "review",
    libraryId: p.get("library_id") || "all", q: p.get("q") || "", page: Number.isSafeInteger(page) && page > 0 ? page : 1 };
}

function reviewHash(filters: ReturnType<typeof readFilters>) {
  const params = new URLSearchParams({ view: "scrape", status: filters.status, page: String(filters.page) });
  if (filters.libraryId !== "all") params.set("library_id", filters.libraryId);
  if (filters.q) params.set("q", filters.q);
  return `#governance?${params}`;
}

export function ScrapeReviewQueue({ blurCovers }: { blurCovers: boolean }) {
  const compact = useCompactWorkspace();
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const detail = useRef<HTMLElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [filters, setFilters] = useState(readFilters);
  const displayedFilters = useRef<typeof filters | null>(null);
  const [draft, setDraft] = useState(filters.q);
  const [data, setData] = useState<ScrapeQueue | null>(null);
  const [libraries, setLibraries] = useState<MediaLibrary[]>([]);
  const [selected, setSelected] = useState<ScrapeQueueItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setData(null);
    setSelected(null);
    setDetailOpen(false);
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    const sync = () => {
      if (!/^#(?:scrape|governance)(?:\?|$)/.test(window.location.hash)) return;
      const next = readFilters();
      setFilters(next);
      setDraft(next.q);
      setDetailOpen(false);
      setLoading(true);
      if (rows.current) rows.current.scrollTop = 0;
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    let alive = true;
    api.mediaLibraries().then(payload => { if (alive) setLibraries(payload.result); }).catch(reason => { if (alive) setError(reason.message); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true, timer = 0;
    setLoading(true);
    async function load() {
      if (!document.hidden && !busyRef.current) {
        try {
          const result = await api.scrapeQueue(filters.status, filters.libraryId, filters.q, filters.page);
          if (!alive) return;
          const last = Math.max(1, Math.ceil(result.total / result.per_page));
          if (filters.page > last) {
            window.location.replace(reviewHash({ ...filters, page: last }));
            return;
          }
          if (displayedFilters.current !== filters) {
            displayedFilters.current = filters;
            setSelected(compactRef.current ? null : result.result[0] ?? null);
          }
          setData(result);
          setError("");
          setLoading(false);
        } catch (reason) {
          if (alive) {
            if (displayedFilters.current !== filters) { setData(null); setSelected(null); }
            setError(reason instanceof Error ? reason.message : String(reason));
            setLoading(false);
          }
        }
      }
      if (alive) timer = window.setTimeout(load, 3000);
    }
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [filters, revision]);

  useEffect(() => {
    if (!compact && !selected && data?.result.length && !loading) setSelected(data.result[0]);
  }, [compact, data, selected, loading]);

  useEffect(() => {
    const pane = detail.current;
    if (!pane || !selected) return;
    if (compact) {
      pane.scrollTop = 0;
      return;
    }
    const scroll = pane.closest(".folio-scroll");
    if (scroll && pane.getBoundingClientRect().top < scroll.getBoundingClientRect().top) {
      pane.scrollIntoView({ block: "start" });
    }
  }, [selected, compact]);

  function change(next: Partial<typeof filters>) {
    if (!busy) window.location.hash = reviewHash({ ...filters, page: 1, ...next });
  }
  const counts = data?.counts ?? {};
  const states = Object.entries(STATES).map(([value, label]) => ({
    value, label, count: value === "all" ? Object.values(counts).reduce((sum, n) => sum + n, 0) : counts[value] ?? 0,
  }));
  const total = data?.total ?? 0;
  const pageSize = data?.per_page ?? 20;
  const page = data?.page ?? filters.page;
  const offset = (page - 1) * pageSize;
  const showDetail = compact && detailOpen && selected !== null;
  return <section className="folio-scrape-review-page" aria-label="刮削审批" data-detail={showDetail}>
    <div className="folio-review-filters folio-scrape-review-filters">
      <form onSubmit={event => { event.preventDefault(); change({ q: draft.trim() }); }}>
        <input type="search" aria-label="搜索待刮削作品" placeholder={compact ? "搜索作品" : "搜索作品或文件名"} value={draft} onChange={event => setDraft(event.target.value)} maxLength={240} />
        <button className="folio-line-button" type="submit" aria-label="搜索" disabled={busy}><Search size={16} />{!compact && "搜索"}</button>
      </form>
      <div className="folio-review-scopes">
        <FolioSelect label="媒体库" value={filters.libraryId} disabled={busy} onChange={libraryId => change({ libraryId })}
          options={[{ value: 'all', label: '全部媒体库' }, ...libraries.map(library => ({ value: String(library.id), label: library.name }))]} />
        {compact && <FolioSelect label="状态" value={filters.status} disabled={busy} onChange={status => change({ status })}
          options={states.map(({ value, label, count }) => ({ value, label: `${label} · ${count}` }))} />}
      </div>
      <a className="folio-line-button" href="#files?view=libraries" aria-label="管理媒体库" title="管理媒体库">{compact ? <FolderOpen size={17} /> : <>管理媒体库<ArrowUpRight size={16} /></>}</a>
      <button type="button" className="folio-line-button" aria-label="刷新刮削列表" disabled={busy || loading} onClick={reload}><RefreshCw size={15} /></button>
    </div>
    {!compact && <div className="folio-review-counts folio-scrape-review-counts" role="group" aria-label="刮削统计">
      {states.map(({ value, label, count }) => <button key={value} type="button" aria-pressed={filters.status === value}
        disabled={busy} onClick={() => change({ status: value })}>
        {filters.status === value && <SlidingIndicator layoutId="scrape-review-filter" />}
        <span>{label}</span><strong>{count}</strong>
      </button>)}
    </div>}
    {data?.remote.cooldown_active ? <p className="folio-media-hint" role="status">远端请求冷却中，约 {data.remote.cooldown_remaining_seconds} 秒后继续。等待中的自动刮削会让出请求额度。</p> : null}
    {error ? <p className="folio-media-error" role="alert">{error}</p> : null}
    <div className="folio-review-layout folio-scrape-review-layout" ref={node => { if (node) node.inert = loading; }}>
      <section className="folio-review-list folio-scrape-review-list" aria-label="刮削作品清单" aria-busy={loading}>
        <header><h2>{STATES[filters.status as keyof typeof STATES]}</h2>
          <span>{loading && !data ? "读取中…" : total ? `${offset + 1}–${offset + (data?.result.length ?? 0)} / ${total} 部` : "0 部"}</span>
        </header>
        <div className="folio-review-rows folio-scrape-review-rows" ref={rows}>
          {data?.result.map((row, index) => <button key={row.id} type="button" aria-pressed={selected?.id === row.id}
            disabled={busy || loading} onClick={() => { setSelected(row); setDetailOpen(true); }}>
            <span className="review-index">{offset + index + 1}</span>
            <span className="review-copy">
              <strong title={row.relative_path}>{row.pretty_title || row.title_japanese || row.title}</strong>
              <small>{row.library_name} · {row.page_count} 页 · {STATES[row.scrape_status as keyof typeof STATES] ?? row.scrape_status}</small>
              {row.result.reason && <small title={row.result.reason}>{row.result.reason}</small>}
              {row.scrape_retry_at * 1000 > Date.now() && <small>下次重试 {new Date(row.scrape_retry_at * 1000).toLocaleString()}</small>}
            </span>
          </button>)}
          {!loading && !data?.result.length && <p className="folio-media-hint">没有符合条件的作品</p>}
        </div>
        <IconPager className="folio-governance-pager" page={page} totalPages={Math.ceil(total / pageSize)}
          loading={loading || busy} onPage={page => change({ page })} />
      </section>
      <section ref={detail} className="folio-scrape-review-detail" aria-label="刮削审批详情">
        {showDetail && <button type="button" className="folio-line-button review-back" onClick={() => {
          setDetailOpen(false);
          requestAnimationFrame(() => rows.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true }));
        }}><ArrowLeft size={16} />返回清单</button>}
        {selected ? <ReviewEditor key={selected.id} item={selected} blurCovers={blurCovers} onBusy={setBusy} onSaved={() => setRevision(value => value + 1)} onDecided={reload} />
          : <p className="folio-media-hint">{loading ? "正在读取审批清单…" : "暂无可审批的作品"}</p>}
      </section>
    </div>
  </section>;
}

function ReviewEditor({ item, blurCovers, onBusy, onSaved, onDecided }: { item: ScrapeQueueItem; blurCovers: boolean; onBusy: (busy: boolean) => void; onSaved: () => void; onDecided: () => void }) {
  const [mode, setMode] = useState('remote');
  const [bind, setBind] = useState(item.auto_bind);
  const [busy, setBusy] = useState(false);
  const [scrapeBusy, setScrapeBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [aggregate, setAggregate] = useState<GovernanceAggregate | null>(null);
  const [edits, setEdits] = useState<Record<string, FieldEdit>>({});
  const [version, setVersion] = useState(item.version);
  const [status, setStatus] = useState(item.scrape_status);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const locked = busy || scrapeBusy || loading;
  const changed = aggregate?.metadata.fields.filter(field => edits[field.field] &&
    (normalize(edits[field.field].value) !== normalize(field.working_value) || edits[field.field].source !== field.working_source)) ?? [];
  useEffect(() => { onBusy(locked); return () => onBusy(false); }, [locked, onBusy]);
  useEffect(() => {
    let alive = true;
    api.workGovernance(item.work_id).then(result => {
      if (alive) { setAggregate(result); setEdits(buildInitialEdits(result.metadata.fields)); }
    }).catch(reason => { if (alive) setError(reason.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [item.work_id]);
  async function saved() {
    setBusy(true); setError(''); setNotice('已保存，审批完成。');
    try {
      // 先读版本，避免给较旧的字段套上并发修改后的新版本。
      const context = await api.scrapeContext(item.id);
      const result = await api.workGovernance(item.work_id);
      setAggregate(result); setEdits(buildInitialEdits(result.metadata.fields)); setVersion(context.version); setStatus('completed'); onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!aggregate || locked) return;
    if (!edits.title?.value.trim()) { setError('请填写作品标题'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api.applyWorkGovernance(item.work_id, { review_item_id: item.id, review_version: version,
        metadata: changed.map(field => ({ field: field.field, ...edits[field.field] })) });
      await saved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  async function decide(action: 'retry' | 'dismiss') {
    if (locked) return;
    setBusy(true); setError('');
    try { await api.scrapeDecision(item.id, action, version); onDecided(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  return <>
    {loading ? <p className="folio-governance-loading" role="status">正在读取作品信息…</p> : null}
    {aggregate ? <><GovernanceWorkHeader aggregate={aggregate} blurCovers={blurCovers} />
      <p className="folio-scrape-review-location">{item.library_name} · {aggregate.work.page_count} 页<span>{item.relative_path}</span></p>
      {aggregate.remote ? <section className="folio-scrape-review-remote" aria-label="已绑定的远端信息">
        <header><strong>远端绑定 #{aggregate.remote.gallery_id}</strong><a href={`#gallery/${aggregate.remote.gallery_id}`} className="folio-settings-mini-action" aria-label="远端详情">详情<ArrowUpRight size={14} /></a></header>
        {aggregate.remote.fields.some(field => field.value) ? <dl>{aggregate.remote.fields.filter(field => field.value).map(field => <div key={field.field} className={['title', 'title_japanese', 'tags', 'summary'].includes(field.field) ? 'is-wide' : undefined}><dt>{field.label}</dt><dd title={field.value ?? undefined}>{field.value}</dd></div>)}</dl>
          : <p className="folio-media-hint">暂无保存的远端资料，可打开远端详情查看。</p>}
      </section> : null}
    </> : null}
    <div className="folio-governance-metadata-modes folio-scrape-review-modes" role="group" aria-label="审批方式"><button type="button" aria-pressed={mode === 'remote'} disabled={locked} onClick={() => setMode('remote')}><Search size={15} />远端匹配</button><button type="button" aria-pressed={mode === 'manual'} disabled={locked} onClick={() => setMode('manual')}><PenLine size={15} />手动编辑</button></div>
    {error ? <p className="folio-media-error" role="alert">{error}</p> : null}
    {notice ? <p className="folio-scrape-review-notice" role="status">{notice}</p> : null}
    <div hidden={mode !== 'remote'}>
      {changed.length ? <p className="folio-governance-scrape-lock">请先保存或还原字段修改，再应用远端元数据。</p> : aggregate ? <>
        <fieldset disabled={locked} className="folio-scrape-review-bind"><FolioToggleRow label="绑定远端作品" copy="关闭时只应用元数据。" checked={bind} onChange={setBind} /></fieldset>
        <MetadataScrapePanel key={version} embedded itemId={item.id} workId={item.work_id} title={aggregate.work.title} blurCovers={blurCovers} bind={bind} onBusyChange={setScrapeBusy} onClose={() => {}} onApplied={() => void saved()} initialPreview={status === 'completed' ? undefined : { work: { id: item.work_id, title: item.title, source: item.source, remote_gallery_id: item.remote_gallery_id ?? undefined, page_count: item.page_count }, version, query: item.title, config: item.config, match: item.result.candidates?.[0] ?? null, candidates: item.result.candidates ?? [], reason: item.result.reason }} />
      </> : null}
    </div>
    {mode === 'manual' && aggregate ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={locked} className="folio-governance-field-grid folio-scrape-review-fields">{aggregate.metadata.fields.map(field => <div key={field.field} className="folio-governance-field-cell"><MetadataCard field={field} edit={edits[field.field]} onChange={edit => setEdits(current => ({ ...current, [field.field]: edit }))} /></div>)}</fieldset>
      <button type="submit" className="folio-line-button is-primary" aria-label="保存并完成" disabled={locked}>{busy ? '保存中…' : '保存'}</button>
    </form> : null}
    <footer><button type="button" className="folio-line-button" disabled={locked || status === 'running'} onClick={() => void decide('dismiss')}>跳过</button><button type="button" className="folio-line-button" disabled={locked || !item.enabled || !item.auto_scrape || status === 'running'} onClick={() => void decide('retry')}>重试</button><a className="folio-settings-mini-action" href={`#governance/${item.work_id}`} aria-label="编辑作品">编辑<ArrowUpRight size={14} /></a></footer>
  </>;
}
