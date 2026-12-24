import { confirmAction } from "../folio/ui/confirmAction";
import { useCompactWorkspace } from "../folio/useCompactWorkspace";
import { lazy, Suspense, useEffect, useState } from "react";
import { MetadataScrapePanel } from "../library/MetadataScrapePanel";
import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, ListChecks, PenLine } from "lucide-react";

import { FadeIn, SlidingIndicator, usePrefersReducedMotion } from "../../lib/motion";
import { FolioEmptyState } from "../folio/ui/FolioPrimitives";
import { GovernanceActionBar } from "./GovernanceActionBar";
import { GovernanceBulkBar } from "./GovernanceBulkBar";
import { GovernanceFilters, GovernanceQueueRail } from "./GovernanceQueueRail";
import { GovernanceReviewPanel } from "./GovernanceReviewPanel";
import { GovernanceSourceRail } from "./GovernanceSourceRail";
import { GovernanceTagBoard } from "./GovernanceTagBoard";
import { GovernanceWorkHeader } from "./GovernanceWorkHeader";
import { MetadataEditor } from "./MetadataEditor";
import { type QueueSnapshot, useGovernanceState } from "./useGovernanceState";
import "./ReviewWorkspace.css";
import "./GovernancePage.css";
import "./GovernanceEditor.css";

type Props = {
  initialWorkId?: number;
  blurCovers: boolean;
  view?: "scrape";
};

const ScrapeReviewQueue = lazy(() => import("./ScrapeReviewQueue").then(module => ({ default: module.ScrapeReviewQueue })));

export function GovernancePage({ initialWorkId, blurCovers, view }: Props) {
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  return <section className="folio-page-body folio-governance-page">
    <nav className="folio-governance-tabs" aria-label="整理内容">
      {[{ id: "metadata", label: "作品整理", icon: PenLine, href: snapshot ? `#governance?${snapshot.query}` : "#governance" }, { id: "scrape", label: "刮削审批", icon: ListChecks, href: "#governance?view=scrape" }].map(tab =>
        <a key={tab.id} href={tab.href} aria-current={(view ?? "metadata") === tab.id ? "page" : undefined}>
          {(view ?? "metadata") === tab.id ? <SlidingIndicator className="folio-control-active" layoutId="governance-views" /> : null}<tab.icon size={16} /><span>{tab.label}</span>
        </a>)}
    </nav>
    <Suspense fallback={<div className="folio-governance-loading" role="status">正在读取刮削审批…</div>}>
      {view === "scrape" ? <ScrapeReviewQueue blurCovers={blurCovers} /> : <GovernanceWorkspace snapshot={snapshot} remember={setSnapshot} initialWorkId={initialWorkId} blurCovers={blurCovers} />}
    </Suspense>
  </section>;
}

