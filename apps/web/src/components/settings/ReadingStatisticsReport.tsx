import { ArrowUpRight, History, Tags, Users } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type CSSProperties, useState } from "react";

import type { ReadingSessionRank, ReadingStatistics, ReadingTagRank, ReadingWorkRank } from "../../lib/api";
import { parseUtcTimestamp } from "../../lib/format";
import { SlidingIndicator, duration, ease, stagger, usePrefersReducedMotion } from "../../lib/motion";
import { libraryTagHref, pageHref } from "../../lib/navigation";
import { AmbientCover } from "../folio/ui/AmbientCover";

const PERIODS = [7, 30, 90, 365];
const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const SESSION_DATE_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

type Props = {
  blurCovers: boolean;
  statistics: ReadingStatistics | null;
  loading: boolean;
  error: string | null;
  periodDays: number;
  onPeriodDays: (days: number) => void;
};

type CssVars = CSSProperties & Record<`--${string}`, string | number>;

export function ReadingStatisticsReport({ blurCovers, statistics, loading, error, periodDays, onPeriodDays }: Props) {
  const overview = statistics?.overview;
  const period = statistics?.period;
  const change = period?.seconds_change_percent;
  const [mode, setMode] = useState<"activity" | "weekdays" | "hours">("activity");
  const summary = [
    ["阅读次数", overview?.sessions, "次"],
    ["读过作品", overview?.works_read, "部"],
    ["活跃天数", overview?.active_days, "天"],
    ["连续阅读", overview?.current_streak_days, "天"],
  ] as const;

  return (
    <section className="folio-reading-atlas" aria-label="阅读统计与作品报表" aria-busy={loading}>
      <header className="report-header">
        <h2>阅读图谱</h2>
        <div className="folio-reading-period report-switch" aria-label="统计周期">
          {PERIODS.map(days => (
            <button key={days} type="button" aria-pressed={days === periodDays} onClick={() => onPeriodDays(days)}>
              {days === periodDays && <SlidingIndicator layoutId="folio-reading-period" />}
              {days === 365 ? "1 年" : days + " 天"}
            </button>
          ))}
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="folio-reading-pulse">
        <div className="folio-reading-pulse-total">
          <span>{period ? formatShortDate(period.start_date) + " — " + formatShortDate(period.end_date) : "最近 " + periodDays + " 天"} · 阅读时长</span>
          <strong>{overview ? formatDuration(overview.total_seconds) : "—"}</strong>
          <small>{change != null ? "较上期 " + (change > 0 ? "+" : "") + change + "%" : period ? "上期无阅读记录" : "—"}</small>
        </div>
        <dl>{summary.map(([label, value, unit]) => (
          <div key={label}><dt>{label}</dt><dd>{value ?? "—"}<small>{unit}</small></dd></div>
        ))}</dl>
      </div>
      <header className="report-header">
        <h3>阅读节奏</h3>
        <div className="report-switch" aria-label="阅读分布">
          {(["activity", "weekdays", "hours"] as const).map((key, i) => (
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
              {key === mode && <SlidingIndicator layoutId="report-mode" />}
              {["每日", "星期", "时段"][i]}
            </button>
          ))}
        </div>
      </header>
      <ReadingChart key={mode + periodDays} statistics={statistics} mode={mode} loading={loading} />
      {overview && <div className="report-notes">
        <span>平均每次 {formatDuration(overview.average_session_seconds)}</span>
        <span>最长一次 {formatDuration(overview.longest_session_seconds)}</span>
        <span>{overview.tracking_since && "自 " + formatDate(overview.tracking_since) + " 起，"}累计阅读 {overview.all_time_works_read} 部 · {formatDuration(overview.all_time_seconds)}</span>
      </div>}
      <div className="folio-reading-deep-dive">
        <WorkRanking blurCovers={blurCovers} statistics={statistics} />
        <RecentSessions sessions={statistics?.recent_sessions ?? []} />
      </div>
    </section>
  );
}

type ChartPoint = { label: string; seconds: number; sessions: number; works?: number };

