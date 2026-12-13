import { AlertTriangle, Archive, ArrowUpRight, HardDrive, Recycle, Tags } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api, type FileOverview, type LibrarySummary, type ReadingStatistics } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { CollectionStatistics, ReadingStatisticsReport } from "./ReadingStatisticsReport";
import "./Statistics.css";

type Metric = {
  label: string;
  value: number | null;
  icon: typeof Tags;
  format?: (value: number) => string;
  warn?: boolean;
  href: string;
};

export function DataSection({ blurCovers }: { blurCovers: boolean }) {
  const [library, setLibrary] = useState<LibrarySummary | null>(null);
  const [files, setFiles] = useState<FileOverview | null>(null);
  const [statistics, setStatistics] = useState<ReadingStatistics | null>(null);
  const [statisticsDays, setStatisticsDays] = useState(30);
  const [statisticsLoading, setStatisticsLoading] = useState(true);
  const [statisticsError, setStatisticsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);
  const statisticsRequestRef = useRef(0);

  useEffect(() => {
    let alive = true;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    Promise.all([api.librarySummary(), api.filesOverview()])
      .then(([libraryPayload, filePayload]) => {
        if (!alive || requestId !== requestRef.current) return;
        setLibrary(libraryPayload);
        setFiles(filePayload);
      })
      .catch((exc: Error) => {
        if (alive && requestId === requestRef.current) setError(exc.message);
      })
      .finally(() => {
        if (alive && requestId === requestRef.current) setLoading(false);
      });
    return () => {
      alive = false;
      requestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const requestId = ++statisticsRequestRef.current;
    setStatisticsLoading(true);
    setStatisticsError(null);
    api.libraryStatistics(statisticsDays)
      .then((payload) => {
        if (alive && requestId === statisticsRequestRef.current) setStatistics(payload);
      })
      .catch((exc: Error) => {
        if (alive && requestId === statisticsRequestRef.current) setStatisticsError(exc.message);
      })
      .finally(() => {
        if (alive && requestId === statisticsRequestRef.current) setStatisticsLoading(false);
      });
    return () => {
      alive = false;
      if (requestId === statisticsRequestRef.current) statisticsRequestRef.current += 1;
    };
  }, [statisticsDays]);

  const maintenanceMetrics: Metric[] = [
    { label: "待补标签", value: library?.untagged ?? null, icon: Tags, warn: Boolean(library?.untagged), href: "#governance" },
    { label: "缺失源文件", value: files?.missing_source ?? null, icon: HardDrive, warn: Boolean(files?.missing_source), href: "#files?view=files&status=missing_source" },
    {
      label: "可清理文件",
      value: files ? files.orphan_count + files.stale_count : null,
      icon: Archive,
      warn: Boolean(files?.orphan_count || files?.stale_count),
      href: "#files?view=files",
    },
    {
      label: "可回收空间",
      value: files?.reclaimable_bytes ?? null,
      icon: Recycle,
      format: formatBytes,
      warn: Boolean(files?.reclaimable_bytes),
      href: "#files?view=files",
    },
  ];
  return (
    <section className="folio-settings-section report" aria-label="阅读和馆藏统计" aria-busy={loading || statisticsLoading}>
      {error ? (
        <div className="folio-settings-fetch-error" role="alert">
          <AlertTriangle size={18} />
          <span><strong>无法读取作品概览</strong><small>{error}</small></span>
        </div>
      ) : null}

      <ReadingStatisticsReport
        blurCovers={blurCovers}
        statistics={statistics?.period_days === statisticsDays ? statistics : null}
        loading={statisticsLoading}
        error={statisticsError}
        periodDays={statisticsDays}
        onPeriodDays={setStatisticsDays}
      />


      <section className="report-library">
        <header className="report-header">
          <h2>馆藏概览</h2>
          <a href="#library">我的库 <ArrowUpRight size={15} /></a>
        </header>
        {library && <>
          <p><strong>{library.total.toLocaleString()}</strong> 部作品　{library.total_pages.toLocaleString()} 页　{formatBytes(library.total_size_bytes)}</p>
          <div className="report-breakdown">
            <div>
              <Breakdown title="阅读状态" rows={[
                { label: "已读", count: library.completed, status: "completed" },
                { label: "阅读中", count: library.reading, status: "reading" },
                { label: "未读", count: library.unread, status: "unread" },
              ]} />
              <Breakdown title="入库来源" rows={[
                { label: "远端入库", count: library.sources.remote },
                { label: "本地导入", count: library.sources.local },
              ]} />
            </div>
            <LanguageDistribution languages={library.languages} />
          </div>
        </>}
        <CollectionStatistics statistics={statistics} loading={statisticsLoading} />
      </section>

      <section className="report-maintenance">
        <h2>馆藏维护</h2>
        {maintenanceMetrics.map(({ label, icon: Icon, href, warn, value, format }) => (
          <a key={label} href={href}>
            <Icon size={16} />{label}
            <strong className={warn ? "has-issues" : ""}>{value === null ? "—" : format ? format(value) : value}</strong>
            <ArrowUpRight size={15} />
          </a>
        ))}
      </section>
    </section>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { label: string; count: number; status?: string }[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <section className="report-ratio">
      <h3>{title}</h3>
      <div aria-hidden="true">{rows.map(row => <i key={row.label} style={{ flexGrow: row.count }} />)}</div>
      <ul>{rows.map(row => (
        <li key={row.label}>{row.status
          ? <a href={"#library?read_status=" + row.status}>{row.label} {row.count}</a>
          : <span>{row.label} {row.count} · {total ? Math.round(row.count / total * 100) : 0}%</span>}
        </li>
      ))}</ul>
    </section>
  );
}

function LanguageDistribution({ languages }: { languages: LibrarySummary["languages"] }) {
  const total = languages.reduce((sum, language) => sum + language.count, 0);
  return (
    <section className="folio-settings-language-map">
      <h3>语言分布</h3>
      {languages.slice(0, 10).map(language => {
        const share = total ? language.count / total * 100 : 0;
        return <article key={language.value}>
          <span>{language.label}</span>
          <i><b style={{ width: share + "%" }} /></i>
          <span>{language.count} 部</span>
          <small>{Math.round(share)}%</small>
        </article>;
      })}
      {!total && <p className="folio-reading-empty">暂无语言标注</p>}
    </section>
  );
}
