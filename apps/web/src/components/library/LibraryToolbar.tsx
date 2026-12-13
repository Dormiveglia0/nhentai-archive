import { ClipboardCheck, RotateCcw, Search, Upload, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

import type { LibrarySummary, LibraryGrouping, MediaLibrary, LibraryTagFilter as LibraryTagFilterItem } from "../../lib/api";
import { FilterDisclosure } from "../folio/ui/FilterDisclosure";
import { FolioSelect } from "../folio/ui/FolioPrimitives";
import { LibraryTagFilter } from "./LibraryTagFilter";
import { SORT_OPTIONS } from "./libraryHelpers";

export type LibraryView = "grid" | "list";

type Props = {
  onUpload: () => void;
  q: string;
  onQ: (value: string) => void;
  language: string;
  onLanguage: (value: string) => void;
  sort: string;
  onSort: (value: string) => void;
  tags: LibraryTagFilterItem[];
  onTags: (tags: LibraryTagFilterItem[]) => void;
  summary: LibrarySummary | null;
  canReset: boolean;
  onReset: () => void;
  libraryId: string;
  onLibraryId: (value: string) => void;
  mediaLibraries: MediaLibrary[];
  groupBy: LibraryGrouping;
  onGroupBy: (value: LibraryGrouping) => void;
};

export function LibraryToolbar(props: Props) {
  const [draft, setDraft] = useState(props.q);
  useEffect(() => {
    setDraft(props.q);
  }, [props.q]);

  function submit(event: FormEvent) {
    event.preventDefault();
    props.onQ(draft.trim());
  }

  function changeDraft(value: string) {
    setDraft(value);
    if (!value && props.q) props.onQ("");
  }

  function clearSearch() {
    setDraft("");
    if (props.q) props.onQ("");
  }

  const languageOptions = [
    { value: "all", label: "全部语言" },
    ...(props.summary?.languages ?? []).map((item) => ({
      value: item.value,
      label: `${item.label} · ${item.count}`,
    })),
  ];

  return (
    <section className="folio-library-toolbar" aria-label="作品搜索与筛选">
      <div className="folio-library-toolbar-top">
      <form className="folio-library-query folio-library-search" onSubmit={submit}>
          <div className="folio-library-search-field">
            <Search size={17} />
            <input
              type="search"
              value={draft}
              onChange={(event) => changeDraft(event.target.value)}
              placeholder="搜索标题、作者、标签或画廊 ID"
              aria-label="搜索作品"
            />
            {draft ? <button className="folio-library-search-clear" type="button" onClick={clearSearch} aria-label="清除文字搜索"><X size={15} /></button> : null}
            <i />
          </div>
        <LibraryTagFilter selected={props.tags} onChange={props.onTags} />
        <button type="submit"><Search size={15} />搜索</button>
      </form>
      <a className="folio-line-button" href="#governance?view=scrape" title="刮削审批" aria-label="刮削审批"><ClipboardCheck size={16} />审批</a>
      <button className="folio-line-button" type="button" onClick={props.onUpload}><Upload size={16} />上传</button>
      </div>

      <FilterDisclosure active={props.canReset}>
      <div className="folio-library-filter-row">
        <FolioSelect label="作品展示" value={props.groupBy} onChange={props.onGroupBy} options={[
          { value: 'manual', label: '按分组展示' }, { value: 'author', label: '按作者合并' }, { value: 'none', label: '逐部展示' },
        ]} />
        <FolioSelect label="媒体库" value={props.libraryId} onChange={props.onLibraryId} options={[
          { value: "all", label: "全部媒体库" },
          ...props.mediaLibraries.map(library => ({ value: String(library.id), label: library.name })),
          ...(props.libraryId !== "all" && props.libraryId !== "-1" && !props.mediaLibraries.some(library => String(library.id) === props.libraryId) ? [{ value: props.libraryId, label: "已移除的媒体库" }] : []),
          { value: "-1", label: "无可用来源" },
        ]} />
        <FolioSelect label="语言" value={props.language} options={languageOptions} onChange={props.onLanguage} />
        <FolioSelect label="排序" value={props.sort} options={SORT_OPTIONS} onChange={props.onSort} />
        <button
          type="button"
          className="folio-library-reset"
          onClick={props.onReset}
          disabled={!props.canReset}
        >
          <RotateCcw size={15} />
          重置筛选
        </button>
      </div>
      </FilterDisclosure>
    </section>
  );
}