function ReadingChart({ statistics, mode, loading }: {
  statistics: ReadingStatistics | null;
  mode: "activity" | "weekdays" | "hours";
  loading: boolean;
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  if (!statistics) return <div className="report-placeholder">{loading ? "正在读取阅读记录…" : "暂无可用数据"}</div>;
  const points: ChartPoint[] = mode === "activity"
    ? statistics.activity.map(day => ({ ...day, label: formatShortDate(day.date) }))
    : mode === "weekdays"
      ? statistics.weekdays.map(day => ({ ...day, label: WEEKDAYS[day.weekday] }))
      : statistics.hours.map(hour => ({ ...hour, label: String(hour.hour).padStart(2, "0") + ":00" }));
  const peak = points.reduce((best, item, i) => item.seconds >= points[best].seconds ? i : best, 0);
  const max = points[peak]?.seconds ?? 0;
  const index = cursor ?? peak;
  const selected = points[index];
  if (!selected) return <div className="report-placeholder">暂无阅读记录</div>;
  const info = [selected.label, formatDuration(selected.seconds), selected.sessions + " 次", selected.works != null ? selected.works + " 部" : ""].filter(Boolean).join(" · ");
  const ticks = points.length === 7 ? [0, 1, 2, 3, 4, 5, 6]
    : mode === "hours" ? [0, 6, 12, 18, 23]
    : [0, 1, 2, 3, 4].map(i => Math.round(i * (points.length - 1) / 4));
  function locate(element: HTMLElement, x: number) {
    const rect = element.getBoundingClientRect();
    setCursor(Math.max(0, Math.min(points.length - 1, Math.floor((x - rect.left) / rect.width * points.length))));
  }
  return (
    <div className="report-chart">
      <div className="report-readout">
        <span>{cursor === null && !max && !statistics.overview.sessions ? "这段时间还没有阅读记录" : (cursor === null && max ? "峰值　" : "") + info}</span>
        {cursor !== null && <button type="button" onClick={() => setCursor(null)}>重置</button>}
      </div>
      <div className="report-plot">
        {max > 0 && <div className="report-scale" aria-hidden="true">
          <span>{formatDuration(max)}</span>
          <span>{max >= 2 ? formatDuration(max / 2) : ""}</span>
          <span>0</span>
        </div>}
        <div className="folio-reading-calendar-grid" role="slider" tabIndex={0} aria-label="查看阅读时长"
          aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={index} aria-valuetext={info}
          onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); locate(e.currentTarget, e.clientX); }}
          onPointerMove={e => { if (e.pointerType === "mouse" || e.buttons) locate(e.currentTarget, e.clientX); }}
          onKeyDown={e => {
            const target: Record<string, number> = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: points.length - 1 };
            if (e.key === "Escape") setCursor(null);
            if (Object.prototype.hasOwnProperty.call(target, e.key)) {
              e.preventDefault();
              setCursor(Math.max(0, Math.min(points.length - 1, target[e.key])));
            }
          }}>
          {points.map((point, i) => (
            <i key={point.label} data-empty={point.seconds === 0} className={index === i && (max || cursor !== null) ? "is-selected" : ""}
              style={{ "--height": point.seconds ? (point.seconds / max * 100) + "%" : "0%" } as CssVars} />
          ))}
        </div>
        <div className={points.length === 7 ? "report-axis is-week" : "report-axis"}>{ticks.map(i => (
          <span key={i} style={{ left: ((i + 0.5) / points.length * 100) + "%" }}>{points[i].label}</span>
        ))}</div>
      </div>
    </div>
  );
}

export function CollectionStatistics({ statistics, loading }: { statistics: ReadingStatistics | null; loading: boolean }) {
  return (
    <section className="folio-collection-map" aria-label="本地作品组成" aria-busy={loading}>
      <div>
        <DistributionRanking kind="artist" rows={statistics?.top_authors ?? []} loading={loading} />
        <DistributionRanking kind="tag" rows={statistics?.top_tags ?? []} loading={loading} />
      </div>
    </section>
  );
}

function WorkRanking({ blurCovers, statistics }: { blurCovers: boolean; statistics: ReadingStatistics | null }) {
  const reduceMotion = usePrefersReducedMotion();
  const [mode, setMode] = useState<"time" | "sessions">("time");
  const rows = mode === "time" ? statistics?.top_by_time ?? [] : statistics?.top_by_sessions ?? [];

  return (
    <section className="folio-reading-work-ranking">
      <header>
        <span><strong>作品深读榜</strong></span>
        <div className="report-switch" aria-label="作品排行口径">
          <button type="button" aria-pressed={mode === "time"} className={`folio-slide-choice${mode === "time" ? " is-active" : ""}`} onClick={() => setMode("time")}>{mode === "time" ? <SlidingIndicator layoutId="reading-rank-mode" /> : null}按时长</button>
          <button type="button" aria-pressed={mode === "sessions"} className={`folio-slide-choice${mode === "sessions" ? " is-active" : ""}`} onClick={() => setMode("sessions")}>{mode === "sessions" ? <SlidingIndicator layoutId="reading-rank-mode" /> : null}按次数</button>
        </div>
      </header>
      {rows.length ? (
        <AnimatePresence mode="popLayout" initial={false}>
          <m.ol
            key={mode}
            initial={{ opacity: 0, y: reduceMotion ? 0 : 7 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : -5 }}
            transition={{ duration: reduceMotion ? 0 : duration.base, ease: ease.standard }}
          >
            {rows.slice(0, 6).map((row, index) => <WorkRankRow blurCovers={blurCovers} key={`${row.source}-${row.id}`} row={row} index={index} mode={mode} />)}
          </m.ol>
        </AnimatePresence>
      ) : <p className="folio-reading-empty">完成一次阅读后，这里才会出现排行。</p>}
    </section>
  );
}

