import { TagConditions } from "../folio/ui/SearchComposer";
import { Check, Minus, Search } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { api, type RemoteTag } from "../../lib/api";
import { duration, ease, SlidingIndicator } from "../../lib/motion";
import { tagSearchHref } from "../../lib/navigation";
import type { TagFilter } from "./discoverTypes";
import { defaultDisplayTag } from "../folio/ui/TagScroller";

type Props = {
  selected: TagFilter[];
  onSelect: (tags: TagFilter[]) => void;
};

export function TagFilterSelector({ selected, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<Partial<Record<"tag" | "meta", RemoteTag[]>>>({});
  const [suggestions, setSuggestions] = useState<RemoteTag[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"tag" | "meta">("tag");
  const [mode, setMode] = useState<"include" | "exclude">("include");
  const cached = candidates[scope] ?? [];
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    function closeOnOutsidePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || !open) return;
      setOpen(false);
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const normalizedQuery = query.trim();
  useEffect(() => {
    const searching = canSearchTag(normalizedQuery);
    setError(null);
    setSuggestions([]);
    if (!open || (!searching && candidates[scope])) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    async function loadTags() {
      try {
        if (searching) {
          const { result } = await api.dictionaryAutocomplete(normalizedQuery, 12);
          if (!cancelled) setSuggestions(uniqueRemoteTags(result));
        } else {
          const { result } = await api.dictionaryCandidates({ limit: 80, type: scope === "tag" ? "tag" : "all" });
          if (cancelled) return;
          const tags = uniqueRemoteTags(result.filter((tag): tag is RemoteTag => typeof tag.id === "number"));
          setCandidates(previous => ({ ...previous, [scope]: tags }));
        }
      } catch (exception) {
        if (!cancelled) setError(exception instanceof Error ? exception.message : String(exception));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    const handle = window.setTimeout(loadTags, searching ? 220 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [open, scope, candidates, normalizedQuery]);

  function chooseFirst() {
    const first = (canSearchTag(query.trim()) ? suggestions : cached).find((tag) => matchesScope(tag, scope));
    if (first) toggle(first);
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    chooseFirst();
  }

  function remove(tag: RemoteTag) {
    onSelect(selected.filter((item) => item.id !== tag.id));
  }

  function toggle(tag: RemoteTag) {
    if (typeof tag.id !== "number") {
      setError("该词条尚未映射远端 tag，不能用于远端筛选。");
      return;
    }
    const excluded = mode === "exclude";
    const existing = selected.find((item) => item.id === tag.id);
    if (existing?.excluded === excluded) remove(tag);
    else onSelect([...selected.filter((item) => item.id !== tag.id), { ...tag, excluded }]);
    setQuery("");
    setSuggestions([]);
  }

  const visible = uniqueRemoteTags([...selected, ...(canSearchTag(normalizedQuery) ? suggestions : cached)])
    .filter((tag) => matchesScope(tag, scope));

  return (
    <div ref={rootRef} className={open ? "folio-discover-tags is-open" : "folio-discover-tags"}>
      <TagConditions scope="discover" panelId={panelId} open={open} toggle={() => setOpen(value => !value)}
        triggerRef={triggerRef} clear={() => onSelect([])}
        items={selected.map(tag => ({
          key: tag.id, href: tagSearchHref(tag), label: defaultDisplayTag(tag), excluded: tag.excluded, remove: () => remove(tag),
        }))}
      />

      <AnimatePresence>
        {open ? (
          <m.div
            id={panelId}
            className="folio-discover-tag-panel"
            role="dialog"
            aria-label="选择远端检索标签"
            initial={{ opacity: 0, y: -7, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -5, scale: 0.99 }}
            transition={{ duration: duration.fast, ease: ease.standard }}
          >
            <label>
              <Search size={15} />
              <input
                autoFocus
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="中文译名、别名或原始 tag"
                aria-label="搜索远端标签"
              />
              {loading ? <span role="status">检索中</span> : null}
            </label>

            <div className="folio-discover-tag-scope" role="group" aria-label="标签候选分类">
              <button type="button" aria-pressed={scope === "tag"} className={`folio-slide-choice${scope === "tag" ? " is-active" : ""}`} onClick={() => setScope("tag")}>{scope === "tag" ? <SlidingIndicator layoutId="discover-tag-scope" /> : null}内容标签</button>
              <button type="button" aria-pressed={scope === "meta"} className={`folio-slide-choice${scope === "meta" ? " is-active" : ""}`} onClick={() => setScope("meta")}>{scope === "meta" ? <SlidingIndicator layoutId="discover-tag-scope" /> : null}作者与作品信息</button>
            </div>

            <div className="folio-discover-tag-mode" role="group" aria-label="标签筛选关系">
              <button type="button" aria-pressed={mode === "include"} className={`folio-slide-choice${mode === "include" ? " is-active" : ""}`} onClick={() => setMode("include")}>{mode === "include" ? <SlidingIndicator layoutId="discover-tag-mode" /> : null}＋ 包含所选</button>
              <button type="button" aria-pressed={mode === "exclude"} className={`folio-slide-choice${mode === "exclude" ? " is-active is-excluded" : ""}`} onClick={() => setMode("exclude")}>{mode === "exclude" ? <SlidingIndicator layoutId="discover-tag-mode" /> : null}− 排除所选</button>
            </div>

            <div className="folio-discover-tag-options">
              {error ? <p role="alert">{error}</p> : null}
              {!error && visible.map((tag) => {
                const selectedTag = selected.find((item) => item.id === tag.id);
                const active = Boolean(selectedTag);
                return (
                  <a
                    key={tag.id}
                    href={tagSearchHref(tag)}
                    className={active ? `is-active${selectedTag?.excluded ? " is-excluded" : ""}` : ""}
                    aria-current={active ? "true" : undefined}
                    onClick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      toggle(tag);
                    }}
                  >
                    <span><strong>{defaultDisplayTag(tag)}</strong><small>{tag.name || tag.slug || `#${tag.id}`}</small></span>
                    <em>{tagTypeLabel(tag.type)}</em>
                    {active ? selectedTag?.excluded ? <Minus size={15} /> : <Check size={15} /> : <i />}
                  </a>
                );
              })}
              {!error && !loading && !visible.length ? (
                <p>{canSearchTag(normalizedQuery) ? "没有 tag 结果" : "暂无缓存 tag；输入中文或至少两个字符检索"}</p>
              ) : null}
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function canSearchTag(value: string) {
  return /[^\x00-\x7F]/.test(value) || value.length >= 2;
}

function uniqueRemoteTags(tags: RemoteTag[]) {
  const seen = new Set<number>();
  return tags.filter((tag) => {
    if (seen.has(tag.id)) return false;
    seen.add(tag.id);
    return true;
  });
}

function matchesScope(tag: RemoteTag, scope: "tag" | "meta") {
  return scope === "tag" ? (tag.type || "tag") === "tag" : (tag.type || "tag") !== "tag";
}

function tagTypeLabel(type?: string) {
  return ({ artist: "作者", group: "社团", parody: "原作", character: "角色", category: "分类", language: "语言", tag: "标签" } as Record<string, string>)[type || "tag"] || type || "标签";
}
