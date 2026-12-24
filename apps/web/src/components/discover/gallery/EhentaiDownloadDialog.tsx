import { AlertTriangle, Check, Download, HardDrive, LoaderCircle, Magnet, Settings, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { api, type EhentaiTorrent, type MediaLibrary } from "../../../lib/api";
import { formatBytes } from "../../../lib/format";
import { pageHref } from "../../../lib/navigation";
import { useNativeDialog } from "../../../lib/useNativeDialog";
import "./EhentaiDownloadDialog.css";

type Props = {
  gid: number;
  token: string;
  title: string;
  pageCount: number;
  onQueued: (message: string) => void;
  onClose: () => void;
};

export function EhentaiDownloadDialog({ gid, token, title, pageCount, onQueued, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qbReady, setQbReady] = useState(false);
  const [torrents, setTorrents] = useState<EhentaiTorrent[]>([]);
  const [libraries, setLibraries] = useState<MediaLibrary[]>([]);
  const [libraryId, setLibraryId] = useState<number | null>(null);
  const [mode, setMode] = useState<"qbittorrent" | "direct">("direct");
  const [selectedHash, setSelectedHash] = useState<string>("");

  const dismiss = useNativeDialog(dialogRef, onClose, true, submitting);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.ehentaiGalleryTorrents(gid, token).catch(() => ({ gid, token, qbittorrent_ready: false, default_library_id: null, result: [] as EhentaiTorrent[] })),
      api.mediaLibraries().catch(() => null),
    ])
      .then(([torrentPayload, libsPayload]) => {
        if (!alive) return;
        const list = torrentPayload.result ?? [];
        setTorrents(list);
        setQbReady(Boolean(torrentPayload.qbittorrent_ready));
        if (list.length > 0) setSelectedHash(list[0].hash);
        setMode(torrentPayload.qbittorrent_ready && list.length > 0 ? "qbittorrent" : "direct");
        if (libsPayload) {
          const writable = libsPayload.result.filter((lib) => lib.enabled && !lib.read_only);
          setLibraries(writable);
          const defId = torrentPayload.default_library_id ?? libsPayload.default_download_library_id;
          const initial = writable.find((lib) => lib.id === defId)?.id ?? writable[0]?.id ?? null;
          setLibraryId(initial);
        }
      })
      .catch((exc) => {
        if (alive) setError(exc instanceof Error ? exc.message : String(exc));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [gid, token]);

  async function submit() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const job = await api.importEhentaiGallery(gid, token, {
        mode,
        torrent_hash: mode === "qbittorrent" ? selectedHash || null : null,
        library_id: libraryId,
      });
      const label = mode === "qbittorrent" ? "qBittorrent 种子下载" : "内置限速直下";
      onQueued(`已创建 E-Hentai 下载任务 #${job.id}（${label}），完成后将自动迁移入库并清理残留。`);
      dismiss();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = !loading && !submitting && (mode === "direct" || (qbReady && torrents.length > 0 && Boolean(selectedHash)));

  return createPortal(
    <dialog ref={dialogRef} className="folio-eh-download-dialog" aria-label="下载 E-Hentai 作品">
      <header className="folio-eh-download-head">
        <div>
          <h3>下载并迁移入库</h3>
          <p title={title}>{title} · {pageCount} 页</p>
        </div>
        <button type="button" aria-label="关闭下载弹窗" disabled={submitting} onClick={dismiss}>
          <X size={18} />
        </button>
      </header>

      <div className="folio-eh-download-body">
        <div className="folio-eh-download-modes" role="radiogroup" aria-label="选择下载方式">
          <button
            type="button"
            className={mode === "qbittorrent" ? "is-active" : undefined}
            aria-pressed={mode === "qbittorrent"}
            onClick={() => setMode("qbittorrent")}
          >
            <Magnet size={16} />
            <span>
              <strong>qBittorrent 种子下载</strong>
              <small>不消耗图片配额 · 下载完成后自动写入目标媒体库并清理残留</small>
            </span>
          </button>
          <button
            type="button"
            className={mode === "direct" ? "is-active" : undefined}
            aria-pressed={mode === "direct"}
            onClick={() => setMode("direct")}
          >
            <Download size={16} />
            <span>
              <strong>内置限速直下</strong>
              <small>无需外部配置 · 容器内暂存打包 CBZ 后迁移至媒体库</small>
            </span>
          </button>
        </div>

        <label className="folio-eh-download-lib">
          <span><HardDrive size={14} />目标媒体库</span>
          <select
            value={libraryId ?? ""}
            disabled={loading || submitting || !libraries.length}
            onChange={(event) => setLibraryId(Number(event.target.value) || null)}
          >
            {libraries.map((lib) => (
              <option key={lib.id} value={lib.id}>
                {lib.name}（{lib.kind === "mounted" ? "挂载/rclone" : lib.kind === "local" ? "本地目录" : "受管库"} · {lib.root_path}）
              </option>
            ))}
          </select>
        </label>

        {loading ? (
          <div className="folio-eh-download-loading" role="status">
            <LoaderCircle className="folio-gallery-spinner" size={16} />
            <span>正在读取可用种子与媒体库…</span>
          </div>
        ) : mode === "qbittorrent" ? (
          <div className="folio-eh-torrent-section">
            {!qbReady ? (
              <div className="folio-eh-download-notice">
                <AlertTriangle size={16} />
                <div>
                  <strong>尚未启用或完成 qBittorrent 配置</strong>
                  <p>请在「设置 → 连接」填写 qBittorrent WebUI 地址与 API Key，或直接切换到「内置限速直下」。</p>
                  <a href={pageHref({ name: "settings" }) + "?section=connection"} onClick={dismiss}>
                    <Settings size={14} />前往配置 qBittorrent
                  </a>
                </div>
              </div>
            ) : null}

            {torrents.length ? (
              <div className="folio-eh-torrent-list" role="radiogroup" aria-label="选择种子">
                {torrents.map((torrent) => (
                  <button
                    key={torrent.hash}
                    type="button"
                    className={selectedHash === torrent.hash ? "is-selected" : undefined}
                    aria-pressed={selectedHash === torrent.hash}
                    onClick={() => setSelectedHash(torrent.hash)}
                  >
                    <span className="folio-eh-torrent-copy">
                      <strong title={torrent.name}>{torrent.name}</strong>
                      <small>
                        {torrent.size_text || (torrent.size_bytes ? formatBytes(torrent.size_bytes) : "未知大小")}
                        {" · "}做种 {torrent.seeds} · 下载中 {torrent.peers} · 完成 {torrent.downloads}
                        {torrent.posted ? ` · ${torrent.posted}` : ""}
                      </small>
                    </span>
                    <span className="folio-eh-torrent-check" aria-hidden="true">
                      {selectedHash === torrent.hash ? <Check size={15} /> : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="folio-eh-download-empty">该作品目前没有可用种子，建议使用「内置限速直下」。</p>
            )}
          </div>
        ) : (
          <p className="folio-eh-download-direct-note">
            将在容器本地临时目录逐页限速下载共 {pageCount} 页并生成包含 ComicInfo 的 CBZ，然后一次性顺序写入所选媒体库（兼容 rclone 挂载），最后自动清理全部本地临时文件并绑定 E-Hentai 元数据。
          </p>
        )}

        {error ? (
          <p className="folio-eh-download-error" role="alert">
            <AlertTriangle size={15} /><span>{error}</span>
          </p>
        ) : null}
      </div>

      <footer className="folio-eh-download-foot">
        <button type="button" onClick={dismiss} disabled={submitting}>取消</button>
        <button type="button" className="is-primary" disabled={!canSubmit} onClick={() => void submit()}>
          {submitting ? <LoaderCircle className="folio-gallery-spinner" size={15} /> : <Download size={15} />}
          <span>{submitting ? "正在提交…" : mode === "qbittorrent" ? "推送至 qBittorrent 并自动入库" : "开始内置下载并入库"}</span>
        </button>
      </footer>
    </dialog>,
    document.querySelector(".folio") ?? document.body,
  );
}