function readingEntryHref(entry: { source: "local" | "remote" | "ehentai"; work_id?: number | null; remote_gallery_id?: number | null; remote_token?: string | null; id: number }) {
  if (entry.work_id != null) return pageHref({ name: "reader", workId: entry.work_id });
  const galleryId = entry.remote_gallery_id ?? entry.id;
  if (entry.source === "ehentai") {
    return entry.remote_token
      ? pageHref({ name: "readerRemote", galleryId, remote: "ehentai", token: entry.remote_token })
      : pageHref({ name: "history" });
  }
  return pageHref({ name: "readerRemote", galleryId, remote: "nhentai" });
}

function WorkRankRow({ blurCovers, row, index, mode }: { blurCovers: boolean; row: ReadingWorkRank; index: number; mode: "time" | "sessions" }) {
  const title = row.title_japanese || row.pretty_title || row.title;
  const href = readingEntryHref(row);
  return (
    <li className={index === 0 ? "is-leader" : ""}>
      <a href={href}>
        <em>{String(index + 1).padStart(2, "0")}</em>
        {row.work_id != null && row.cover_path ? <AmbientCover privateBlur={blurCovers} className="folio-reading-rank-cover" src={`/api/works/${row.work_id}/cover?w=240`} alt="" loading="lazy" /> : <span className="folio-reading-rank-cover" />}
        <span><strong>{title}</strong><small>{mode === "time" ? row.reading_sessions + " 次阅读" : formatDuration(row.reading_seconds)}</small></span>
        <b>{mode === "time" ? formatDuration(row.reading_seconds) : `${row.reading_sessions} 次`}</b>
        <ArrowUpRight size={14} />
      </a>
    </li>
  );
}

function RecentSessions({ sessions }: { sessions: ReadingSessionRank[] }) {
  return (
    <section className="folio-reading-recent">
      <header><span><strong>最近足迹</strong></span><a href={pageHref({ name: "history" })}>完整历史 <History size={13} /></a></header>
      {sessions.length ? (
        <ol>
          {sessions.slice(0, 6).map((session) => (
            <li key={`${session.source}-${session.id}`}>
              <time>{formatTimestamp(session.started_at)}</time>
              <i />
              <a href={readingEntryHref(session)}>
                <strong>{session.title_japanese || session.pretty_title || session.title}</strong>
                <small>{formatDuration(session.duration_seconds)} · 停在第 {session.last_page_index} 页</small>
              </a>
            </li>
          ))}
        </ol>
      ) : <p className="folio-reading-empty">这个周期还没有阅读足迹。</p>}
    </section>
  );
}

function DistributionRanking({ kind, rows, loading }: { kind: "artist" | "tag"; rows: ReadingTagRank[]; loading: boolean }) {
  const reduceMotion = usePrefersReducedMotion();
  const maxCount = Math.max(1, ...rows.map((row) => row.work_count));
  const Icon = kind === "artist" ? Users : Tags;
  const title = kind === "artist" ? "作者作品分布" : "作品 Tag 占比";

  return (
    <section className="folio-reading-distribution">
      <header><span><Icon size={15} />{title}</span><small>{kind === "tag" ? "一部作品可含多个 Tag" : "按作品数量排列"}</small></header>
      {rows.length ? (
        <ol>
          {rows.map((row, index) => (
            <li key={`${kind}-${row.id ?? row.display}`} style={{ "--rank-width": `${(row.work_count / maxCount) * 100}%` } as CssVars}>
              <m.i initial={{ scaleX: reduceMotion ? 1 : 0 }} animate={{ scaleX: 1 }} transition={{ delay: reduceMotion ? 0 : index * stagger.base, duration: reduceMotion ? 0 : duration.slow, ease: ease.standard }} />
              <em>{String(index + 1).padStart(2, "0")}</em>
              <a href={libraryTagHref({ id: row.id, type: kind, display: row.display })}>{row.display}</a>
              <span><strong>{row.work_count}</strong> 部</span>
              <small>{row.share_percent}%</small>
            </li>
          ))}
        </ol>
      ) : <p className="folio-reading-empty">{loading ? "正在读取本地作品…" : `本地作品还没有可统计的${kind === "artist" ? "作者" : "作品 Tag"}。`}</p>}
    </section>
  );
}

function formatDuration(seconds: number) {
  const wholeSeconds = Math.max(0, Math.round(seconds));
  if (wholeSeconds < 60) return `${wholeSeconds} 秒`;
  const totalMinutes = Math.round(wholeSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} 分钟`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
}

function formatDate(value: string) {
  return value.slice(0, 10);
}

function formatShortDate(value: string) {
  return value.slice(5).replace("-", "/");
}

function formatTimestamp(value: string) {
  const date = parseUtcTimestamp(value);
  if (!date) return value.slice(5, 16);
  return SESSION_DATE_FORMAT.format(date);
}
