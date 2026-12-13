import { Heart } from "lucide-react";
import type { LibrarySummary } from "../../lib/api";
import { NumberTicker } from "../effects/NumberTicker";
import { formatBytes, READ_STATUS_OPTIONS } from "./libraryHelpers";

interface Props {
  summary: LibrarySummary | null;
  status: string;
  favorite: boolean;
  onStatus: (value: string) => void;
  onFavorite: (value: boolean) => void;
}

export function LibrarySummaryStrip({ summary, status, favorite, onStatus, onFavorite }: Props) {
  if (!summary) return <div className="folio-library-summary-loading" role="status">正在读取作品统计…</div>;
  const counts: Record<string, number> = {
    all: summary.total, reading: summary.reading, unread: summary.unread, completed: summary.completed,
  };
  return (
    <div className="folio-library-summary" role="group" aria-label="按阅读状态和收藏筛选">
      {READ_STATUS_OPTIONS.map(({ value, label }) => (
        <button type="button" key={value} aria-pressed={status === value} onClick={() => onStatus(value)}>
          {value === "all" ? "全部" : label} <NumberTicker value={counts[value]} />
        </button>
      ))}
      <button type="button" aria-pressed={favorite} onClick={() => onFavorite(!favorite)}>
        <Heart size={15} fill={favorite ? "currentColor" : "none"}/>收藏 <NumberTicker value={summary.favorites}/>
      </button>
      <small>占用 {formatBytes(summary.total_size_bytes)}</small>
    </div>
  );
}