function GovernanceWorkspace({ initialWorkId, blurCovers, snapshot, remember }: Props & {
  snapshot: QueueSnapshot | null;
  remember: (snapshot: QueueSnapshot) => void;
}) {
  const gov = useGovernanceState(initialWorkId, snapshot);
  useEffect(() => {
    if (gov.queue && !gov.loading) remember({ query: gov.loadedQuery, queue: gov.queue });
  }, [gov.queue, gov.loadedQuery, gov.loading, remember]);
  const [panel, setPanel] = useState("fields");
  const [focused, setFocused] = useState(false);
  const compact = useCompactWorkspace();
  const [showList, setShowList] = useState(false);
  const overview = compact && (showList || !gov.selectedId) && !gov.bulkMode;
  const results = gov.queue?.result ?? [];
  const position = results.findIndex(item => item.work.id === gov.selectedId);

  const [scrapeBusy, setScrapeBusy] = useState(false);
  const queueProps = {
    bulkMode: gov.bulkMode,
    filters: gov.filters,
    loading: gov.loading || scrapeBusy || gov.bulkBusy || gov.saving,
    onChange: async (next: Partial<typeof gov.filters>) => {
      if (gov.changedFields.length && !await confirmAction("更换筛选会放弃未保存的修改，继续吗？", "放弃修改")) return;
      gov.changeQueue(next);
    },
  };
  function returnToQueue() {
    setShowList(true);
    setFocused(false);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.folio-governance-queue [aria-pressed=true]')?.focus({ preventScroll: true }));
  }
  const reduced = usePrefersReducedMotion();
  function navigateToPanel(section: "fields" | "tags") {
    setPanel(section);
    requestAnimationFrame(() => {
      document.querySelector(".governance-sections")?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    });
  }

  async function selectWork(id: number) {
    if (gov.bulkMode) { gov.toggleSelected(id); return; }
    if (id !== gov.selectedId && gov.changedFields.length && !await confirmAction("切换作品将放弃未保存的字段修改，继续吗？", "放弃修改")) return;
    setShowList(false);
    gov.selectWork(id);
    const editor = document.querySelector(".folio-governance-editor");
    const scroll = editor?.closest(".folio-scroll");
    if (!compact && editor && scroll && editor.getBoundingClientRect().top < scroll.getBoundingClientRect().top) {
      editor.scrollIntoView({ block: "start" });
    }
    if (compact) {
      window.requestAnimationFrame(() => document.querySelector(".folio-governance-editor")?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" }));
    }
  }

  return (
    <div className="folio-governance-stage">
      {gov.error ? (
        <FadeIn key={gov.error} className="folio-governance-message is-error" role="alert" y={6}>
          <AlertTriangle size={16} />
          <span>{gov.error}</span>
        </FadeIn>
      ) : null}
      {gov.notice ? (
        <FadeIn key={gov.notice} className="folio-governance-message" role="status" y={6}>
          <span aria-hidden="true" />
          <p>{gov.notice}</p>
        </FadeIn>
      ) : null}

      {(!compact || overview || gov.bulkMode) && <GovernanceFilters {...queueProps} compact={compact}
        queue={gov.queue} onBulk={gov.toggleBulkMode} />}
      {gov.queue ? (
          <div className={`folio-review-layout folio-governance-workspace${gov.bulkMode ? " is-bulk" : ""}`}
            ref={node => { if (node) node.inert = gov.loading; }} aria-busy={gov.loading}
            data-overview={overview} data-focused={!compact && focused && !gov.bulkMode && Boolean(gov.selectedId)}>
          <GovernanceQueueRail {...queueProps} overview={overview} blurCovers={blurCovers}
            queue={gov.queue} loadedQuery={gov.loadedQuery} selectedId={gov.selectedId} onSelect={selectWork} selectedIds={gov.selectedIds} />

          {!overview && <section className="folio-governance-editor" aria-label={gov.bulkMode ? "批量编辑区" : "单部编辑区"}>
            <header className="folio-governance-modebar">
            {!gov.bulkMode && <div className="review-traverse">
              {compact && <button type="button" onClick={returnToQueue}><ArrowLeft size={16}/>作品列表</button>}
              {position >= 0 && <>
                <button type="button" aria-label="上一部待核对作品" disabled={!position || queueProps.loading} onClick={() => selectWork(results[position - 1].work.id)}><ChevronLeft size={16}/></button>
                <span>{position + 1} / {results.length}</span>
                <button type="button" aria-label="下一部待核对作品" disabled={position === results.length - 1 || queueProps.loading} onClick={() => selectWork(results[position + 1].work.id)}><ChevronRight size={16}/></button>
              </>}
            </div>}
              <div>
                {!gov.bulkMode && gov.aggregate ? (
                  <button type="button" className="governance-focus" aria-pressed={focused} onClick={() => setFocused(!focused)}>
                    {focused ? "展开作品列表" : "收起作品列表"}
                  </button>
                ) : <strong>{gov.bulkMode ? "批量编辑" : ""}</strong>}
              </div>
              {compact && !gov.bulkMode && <button type="button" className="folio-filter-toggle" onClick={gov.toggleBulkMode}>进入批量</button>}
            </header>

            {gov.bulkMode ? (
              <GovernanceBulkBar
                selectedCount={gov.selectedIds.size}
                fill={gov.bulkFill}
                onFillChange={gov.setBulkFill}
                writeBack={gov.bulkWriteBack}
                onWriteBackChange={gov.setBulkWriteBack}
                confirmTerms={gov.bulkConfirmTerms}
                onConfirmTermsChange={gov.setBulkConfirmTerms}
                busy={gov.bulkBusy}
                preview={gov.bulkPreview}
                result={gov.bulkResult}
                onPreview={gov.runBulkPreview}
                onApply={gov.runBulkApply}
              />
            ) : (
              <>
                {gov.aggregateLoading ? <div className="folio-governance-loading" role="status">正在读取作品元数据…</div> : null}
                {!gov.aggregateLoading && gov.aggregate ? (
                  <FadeIn key={gov.aggregate.work.id} className="folio-governance-document" y={10}>
                    <GovernanceWorkHeader aggregate={gov.aggregate} blurCovers={blurCovers} />
                    <div className="governance-sections" role="group" aria-label="作品核对步骤">
                      {[["fields", "作品字段"], ["tags", "标签映射"], ["source", "来源检查"], ["review", "核对结论"]].map(([key, label]) => (
                        <button type="button" key={key} aria-pressed={panel === key} onClick={() => setPanel(key)}>
                          {panel === key && <SlidingIndicator layoutId="governance-section" />}{label}
                        </button>
                      ))}
                    </div>
                    <div hidden={panel !== "fields"}>
                      <MetadataEditor
                        aggregate={gov.aggregate}
                        edits={gov.edits}
                        onChange={gov.changeField}
                        onlyDiff={gov.onlyDiff}
                        onToggleDiff={() => gov.setOnlyDiff((value) => !value)}
                        onTranslate={gov.translateMetadata}
                        translating={gov.translating}
                        translationSuggestions={gov.translationSuggestions}
                        onAcceptTranslation={gov.acceptTranslation}
                        onAcceptAllTranslations={gov.acceptAllTranslations}
                        onDismissTranslation={gov.dismissTranslation}
                        scrapeBusy={scrapeBusy}
                        scrapePanel={gov.changedFields.length
                          ? <p className="folio-governance-scrape-lock"><AlertTriangle size={16} />请先保存或还原字段修改，再应用远端元数据。</p>
                          : <MetadataScrapePanel embedded showBridge workId={gov.aggregate.work.id} title={gov.aggregate.work.title} blurCovers={blurCovers} onBusyChange={setScrapeBusy} onClose={() => {}} onApplied={() => void gov.reload()} />}
                      />
                    </div>
                    <div hidden={panel !== "tags"}>
                      <GovernanceTagBoard
                        aggregate={gov.aggregate}
                        onApplyDictionaryTag={gov.applyDictionaryTag}
                        onReviewDictionaryTag={gov.reviewDictionaryTag}
                        applyingTagId={gov.dictionaryApplyingId}
                      />
                    </div>
                    <div hidden={panel !== "source"}>
                      <GovernanceSourceRail onNavigate={navigateToPanel} aggregate={gov.aggregate} disabled={gov.changedFields.length > 0 || gov.saving || scrapeBusy} onReload={() => void gov.reload()} />
                    </div>
                    <div hidden={panel !== "review"}>
                      <GovernanceReviewPanel
                        aggregate={gov.aggregate}
                        changedCount={gov.changedFields.length}
                        busy={gov.reviewing}
                        note={gov.reviewNote}
                        onNoteChange={gov.setReviewNote}
                        onReview={gov.reviewWork}
                      />
                    </div>
                  </FadeIn>
                ) : null}
                {!gov.aggregateLoading && gov.aggregate ? (
                  <GovernanceActionBar
                    workId={gov.aggregate.work.id}
                    changedCount={gov.changedFields.length}
                    saving={gov.saving}
                    writeBack={gov.writeBack}
                    writeBackBlocker={gov.writeBackBlocker}
                    onWriteBackChange={gov.setWriteBack}
                    onSave={gov.saveMetadata}
                    onReload={gov.reload}
                  />
                ) : null}
                {!gov.loading && !gov.aggregateLoading && !gov.aggregate && !gov.selectedId ? (
                  <FolioEmptyState
                    icon={PenLine}
                    title={gov.queue.counts.all ? "选择一部作品" : "没有可整理的作品"}
                    copy={gov.queue.counts.all ? "选择作品以核对来源、字段和词典映射。" : "添加作品后，可以在这里核对标签和文件名。"}
                    action={gov.queue.counts.all ? "查看刮削审批" : "前往我的库"}
                    actionHref={gov.queue.counts.all ? "#governance?view=scrape" : "#library"}
                  />
                ) : null}
              </>
            )}
          </section>}
          </div>
      ) : gov.loading && <div className="folio-review-layout" aria-busy="true" aria-label="整理清单">
        <div className="folio-review-list" />
      </div>}
    </div>
  );
}
