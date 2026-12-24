import { ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Props = {
  className: string;
  page: number;
  totalPages: number;
  loading: boolean;
  onPage: (page: number) => void;
};

export function IconPager({ className, page, totalPages, loading, onPage }: Props) {
  const [draft, setDraft] = useState(String(page));

  useEffect(() => {
    setDraft(String(page));
  }, [page]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    const value = Number(draft);
    const next = draft && Number.isSafeInteger(value) ? Math.min(Math.max(value, 1), totalPages) : page;
    setDraft(String(page));
    if (next !== page) onPage(next);
  }

  if (totalPages <= 1) return null;

  return (
    <form className={`folio-icon-pager ${className}`} onSubmit={submit}>
      <button type="button" onClick={() => onPage(1)} disabled={loading || page <= 1} aria-label="第一页">
        <ChevronsLeft size={17} />
      </button>
      <button type="button" onClick={() => onPage(page - 1)} disabled={loading || page <= 1} aria-label="上一页">
        <ChevronLeft size={17} />
      </button>
      <input
        value={draft}
        inputMode="numeric"
        disabled={loading}
        onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, ""))}
        aria-label="跳转页码"
      />
      <span>/ {totalPages}</span>
      <button type="button" onClick={() => onPage(page + 1)} disabled={loading || page >= totalPages} aria-label="下一页">
        <ChevronRight size={17} />
      </button>
      <button type="button" onClick={() => onPage(totalPages)} disabled={loading || page >= totalPages} aria-label="最后一页">
        <ChevronsRight size={17} />
      </button>
    </form>
  );
}
