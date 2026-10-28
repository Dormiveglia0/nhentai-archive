import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api, type DictionaryCandidate } from "../../lib/api";

const separator = /\s+\/(?:\s+|$)|[,，;；\n]/;
const languageNames: Record<string, string> = { chinese: '中文', japanese: '日文', english: '英文' };
const languageAliases: Record<string, string> = { zh: 'chinese', 'zh-cn': 'chinese', 'zh-tw': 'chinese', '中文': 'chinese', ja: 'japanese', jp: 'japanese', '日文': 'japanese', '日语': 'japanese', en: 'english', '英文': 'english', '英语': 'english' };
function languageKey(value: string) {
  const key = value.split('|')[0].trim().toLowerCase();
  return languageAliases[key] || key;
}

export function DictionaryFieldInput({ kind, value, onChange, label }: { kind: string; value: string; onChange: (value: string) => void; label: string }) {
  const [items, setItems] = useState<DictionaryCandidate[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const suggestions = useRef<HTMLDivElement>(null);
  const id = useId();
  const token = value.split(separator).slice(-1)[0]?.trim() ?? '';
  useEffect(() => {
    if (!token) { setItems([]); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      api.dictionaryCandidates({ q: token, type: kind, limit: 12 }).then(result => {
        if (alive) { setItems(result.result); setActive(0); setError(''); }
      }).catch(() => { if (alive) { setItems([]); setError('词典建议暂时不可用，可继续手动填写'); } });
    }, 180);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, kind]);
  useLayoutEffect(() => {
    const list = suggestions.current;
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    const field = input.current;
    if (!open || !list || !selected || !field) return;
    const dialog = field.closest('dialog');
    const viewport = (dialog || field.closest('.folio-scroll'))?.getBoundingClientRect();
    const footer = !dialog ? field.closest('.folio-governance-page')?.querySelector('.folio-governance-actions')?.getBoundingClientRect() : null;
    const ceiling = Math.max(0, viewport?.top ?? 0);
    const floor = Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight, footer?.top ?? window.innerHeight);
    const fieldBox = field.getBoundingClientRect();
    const belowEdge = Math.max(fieldBox.bottom, ceiling + 8);
    const aboveEdge = Math.min(fieldBox.top, floor - 8);
    const below = floor - belowEdge - 8;
    const above = aboveEdge - ceiling - 8;
    const openAbove = below < Math.min(list.scrollHeight, selected.offsetHeight * 3, above);
    list.style.top = openAbove ? 'auto' : `calc(100% + ${belowEdge - fieldBox.bottom}px)`;
    list.style.bottom = openAbove ? `calc(100% + ${fieldBox.top - aboveEdge}px)` : 'auto';
    list.style.maxHeight = `${Math.max(0, Math.min(240, openAbove ? above : below))}px`;
    // Scroll only the suggestions, keeping the form and textarea in place.
    const top = selected.offsetTop;
    const bottom = top + Math.min(selected.offsetHeight, list.clientHeight);
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active, open, items]);
  function pick(item: DictionaryCandidate) {
    const parts = value.split(separator).map(part => part.trim());
    parts[parts.length - 1] = item.name || item.slug || item.display || '';
    const next = [...new Set(parts.filter(Boolean))].join(' / ') + ' / ';
    onChange(next);
    setOpen(false);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelectionRange(next.length, next.length));
  }
  return <div className="folio-governance-suggest">
    <textarea ref={input} className="folio-governance-field-input" aria-label={label} value={value} rows={2} role="combobox" aria-autocomplete="list" aria-expanded={open && items.length > 0} aria-controls={id} aria-activedescendant={open && items[active] ? `${id}-${active}` : undefined}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={event => { onChange(event.target.value); setItems([]); setActive(0); setOpen(true); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { setOpen(false); return; }
        if (!open || !items.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(index => (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length); }
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); pick(items[active]); }
      }} />
    {open && items.length ? <div ref={suggestions} className="folio-governance-suggestions" id={id} role="listbox" aria-label="词典建议">{items.map((item, index) => <button type="button" id={`${id}-${index}`} key={`${item.dictionary_id}-${item.id}-${index}`} role="option" aria-selected={active === index} onPointerDown={event => event.preventDefault()} onMouseMove={() => setActive(index)} onClick={() => pick(item)}><strong>{item.display || item.name}</strong>{item.display !== item.name ? <span>{item.name}</span> : null}</button>)}</div> : null}
    {error ? <small role="status">{error}</small> : null}
  </div>;
}

export function LanguageFieldInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [known, setKnown] = useState<DictionaryCandidate[]>([]);
  useEffect(() => {
    let alive = true;
    api.dictionaryCandidates({ type: 'language', limit: 50 }).then(result => { if (alive) setKnown(result.result); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const selected = [...new Set(value.split(separator).map(languageKey).filter(value => value && !value.startsWith('translat')))];
  const options = new Map(Object.entries(languageNames));
  known.forEach(item => { const name = item.name || item.slug; if (name && !item.ignored && !languageKey(name).startsWith('translat')) options.set(languageKey(name), item.display || name); });
  selected.forEach(value => { if (!options.has(value)) options.set(value, value); });
  return <div className="folio-governance-language-options" role="group" aria-label="本地最终值：语言（可多选）">{[...options].map(([key, label]) => <button key={key} type="button" aria-pressed={selected.includes(key)} onClick={() => onChange((selected.includes(key) ? selected.filter(value => value !== key) : [...selected, key]).join(' / '))}>{label}</button>)}</div>;
}
