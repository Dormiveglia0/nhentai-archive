import { Shuffle, SlidersHorizontal, X } from "lucide-react";

import type { RemoteSource } from "../../lib/api";
import { SearchComposer } from "../folio/ui/SearchComposer";
import { FilterDisclosure } from "../folio/ui/FilterDisclosure";
import { FolioSelect } from "../folio/ui/FolioPrimitives";
import type { TagFilter } from "./discoverTypes";
import { TagFilterSelector } from "./TagFilterSelector";

type Props = {
  remoteSource: RemoteSource;
  query: string;
  language: string;
  kind: string;
  sort: string;
  minRating: number;
  unimportedOnly: boolean;
  selectedTags: TagFilter[];
  onQuery: (value: string) => void;
  onLanguage: (value: string) => void;
  onKind: (value: string) => void;
  onSort: (value: string) => void;
  onMinRating: (value: number) => void;
  onUnimportedOnly: (value: boolean) => void;
  onTags: (tags: TagFilter[]) => void;
  onSubmit: () => void;
  onClearQuery: () => void;
  onRandom: () => void;
};

const LANGUAGE_OPTIONS = [
  { value: "all", label: "全部语言" },
  { value: "chinese", label: "中文" },
  { value: "japanese", label: "日语" },
  { value: "english", label: "英语" },
];

const NH_KIND_OPTIONS = [
  { value: "all", label: "全部类型" },
  { value: "doujinshi", label: "同人志" },
  { value: "manga", label: "漫画" },
];

const EH_KIND_OPTIONS = [
  { value: "all", label: "全部分类" },
  { value: "doujinshi", label: "同人志" },
  { value: "manga", label: "漫画" },
  { value: "artistcg", label: "画师 CG" },
  { value: "gamecg", label: "游戏 CG" },
  { value: "imageset", label: "图集" },
  { value: "cosplay", label: "Cosplay" },
  { value: "western", label: "西方" },
  { value: "non-h", label: "非 H" },
  { value: "misc", label: "杂项" },
];

const SORT_OPTIONS = [
  { value: "date", label: "最新发布" },
  { value: "popular", label: "总热度" },
  { value: "popular-today", label: "今日热门" },
  { value: "popular-week", label: "本周热门" },
  { value: "popular-month", label: "本月热门" },
];

const EH_RATING_OPTIONS = [
  { value: "0", label: "全部评分" },
  { value: "2", label: "≥ 2 星" },
  { value: "3", label: "≥ 3 星" },
  { value: "4", label: "≥ 4 星" },
  { value: "5", label: "5 星" },
];

function optionLabel(options: readonly { value: string; label: string }[], value: string): string {
  return options.find((item) => item.value === value)?.label ?? value;
}

export function DiscoverToolbar(props: Props) {
  const isEh = props.remoteSource === "ehentai";
  const kindOptions = isEh ? EH_KIND_OPTIONS : NH_KIND_OPTIONS;

  const activeChips: Array<{ key: string; label: string; value: string; onClear: () => void }> = [];
  if (props.language !== "all") {
    activeChips.push({
      key: "language",
      label: "语言",
      value: optionLabel(LANGUAGE_OPTIONS, props.language),
      onClear: () => props.onLanguage("all"),
    });
  }
  if (props.kind !== "all") {
    activeChips.push({
      key: "kind",
      label: isEh ? "分类" : "类型",
      value: optionLabel(kindOptions, props.kind),
      onClear: () => props.onKind("all"),
    });
  }
  if (isEh && props.minRating >= 2) {
    activeChips.push({
      key: "rating",
      label: "评分",
      value: optionLabel(EH_RATING_OPTIONS, String(props.minRating)),
      onClear: () => props.onMinRating(0),
    });
  }
  if (!isEh && props.sort !== "date") {
    activeChips.push({
      key: "sort",
      label: "排序",
      value: optionLabel(SORT_OPTIONS, props.sort),
      onClear: () => props.onSort("date"),
    });
  }
  if (!isEh && props.unimportedOnly) {
    activeChips.push({
      key: "unimported",
      label: "状态",
      value: "仅未入库",
      onClear: () => props.onUnimportedOnly(false),
    });
  }

  const filtersActive = activeChips.length > 0;

  return (
    <section className="folio-discover-toolbar" aria-label="远端检索条件">
      <SearchComposer
        scope="discover"
        keyword={props.query}
        label={isEh ? "检索 E-Hentai 关键词或链接" : "检索关键字或 Gallery ID"}
        placeholder={isEh ? "搜索作品、作者、标签或粘贴 E-Hentai 链接" : "关键字、标题、社团、角色或 Gallery ID"}
        onChange={props.onQuery}
        onClear={props.onClearQuery}
        onSubmit={props.onSubmit}
        actions={
          <button
            className="folio-discover-random"
            type="button"
            onClick={props.onRandom}
            aria-label={isEh ? "随机热门作品" : "随机作品"}
            title={isEh ? "随机热门作品" : "随机作品"}
          >
            <Shuffle size={17} />
          </button>
        }
      >
        <TagFilterSelector source={props.remoteSource} selected={props.selectedTags} onSelect={props.onTags} />
      </SearchComposer>

      <FilterDisclosure active={filtersActive}>
        <div className="folio-discover-filter-row" data-source={props.remoteSource}>
          <FolioSelect label="语言" value={props.language} options={LANGUAGE_OPTIONS} onChange={props.onLanguage} />
          <FolioSelect
            label={isEh ? "分类" : "类型"}
            value={props.kind}
            options={kindOptions}
            onChange={props.onKind}
          />
          {isEh ? (
            <FolioSelect
              label="评分"
              value={String(props.minRating || 0)}
              options={EH_RATING_OPTIONS}
              onChange={(value) => props.onMinRating(Number(value) || 0)}
            />
          ) : (
            <>
              <FolioSelect label="排序" value={props.sort} options={SORT_OPTIONS} onChange={props.onSort} />
              <button
                className={props.unimportedOnly ? "folio-filter-toggle is-active" : "folio-filter-toggle"}
                type="button"
                aria-pressed={props.unimportedOnly}
                onClick={() => props.onUnimportedOnly(!props.unimportedOnly)}
              >
                <SlidersHorizontal size={15} />仅未入库
              </button>
            </>
          )}
        </div>

        {activeChips.length > 0 ? (
          <div className="folio-discover-active-filters" role="list" aria-label="已选筛选条件">
            {activeChips.map((chip) => (
              <span key={chip.key} className="folio-discover-filter-chip" role="listitem">
                <small>{chip.label}</small>
                <span>{chip.value}</span>
                <button
                  type="button"
                  onClick={chip.onClear}
                  aria-label={`清除${chip.label}筛选`}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </FilterDisclosure>
    </section>
  );
}
