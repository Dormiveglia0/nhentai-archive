import { ChevronDown, Search, Tag, X } from "lucide-react";
import { type ReactNode, type Ref, useLayoutEffect, useRef } from "react";

import "./SearchComposer.css";

type Scope = "library" | "discover";

type SearchProps = {
  scope: Scope;
  keyword: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
  onClear: () => void;
  onSubmit: () => void;
  actions: ReactNode;
  children: ReactNode;
};

export function SearchComposer({ scope, keyword, label, placeholder, onChange, onClear, onSubmit, actions, children }: SearchProps) {
  const local = scope === "library";
  return (
    <form className="folio-search-composer" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <div className={`folio-${scope}-query`}>
        <div className={local ? "folio-library-search-field" : "folio-discover-keyword"}>
          <Search size={17} />
          <input type="search" value={keyword} aria-label={label} placeholder={placeholder}
            onChange={event => event.target.value ? onChange(event.target.value) : onClear()} />
          {keyword && <button className={`folio-${scope}-query-clear`} type="button" onClick={onClear} aria-label="清除文字搜索"><X size={15} /></button>}
        </div>
        {children}
      </div>
      <div className={`folio-${scope}-query-actions`}>
        {actions}
        <button className={`folio-ink-button folio-${scope}-submit`} type="submit">
          <Search size={16} />{local ? "搜索" : "检索"}
        </button>
      </div>
    </form>
  );
}

type ConditionsProps = {
  scope: Scope;
  items: { key: string | number; excluded?: boolean; label: string; href: string; remove: () => void }[];
  clear: () => void;
  open: boolean;
  toggle: () => void;
  triggerRef?: Ref<HTMLButtonElement>;
  panelId: string;
};

export function TagConditions({ scope, items, clear, open, toggle, triggerRef, panelId }: ConditionsProps) {
  const chips = useRef<HTMLDivElement>(null);
  const previousCount = useRef(0);
  useLayoutEffect(() => {
    if (chips.current && items.length > previousCount.current) chips.current.scrollLeft = chips.current.scrollWidth;
    previousCount.current = items.length;
  }, [items.length]);

  return (
    <>
      {items.length > 0 && (
        <div className={`folio-${scope}-tag-selection`}>
          <div ref={chips} className={`folio-${scope}-tag-chips`} aria-label={scope === "library" ? "已选本地标签" : "已选远端标签"}>
            {items.map(item => (
              <span key={item.key} className={item.excluded ? "is-excluded" : undefined}>
                <b aria-hidden="true">{item.excluded ? "−" : "+"}</b>
                <a href={item.href} title={item.label}>{item.label}</a>
                <button type="button" aria-label={`移除标签 ${item.label}`} onClick={item.remove}><X size={12} /></button>
              </span>
            ))}
          </div>
          <button className={`folio-${scope}-tag-clear`} type="button" aria-label={scope === "library" ? "清空标签" : "清空"} onClick={clear}><X size={13} />清空</button>
        </div>
      )}
      <button ref={triggerRef} className={`folio-${scope}-tag-trigger`} type="button" aria-haspopup="dialog"
        aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        <Tag size={15} />
        <strong>{items.length ? `${items.length} 个条件` : "添加标签"}</strong>
        <ChevronDown size={14} />
      </button>
    </>
  );
}
