import type { Job } from "./api";
import { formatBytes, parseUtcTimestamp } from "./format";

export type JobStatusFilter = "all" | Job["status"];

export const STATUS_TABS: Array<{ key: JobStatusFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "running", label: "正在运行" },
  { key: "paused", label: "已暂停" },
  { key: "queued", label: "等待中" },
  { key: "cancelling", label: "取消中" },
  { key: "failed", label: "失败" },
  { key: "completed", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

export function statusLabel(status: Job["status"]) {
  const labels: Record<Job["status"], string> = {
    queued: "等待中",
    running: "正在运行",
    paused: "已暂停",
    cancelling: "取消中",
    completed: "已完成",
    failed: "失败",
    cancelled: "已取消",
  };
  return labels[status] ?? status;
}

export function jobTypeLabel(type: string) {
  const labels: Record<string, string> = {
    remote_import: "远端下载",
    ehentai_import: "E-Hentai 下载",
    bulk_export: "批量导出",
    library_scan: "扫描库",
    archive_cache: "阅读缓存",
    library_migration: "媒体库迁移",
    reader_verify: "阅读源核验",
    metadata_scrape: "元数据刮削",
  };
  return labels[type] ?? type;
}

export function jobTypeDescription(type: string) {
  const labels: Record<string, string> = {
    remote_import: "从远端存储下载并解析入库",
    ehentai_import: "下载 E-Hentai 作品、打包 CBZ 并迁移至媒体库，自动清理残留",
    bulk_export: "打包多部作品为可下载合集（临时产物·下载即删）",
    library_scan: "扫描目录变化并更新作品索引",
    archive_cache: "下载作品归档以供本地阅读",
    library_migration: "校验并归并本地导入文件，保留作品记录",
    reader_verify: "逐页比较本地与远端作品",
    metadata_scrape: "核对封面与作品信息，刮削并绑定可靠匹配",
  };
  return labels[type] ?? "任务";
}

export function statusTone(status: Job["status"]): "ok" | "warn" | "bad" | "muted" {
  if (status === "running") return "ok";
  if (status === "queued" || status === "paused" || status === "cancelling") return "warn";
  if (status === "failed") return "bad";
  return "muted";
}

export function stageLabel(stage: string) {
  const labels: Record<string, string> = {
    queued: "等待中",
    fetching_gallery: "获取作品信息",
    requesting_download_url: "请求下载地址",
    downloading_cbz: "下载 CBZ",
    downloading_pages: "逐页下载",
    qb_submitting: "推送至 qBittorrent",
    qb_metadata: "等待种子元数据",
    qb_downloading: "qBittorrent 下载中",
    qb_moving: "等待移入交接目录",
    packaging_cbz: "校验与打包 CBZ",
    cleaning_up: "清理临时与残留",
    caching_archive: "缓存归档",
    verifying_archive: "校验归档",
    scanning: "扫描目录",
    indexing_archive: "解析入库",
    packaging: "打包合集",
    ingesting: "入库中",
    migrating: "迁移文件",
    verifying_pages: "逐页核验",
    matching_metadata: "匹配与核对作品",
    matching_images: "搜图核对作品",
    remote_cooldown: "等待远端冷却",
    completed: "已完成",
    failed: "失败",
    cancelling: "取消中",
    cancelled: "已取消",
  };
  return labels[stage] ?? stage;
}

export function targetLabel(job: Job) {
  if (job.target.replacement) return `远端替代 · Gallery ${numberTarget(job, "gallery_id") ?? ""}`;
  if (job.type === "metadata_scrape") {
    return `已绑定 ${numberTarget(job, "updated") ?? 0} · 待确认 ${numberTarget(job, "review") ?? 0} · 已处理 ${numberTarget(job, "cursor") ?? 0}/${Array.isArray(job.target.work_ids) ? job.target.work_ids.length : 0}`;
  }
  if (job.type === "library_migration") {
    return `${numberTarget(job, "migrated") ?? 0} / ${Array.isArray(job.target.plan) ? job.target.plan.filter(item => item && typeof item === "object" && "status" in item && item.status !== "skipped").length : 0} 部 · ${job.target.move ? "移动" : "复制"}`;
  }
  if (job.type === "bulk_export") {
    const total = numberTarget(job, "total") ?? 0;
    const packaged = numberTarget(job, "packaged") ?? 0;
    return job.status === "completed" ? `已打包 ${packaged} 部` : `${packaged}/${total} 部`;
  }
  if (job.type === "library_scan") {
    const total = numberTarget(job, "total") ?? 0;
    const ingested = numberTarget(job, "ingested") ?? 0;
    return job.status === "completed" ? `已入库 ${ingested} 个` : `${ingested}/${total} 个`;
  }
  if (job.type === "ehentai_import") {
    const gid = numberTarget(job, "gallery_id");
    const workId = numberTarget(job, "work_id");
    const mode = job.target.mode === "qbittorrent" ? "qBittorrent" : "内置直下";
    if (gid && workId && job.target.already_imported) return `EH #${gid} · 已入库 Work ${workId}`;
    if (gid && workId) return `EH #${gid} · ${mode} · Work ${workId}`;
    if (gid) return `EH #${gid} · ${mode}`;
  }
  const galleryId = numberTarget(job, "gallery_id");
  const workId = numberTarget(job, "work_id");
  const alreadyImported = Boolean(job.target.already_imported);
  if (galleryId && workId && alreadyImported) return `Gallery ID ${galleryId} · 已入库 Work ${workId}`;
  if (galleryId) return `Gallery ID ${galleryId}`;
  if (workId) return `Work ${workId}`;
  return jobTypeLabel(job.type);
}

export function canRetry(job: Job) {
  if (job.status !== "failed") return false;
  if (job.type === "bulk_export") return true;
  if (["library_scan", "archive_cache", "library_migration", "reader_verify", "metadata_scrape", "ehentai_import"].includes(job.type)) return true;
  return job.type === "remote_import" && Boolean(numberTarget(job, "gallery_id"));
}

export function bulkExportExpired(job: Job): boolean {
  const expiresAt = job.target.expires_at;
  if (typeof expiresAt !== "string" || !expiresAt) return false;
  const date = new Date(expiresAt);
  return !Number.isNaN(date.getTime()) && date.getTime() <= Date.now();
}

export function canDownloadBulkExport(job: Job): boolean {
  return (
    job.type === "bulk_export" &&
    job.status === "completed" &&
    !job.target.downloaded &&
    !bulkExportExpired(job)
  );
}

export function bulkExportSkipped(job: Job): Array<{ work_id: number; reason: string }> {
  const skipped = job.target.skipped;
  if (!Array.isArray(skipped)) return [];
  return skipped.filter((item): item is { work_id: number; reason: string } => "work_id" in item);
}

export function libraryScanSkipped(job: Job): Array<{ path: string; reason: string }> {
  const skipped = job.target.skipped;
  if (!Array.isArray(skipped)) return [];
  return skipped.filter((item): item is { path: string; reason: string } => "path" in item);
}

export function canPause(job: Job) {
  return job.status === "queued" || job.status === "running";
}

export function canResume(job: Job) {
  return job.status === "paused";
}

export function canCancel(job: Job) {
  return job.status === "queued" || job.status === "running" || job.status === "paused";
}

export function canDelete(job: Job) {
  return job.status === "completed" || job.status === "failed" || job.status === "cancelled";
}

export function numberTarget(job: Job, key: string) {
  const raw = job.target[key];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function formatTime(value?: string | null) {
  if (!value) return "未知";
  const date = parseUtcTimestamp(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDurationHint(job: Job) {
  if (job.retry_after && job.status === "failed") return `约 ${job.retry_after} 秒后可重试`;
  if (job.stage === "downloading_cbz" || job.stage === "qb_downloading" || job.stage === "qb_moving" || job.stage === "caching_archive" || job.stage === "verifying_archive") {
    const bytes = job.progress.total > 0
      ? `${formatBytes(job.progress.current)} / ${formatBytes(job.progress.total)}`
      : `已下载 ${formatBytes(job.progress.current)}`;
    return job.meta?.page_count ? `${bytes} · ${job.meta.page_count} 页` : bytes;
  }
  if (job.progress.total > 0) return `${job.progress.current} / ${job.progress.total}`;
  return statusLabel(job.status);
}

export function isToday(value?: string | null) {
  const date = parseUtcTimestamp(value);
  if (!date) return false;
  const today = new Date();
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
}
