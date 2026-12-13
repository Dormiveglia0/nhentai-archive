import { confirmAction } from "../folio/ui/confirmAction";
import { useCompactWorkspace } from "../folio/useCompactWorkspace";
import { AlertCircle, ChevronLeft, ChevronRight, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState, useLayoutEffect } from "react";
import type { DictionaryCandidate } from "../../lib/api";

import { duration, ease, FadeIn, usePrefersReducedMotion } from "../../lib/motion";
import { BulkImportPanel } from "./BulkImportPanel";
import { DictionaryActionBar } from "./DictionaryActionBar";
import { DictionaryCandidatePool } from "./DictionaryCandidatePool";
import { DictionaryEditor } from "./DictionaryEditor";
import { DictionaryEvidencePanel } from "./DictionaryEvidencePanel";
import { DictionarySummaryStrip } from "./DictionarySummaryStrip";
import { useDictionaryState } from "./useDictionaryState";
import "./DictionaryPage.css";
import "./DictionaryEditor.css";

export function DictionaryPage({ blurCovers }: { blurCovers: boolean }) {
  const dictionary = useDictionaryState();
  const reduceMotion = usePrefersReducedMotion();
  const modalRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const compact = useCompactWorkspace();
  const [phoneEditor, setEditing] = useState(true);
  const editing = !compact || phoneEditor;
  const creating = useRef(false);
  useEffect(() => {
    if (creating.current || dictionary.dirty || dictionary.loading || dictionary.selectedIndex >= 0) return;
    if (dictionary.candidates.length) dictionary.selectCandidate(dictionary.candidates[0]);
    else if (dictionary.selected) dictionary.newLocalTerm();
  }, [dictionary]);
  const section = useRef<HTMLElement>(null);
  const listScroll = useRef(0);
  const lastCandidate = useRef<HTMLElement | null>(null);
  const switched = useRef(false);

  function switchPanel(next: boolean) {
    if (!compact || next === editing) return;
    if (next) {
      listScroll.current = section.current?.closest(".folio-scroll")?.scrollTop ?? 0;
      lastCandidate.current = document.activeElement as HTMLElement;
    }
    switched.current = true;
    setEditing(next);
  }

  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    const scroll = section.current?.closest(".folio-scroll");
    if (scroll) scroll.scrollTop = editing ? 0 : listScroll.current;
    const target = editing ? section.current?.querySelector<HTMLElement>(".dictionary-switch button")
      : section.current?.querySelector<HTMLElement>(".folio-dictionary-row.is-active") ?? lastCandidate.current;
    if (!editing && target && target !== lastCandidate.current) target.scrollIntoView({ block: "nearest" });
    target?.focus({ preventScroll: true });
  }, [editing]);

  useEffect(() => {
    if (dictionary.preview && editing) {
      section.current?.querySelector(".folio-dictionary-evidence")?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    }
  }, [dictionary.preview, editing, reduceMotion]);

  async function newTerm() {
    if (dictionary.loading) return;
    if (dictionary.dirty && !await confirmAction("新建词条将放弃当前编辑，继续吗？", "放弃修改")) return;
    creating.current = true;
    dictionary.newLocalTerm();
    switchPanel(true);
  }

  async function selectCandidate(candidate: DictionaryCandidate) {
    if (dictionary.loading) return;
    if (dictionary.dirty && !await confirmAction("切换词条将放弃当前编辑，继续吗？", "放弃修改")) return;
    creating.current = false;
    dictionary.selectCandidate(candidate);
    switchPanel(true);
  }

  function openBulk() {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dictionary.setBulkOpen(true);
  }

  function closeBulk() {
    dictionary.setBulkOpen(false);
    window.requestAnimationFrame(() => returnFocusRef.current?.focus());
  }

  useEffect(() => {
    if (!dictionary.bulkOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeBulk();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // dictionary.bulkOpen is the modal's lifecycle boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictionary.bulkOpen]);

  return (
    <section ref={section} className="folio-page-body folio-dictionary-page" data-editing={editing}>
      <div className="dictionary-nav">
        {compact ? <div className="dictionary-switch" role="group" aria-label="词典工作区">
          <button type="button" aria-pressed={!editing} onClick={() => switchPanel(false)}>候选列表</button>
          <button type="button" aria-pressed={editing} onClick={() => switchPanel(true)}>词条编辑</button>
        </div> : <DictionarySummaryStrip summary={dictionary.summary} status={dictionary.status} onStatus={dictionary.updateStatus} />}
        {editing && dictionary.selectedIndex >= 0 && <div className="term-walk" role="group" aria-label="连续编辑">
          <button type="button" disabled={!dictionary.selectedIndex || dictionary.loading} onClick={() => selectCandidate(dictionary.candidates[dictionary.selectedIndex - 1])}>
            <ChevronLeft size={15}/>上一条
          </button>
          <span>{dictionary.selectedIndex + 1} / {dictionary.candidates.length}</span>
          <button type="button" disabled={dictionary.selectedIndex >= dictionary.candidates.length - 1 || dictionary.loading} onClick={() => selectCandidate(dictionary.candidates[dictionary.selectedIndex + 1])}>
            下一条<ChevronRight size={15}/>
          </button>
        </div>}
      </div>

      {dictionary.message ? (
        <FadeIn key={dictionary.message} className="folio-dictionary-message" role="status" y={6}>
          <AlertCircle size={15} />
          <p>{dictionary.message}</p>
        </FadeIn>
      ) : null}

      <div className="folio-dictionary-layout">
        {!editing && <DictionarySummaryStrip summary={dictionary.summary} status={dictionary.status} onStatus={dictionary.updateStatus} />}
        <DictionaryCandidatePool
          query={dictionary.query}
          typeFilter={dictionary.typeFilter}
          status={dictionary.status}
          candidates={dictionary.candidates}
          loading={dictionary.loading}
          suggesting={dictionary.suggesting}
          batchCount={dictionary.batchCount}
          selectedKey={dictionary.selectedKey}
          offset={dictionary.offset}
          limit={dictionary.limit}
          onQuery={dictionary.updateQuery}
          onTypeFilter={dictionary.updateTypeFilter}
          onStatus={dictionary.updateStatus}
          onRefresh={() => void dictionary.refreshList()}
          onSuggest={() => void dictionary.suggestBatch()}
          onBulkImport={openBulk}
          onNew={newTerm}
          onSelect={selectCandidate}
          onPage={dictionary.setOffset}
          onLimit={dictionary.updateLimit}
        />
        <div className="dictionary-entry">
          <fieldset disabled={dictionary.evidenceLoading || dictionary.loading} style={{ display: "contents" }}>
            <DictionaryEditor
              value={dictionary.form}
              dictionaryId={dictionary.dictionaryId}
              loading={dictionary.loading}
              translating={dictionary.translating}
              mtError={dictionary.mtError}
              onChange={dictionary.updateForm}
              onNew={newTerm}
              onTranslate={() => void dictionary.machineTranslate()}
            />
          </fieldset>

          <DictionaryEvidencePanel
            blurCovers={blurCovers}
            evidence={dictionary.evidence}
            loading={dictionary.evidenceLoading}
            preview={dictionary.preview}
            form={dictionary.form}
          />

        </div>
      </div>

      <DictionaryActionBar
        hasOriginal={Boolean(dictionary.form.original_text.trim())}
        hasTranslation={Boolean(dictionary.form.zh_name.trim())}
        hasDictionaryId={Boolean(dictionary.dictionaryId)}
        ignored={Boolean(dictionary.form.ignored)}
        previewReady={Boolean(dictionary.preview)}
        loading={dictionary.loading || dictionary.evidenceLoading}
        onPreview={() => void dictionary.previewApply()}
        onApply={() => void dictionary.apply()}
        onIgnore={() => void dictionary.ignore()}
        onReview={() => void dictionary.review()}
        onDelete={() => void dictionary.deleteTerm()}
      />

      <AnimatePresence>
        {dictionary.bulkOpen ? (
          <m.div
            className="folio-dictionary-modal-backdrop"
            role="presentation"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: duration.fast }}
            onMouseDown={closeBulk}
          >
            <m.section
              ref={modalRef}
              className="folio-dictionary-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="folio-dictionary-bulk-title"
              initial={{ opacity: 0, y: reduceMotion ? 0 : 14, scale: reduceMotion ? 1 : 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : 8, scale: reduceMotion ? 1 : 0.99 }}
              transition={{ duration: duration.base, ease: ease.standard }}
              onMouseDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => trapFocus(event, modalRef.current)}
            >
              <button autoFocus className="folio-dictionary-modal-close" type="button" onClick={closeBulk} aria-label="关闭批量导入"><X size={18} /></button>
              <header><h2 id="folio-dictionary-bulk-title">批量导入</h2></header>
              <BulkImportPanel onImported={() => void dictionary.refreshList()} />
            </m.section>
          </m.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

function trapFocus(event: ReactKeyboardEvent, container: HTMLElement | null) {
  if (event.key !== "Tab" || !container) return;
  const controls = [...container.querySelectorAll<HTMLElement>("button:not(:disabled), textarea:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])")];
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
