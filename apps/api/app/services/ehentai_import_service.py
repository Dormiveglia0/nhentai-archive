from __future__ import annotations

import json
import os
import shutil
import threading
import time
import zipfile
from pathlib import Path
from typing import Any

from app.config import Settings
from app.services import comicinfo
from app.services.archive_service import IMAGE_EXTENSIONS, ArchiveService, _natural_key
from app.services.dictionary_service import DictionaryService
from app.services.ehentai_client import EhentaiClient, parse_ehentai_tags
from app.services.ehentai_discover_service import EhentaiDiscoverService, _pretty_title
from app.services.job_service import ACTIVE_STATUSES, JobCancelled, JobService
from app.services.nhentai_client import NhentaiApiError
from app.services.qbittorrent_client import QBittorrentClient, QBittorrentError, join_host_path


HANDOFF_DIR_NAME = ".nh-eh-handoff"
QB_DONE_STATES = {"uploading", "stalledUP", "pausedUP", "stoppedUP", "queuedUP", "forcedUP", "checkingUP"}
QB_MOVING_STATES = {"moving", "checkingDL", "checkingResumeData", "allocating"}
QB_ERROR_STATES = {"error", "missingFiles"}
QB_PAUSED_STATES = {"pausedDL", "stoppedDL", "pausedUP", "stoppedUP"}


def _ehentai_language(tags: list[dict[str, Any]]) -> str | None:
    for tag in tags:
        if tag.get("type") == "language":
            name = str(tag.get("name") or "").strip().lower()
            if name and name not in {"translated", "rewrite", "text cleaned"}:
                return name
    return None


def _build_ehentai_comicinfo_xml(meta: dict[str, Any], tags: list[dict[str, Any]], page_count: int) -> str:
    english = str(meta.get("title") or f"Gallery {meta['gid']}")
    japanese = str(meta.get("title_jpn") or "").strip() or None
    pretty = _pretty_title(japanese or english)
    fields: dict[str, str] = {
        "Title": english,
        "PageCount": str(page_count),
        "Web": f"https://e-hentai.org/g/{int(meta['gid'])}/{str(meta.get('token') or '').strip().lower()}/",
    }
    if japanese:
        fields["AlternateSeries"] = japanese
    if pretty:
        fields["LocalizedSeries"] = pretty
    lang = _ehentai_language(tags)
    if lang:
        fields["LanguageISO"] = lang
    mapping = {
        "artist": "Writer",
        "group": "Publisher",
        "parody": "Series",
        "character": "Characters",
        "tag": "Tags",
    }
    for kind, xml_key in mapping.items():
        vals = list(dict.fromkeys(str(t.get("name") or "").strip() for t in tags if t.get("type") == kind and t.get("name")))
        if vals:
            fields[xml_key] = ", ".join(vals)
    posted = meta.get("posted")
    try:
        ts = int(posted or 0)
        if ts > 0:
            fields["Year"] = time.strftime("%Y", time.gmtime(ts))
    except (TypeError, ValueError):
        pass
    return comicinfo.to_xml(fields)


def _collect_handoff_files(root: Path) -> list[Path]:
    files: list[Path] = []
    if not root.exists():
        return files
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            if name.endswith(".!qB") or name.startswith("."):
                continue
            path = Path(dirpath) / name
            if path.is_file() and not path.is_symlink():
                files.append(path)
    return files


def _pack_source_to_cbz(
    source_root: Path,
    dest_cbz: Path,
    comic_info_xml: str,
    checkpoint=None,
) -> int:
    """Pack completed handoff folder or single ZIP/CBZ into a verified local CBZ with ComicInfo.xml."""
    files = _collect_handoff_files(source_root)
    if not files:
        raise ValueError("交接目录中未找到有效下载文件")

    zip_candidates = [p for p in files if p.suffix.lower() in {".cbz", ".zip"} and zipfile.is_zipfile(p)]
    image_files = [p for p in files if p.suffix.lower() in IMAGE_EXTENSIONS]

    if image_files:
        image_files.sort(key=lambda p: _natural_key(p.relative_to(source_root).as_posix()))
        with zipfile.ZipFile(dest_cbz, "w", compression=zipfile.ZIP_STORED) as archive:
            for idx, img_path in enumerate(image_files, start=1):
                if checkpoint:
                    checkpoint()
                suffix = img_path.suffix.lower() or ".jpg"
                arcname = f"{idx:04d}{suffix}"
                archive.write(img_path, arcname=arcname)
            archive.writestr("ComicInfo.xml", comic_info_xml)
        return len(image_files)

    if len(zip_candidates) == 1:
        src_zip = zip_candidates[0]
        with zipfile.ZipFile(src_zip) as zf:
            img_count = sum(
                1 for info in zf.infolist()
                if not info.is_dir() and Path(info.filename).suffix.lower() in IMAGE_EXTENSIONS
            )
        if img_count == 0:
            raise ValueError("下载的压缩包内不包含可识别的图片文件")
        comicinfo.reseal_cbz_to(src_zip, dest_cbz, comic_info_xml, keep_json=True, compress=False, checkpoint=checkpoint)
        return img_count

    if len(zip_candidates) > 1:
        # Pick the largest archive if multiple zips exist in torrent.
        src_zip = max(zip_candidates, key=lambda p: p.stat().st_size)
        with zipfile.ZipFile(src_zip) as zf:
            img_count = sum(
                1 for info in zf.infolist()
                if not info.is_dir() and Path(info.filename).suffix.lower() in IMAGE_EXTENSIONS
            )
        if img_count == 0:
            raise ValueError("下载的压缩包内不包含可识别的图片文件")
        comicinfo.reseal_cbz_to(src_zip, dest_cbz, comic_info_xml, keep_json=True, compress=False, checkpoint=checkpoint)
        return img_count

    exts = ", ".join(sorted({p.suffix.lower() or "(无后缀)" for p in files}))
    raise ValueError(f"下载内容未包含图片或 ZIP/CBZ 归档（检测到：{exts}）")


class EhentaiImportService:
    def __init__(
        self,
        settings: Settings,
        ehentai_client: EhentaiClient,
        ehentai_discover: EhentaiDiscoverService,
        qb_client: QBittorrentClient,
        jobs: JobService,
        archive: ArchiveService,
        dictionary: DictionaryService,
    ):
        self.settings = settings
        self.ehentai_client = ehentai_client
        self.ehentai_discover = ehentai_discover
        self.qb = qb_client
        self.jobs = jobs
        self.archive = archive
        self.dictionary = dictionary
        self._enqueue_lock = threading.Lock()
        self._worker_lock = threading.Lock()
        self._workers: dict[int, threading.Thread] = {}
        self._closing = threading.Event()

    def close(self) -> None:
        self._closing.set()

    def enqueue(
        self,
        gid: int,
        token: str,
        *,
        mode: str = "auto",
        torrent_hash: str | None = None,
        library_id: int | None = None,
    ) -> dict[str, Any]:
        clean_token = token.strip().lower()
        if not clean_token:
            raise ValueError("缺少 E-Hentai 作品 Token")
        if mode not in {"auto", "qbittorrent", "direct"}:
            raise ValueError("无效的下载模式，请选择 auto、qbittorrent 或 direct")

        with self._enqueue_lock:
            existing = self.archive.db.fetchone(
                "SELECT id FROM works WHERE ehentai_gid = ?", (gid,)
            )
            if existing:
                job = self.jobs.create(
                    "ehentai_import",
                    {
                        "remote": "ehentai",
                        "gallery_id": gid,
                        "remote_token": clean_token,
                        "work_id": int(existing["id"]),
                        "already_imported": True,
                    },
                )
                self.jobs.complete(job["id"])
                return self.jobs.get(job["id"])

            active = self._active_job(gid)
            if active:
                return active

            chosen_mode = mode
            if chosen_mode == "auto":
                chosen_mode = "qbittorrent" if self._qb_ready_for_download() else "direct"
            effective_library_id = library_id if library_id is not None else (
                self.qb.save_library_id if chosen_mode == "qbittorrent" else None
            )
            target_library, _root = self.archive.libraries.download_write_root(effective_library_id)
            if chosen_mode == "qbittorrent":
                self._validate_qb_config(int(target_library["id"]))

            target = {
                "remote": "ehentai",
                "gallery_id": gid,
                "remote_token": clean_token,
                "mode": chosen_mode,
                "torrent_hash": (torrent_hash or "").strip().lower() or None,
                "library_id": int(target_library["id"]),
                "library_name": target_library["name"],
            }
            job = self.jobs.create("ehentai_import", target)
            self._start_worker(job["id"])
            return job

    def _resolve_qb_save_paths(self, target_library_id: int | None = None) -> tuple[Path, str]:
        """Resolve (container_save_root, host_save_root) from selected media library + optional host mapping."""
        if self.qb.save_host_path:
            container_path = self.qb.save_container_path
            if self.qb.save_library_id:
                try:
                    lib = self.archive.libraries.get(self.qb.save_library_id)
                    if lib["enabled"] and not lib["read_only"]:
                        container_path = str(lib["root_path"])
                except (KeyError, ValueError):
                    pass
            if not container_path:
                _lib, root = self.archive.libraries.download_write_root(target_library_id)
                container_path = str(root)
            return Path(container_path), self.qb.save_host_path

        # Host path == container path: save directly into the target media library!
        _lib, root = self.archive.libraries.download_write_root(target_library_id or self.qb.save_library_id)
        return root, str(root)

    def _qb_ready_for_download(self) -> bool:
        return bool(
            self.qb.enabled
            and self.qb.url
            and self.qb.api_key
        )

    def _validate_qb_config(self, target_library_id: int | None = None) -> None:
        if not self.qb.enabled:
            raise ValueError("尚未启用 qBittorrent 集成，请在「设置 → 连接」中开启或改用内置直下")
        if not self.qb.url:
            raise ValueError("尚未配置 qBittorrent WebUI 地址")
        if not self.qb.api_key:
            raise ValueError("尚未配置 qBittorrent API Key")
        container_root, _host_root = self._resolve_qb_save_paths(target_library_id)
        ok, msg = self.qb.probe_save_dir(str(container_root))
        if not ok:
            raise ValueError(msg)

    def _active_job(self, gid: int) -> dict[str, Any] | None:
        placeholders = ",".join("?" for _ in ACTIVE_STATUSES)
        rows = self.jobs.db.fetchall(
            f"SELECT id, target_json FROM jobs WHERE type = 'ehentai_import' "
            f"AND status IN ({placeholders}) ORDER BY id DESC",
            sorted(ACTIVE_STATUSES),
        )
        for row in rows:
            try:
                target = json.loads(row.get("target_json") or "{}")
            except (json.JSONDecodeError, TypeError):
                continue
            if isinstance(target, dict) and target.get("gallery_id") == gid:
                return self.jobs.get(int(row["id"]))
        return None

    def retry_job(self, job_id: int) -> dict[str, Any]:
        existing = self.jobs.get(job_id)
        if existing["status"] != "failed" or existing["type"] != "ehentai_import":
            raise ValueError("仅失败的 E-Hentai 下载任务可以重试")
        job = self.jobs.retry(job_id)
        self._start_worker(job_id)
        return job

    def resume_job(self, job_id: int) -> dict[str, Any]:
        existing = self.jobs.get(job_id)
        if existing["status"] != "paused":
            return existing
        if existing["type"] != "ehentai_import":
            raise ValueError("无效的 E-Hentai 下载任务")
        job = self.jobs.resume(job_id)
        if not self._worker_alive(job_id):
            self._start_worker(job_id)
        return job

    def cancel_job(self, job_id: int) -> dict[str, Any]:
        job = self.jobs.cancel(job_id)
        if job["status"] == "cancelling" and not self._worker_alive(job_id):
            target = job.get("target") or {}
            self._cleanup_qb_and_handoff(
                job_id,
                target.get("qb_hash") or target.get("torrent_hash"),
                target.get("container_handoff_dir"),
            )
            self.jobs.mark_cancelled(job_id)
            return self.jobs.get(job_id)
        return job

    def _worker_alive(self, job_id: int) -> bool:
        with self._worker_lock:
            thread = self._workers.get(job_id)
            return bool(thread and thread.is_alive())

    def _start_worker(self, job_id: int) -> None:
        thread = threading.Thread(target=self._run_worker, args=(job_id,), daemon=True)
        with self._worker_lock:
            self._workers[job_id] = thread
        thread.start()

    def _run_worker(self, job_id: int) -> None:
        try:
            self._execute(job_id)
        finally:
            with self._worker_lock:
                if self._workers.get(job_id) is threading.current_thread():
                    self._workers.pop(job_id, None)

    def _execute(self, job_id: int) -> None:
        target = self.jobs.get(job_id)["target"]
        mode = target.get("mode") or "direct"
        if mode == "qbittorrent":
            self._run_qbittorrent_import(job_id)
        else:
            self._run_direct_import(job_id)

    def _run_qbittorrent_import(self, job_id: int) -> None:
        job = self.jobs.get(job_id)
        target = dict(job["target"])
        gid = int(target["gallery_id"])
        token = str(target["remote_token"])
        library_id = target.get("library_id")
        requested_hash = target.get("torrent_hash")

        qb_hash: str | None = None
        container_handoff_dir: Path | None = None
        local_cbz: Path | None = None

        try:
            self.jobs.checkpoint(job_id)
            self._validate_qb_config(library_id)
            self.archive.libraries.download_write_root(library_id)

            self.jobs.mark_running(job_id, "fetching_gallery", 1, 5, 3)
            meta = self.ehentai_client.gallery_metadata(gid, token)
            self.ehentai_discover.cache_gallery(meta)
            torrents = self.ehentai_client.gallery_torrents(gid, token)
            if not torrents:
                raise ValueError("该 E-Hentai 作品当前没有可用种子，请改用「内置直下」模式")

            chosen = None
            if requested_hash:
                chosen = next((t for t in torrents if t["hash"] == requested_hash), None)
            if chosen is None:
                chosen = torrents[0]
            qb_hash = str(chosen["hash"]).lower()

            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "qb_submitting", 0, 100, 6)
            self.jobs.log(job_id, "info", f"选用种子：{chosen['name']}（做种 {chosen.get('seeds', 0)}）")

            torrent_bytes: bytes | None = None
            if chosen.get("torrent_url"):
                try:
                    torrent_bytes = self.ehentai_client.download_torrent_file(chosen["torrent_url"])
                except NhentaiApiError as exc:
                    self.jobs.log(job_id, "warning", f".torrent 文件获取失败，回退磁力链接：{exc.message}")

            subdir = f"job-{job_id}-eh-{gid}"
            container_root, host_root = self._resolve_qb_save_paths(library_id)
            container_handoff_dir = container_root / HANDOFF_DIR_NAME / subdir
            container_handoff_dir.mkdir(parents=True, exist_ok=True)
            host_handoff_dir = join_host_path(host_root, HANDOFF_DIR_NAME, subdir)
            host_temp_dir = (
                join_host_path(self.qb.temp_path, f"nh-job-{job_id}")
                if self.qb.temp_path
                else None
            )

            self.jobs.merge_target(
                job_id,
                {
                    "qb_hash": qb_hash,
                    "torrent_name": chosen["name"],
                    "host_handoff_dir": host_handoff_dir,
                    "container_handoff_dir": str(container_handoff_dir),
                },
            )

            added_hash = self.qb.add_torrent(
                torrent_bytes=torrent_bytes,
                magnet_url=None if torrent_bytes else chosen.get("magnet_url"),
                save_path=host_handoff_dir,
                download_path=host_temp_dir,
                category=self.qb.category,
                tags=f"nh-archive,eh-{gid}",
            )
            if added_hash and added_hash != qb_hash:
                qb_hash = added_hash
                self.jobs.merge_target(job_id, {"qb_hash": qb_hash})
            self.jobs.log(
                job_id,
                "info",
                f"已推送到 qBittorrent；完成后将移入 {host_handoff_dir}"
                + (f"（下载暂存：{host_temp_dir}）" if host_temp_dir else ""),
            )

            # Poll qBittorrent until download + move into handoff dir finishes.
            qb_paused_by_us = False
            missing_polls = 0
            while True:
                if self._closing.is_set():
                    raise JobCancelled()
                state_row = self.jobs.get(job_id)
                if state_row["status"] in {"cancelling", "cancelled"}:
                    raise JobCancelled()
                if state_row["status"] == "paused":
                    if not qb_paused_by_us:
                        try:
                            self.qb.pause(qb_hash)
                            qb_paused_by_us = True
                        except QBittorrentError:
                            pass
                    time.sleep(1.0)
                    continue
                if qb_paused_by_us:
                    try:
                        self.qb.resume(qb_hash)
                        qb_paused_by_us = False
                    except QBittorrentError:
                        pass

                info = self.qb.torrent_info(qb_hash)
                if info is None:
                    missing_polls += 1
                    if missing_polls > 15:
                        raise QBittorrentError(404, "qBittorrent 中找不到该种子任务（可能已被手动删除）")
                    time.sleep(1.0)
                    continue
                missing_polls = 0
                qb_state = str(info.get("state") or "")
                progress = float(info.get("progress") or 0.0)
                completed_bytes = int(info.get("completed") or 0)
                total_bytes = int(info.get("size") or info.get("total_size") or 0)

                if qb_state in QB_ERROR_STATES:
                    raise QBittorrentError(502, f"qBittorrent 下载出错（状态：{qb_state}）")

                if qb_state == "metaDL":
                    self.jobs.update_progress(job_id, "running", "qb_metadata", 0, total_bytes, 8)
                elif qb_state in QB_MOVING_STATES:
                    self.jobs.update_progress(job_id, "running", "qb_moving", completed_bytes, total_bytes, 78)
                elif progress >= 0.9999 and qb_state in QB_DONE_STATES:
                    self.jobs.update_progress(job_id, "running", "qb_moving", total_bytes, total_bytes, 80)
                    break
                else:
                    pct = 10 + int(max(0.0, min(1.0, progress)) * 66)
                    self.jobs.update_progress(job_id, "running", "qb_downloading", completed_bytes, total_bytes, pct)

                time.sleep(2.0)

            # Wait for rclone/FUSE visibility & file size stability in container_handoff_dir.
            self.jobs.checkpoint(job_id)
            self._wait_handoff_ready(job_id, container_handoff_dir)

            # Package/validate into local /data/tmp CBZ (never write ZIP directly onto rclone!).
            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "packaging_cbz", 0, 0, 84)
            tags = parse_ehentai_tags(meta.get("tags") or [])
            page_count_hint = int(meta.get("filecount") or 0)
            local_cbz = self.settings.tmp_dir / f"eh-qb-{gid}-{job_id}.cbz"
            comic_xml = _build_ehentai_comicinfo_xml(meta, tags, page_count_hint)
            packed_pages = _pack_source_to_cbz(
                container_handoff_dir,
                local_cbz,
                comic_xml,
                checkpoint=lambda: self.jobs.checkpoint(job_id),
            )
            if packed_pages != page_count_hint:
                # Re-write ComicInfo with accurate packed page count if needed.
                fixed_cbz = self.settings.tmp_dir / f"eh-qb-{gid}-{job_id}-fixed.cbz"
                try:
                    comicinfo.reseal_cbz_to(
                        local_cbz,
                        fixed_cbz,
                        _build_ehentai_comicinfo_xml(meta, tags, packed_pages),
                        keep_json=True,
                        compress=False,
                    )
                    fixed_cbz.replace(local_cbz)
                finally:
                    fixed_cbz.unlink(missing_ok=True)

            # Publish into target media library (managed/local/mounted rclone) and bind metadata.
            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "ingesting", 0, 0, 92)
            work_id = self._ingest_and_bind(local_cbz, meta, tags, library_id, job_id)

            # Clean up qBittorrent torrent + files, handoff dir, and local temp CBZ.
            self.jobs.update_progress(job_id, "running", "cleaning_up", 0, 0, 97)
            self._cleanup_qb_and_handoff(job_id, qb_hash, container_handoff_dir)
            qb_hash = None
            container_handoff_dir = None

            self.jobs.merge_target(job_id, {"work_id": work_id, "page_count": packed_pages, "cleaned": True})
            self.jobs.complete(job_id)
            self.jobs.log(job_id, "info", f"E-Hentai #{gid} 已完成迁移入库（Work #{work_id}，{packed_pages} 页），所有临时与交接残留已清理。")
        except JobCancelled:
            self._cleanup_qb_and_handoff(job_id, qb_hash, container_handoff_dir)
            self.jobs.mark_cancelled(job_id)
        except (QBittorrentError, NhentaiApiError) as exc:
            self._cleanup_qb_and_handoff(job_id, qb_hash, container_handoff_dir)
            self.jobs.fail(job_id, str(exc), getattr(exc, "retry_after", None))
        except Exception as exc:
            self._cleanup_qb_and_handoff(job_id, qb_hash, container_handoff_dir)
            self.jobs.fail(job_id, str(exc))
        finally:
            if local_cbz is not None:
                local_cbz.unlink(missing_ok=True)

    def _wait_handoff_ready(self, job_id: int, handoff_dir: Path, timeout_seconds: float = 45.0) -> None:
        deadline = time.monotonic() + timeout_seconds
        last_signature: tuple[tuple[str, int], ...] | None = None
        stable_rounds = 0
        while time.monotonic() < deadline:
            self.jobs.checkpoint(job_id)
            try:
                os.listdir(handoff_dir)
            except OSError:
                pass
            files = _collect_handoff_files(handoff_dir)
            if files:
                sig = tuple(sorted((p.relative_to(handoff_dir).as_posix(), p.stat().st_size) for p in files if p.exists()))
                if sig and all(size > 0 for _, size in sig):
                    if sig == last_signature:
                        stable_rounds += 1
                        if stable_rounds >= 2:
                            return
                    else:
                        last_signature = sig
                        stable_rounds = 0
            time.sleep(1.0)
        if not _collect_handoff_files(handoff_dir):
            raise ValueError(
                f"qBittorrent 已完成下载，但目标媒体库目录 {handoff_dir} 未出现文件。"
                "如果 Docker 映射的容器路径与宿主机路径不同，请在「设置 → 连接 → qBittorrent」中补充「宿主机对应路径」。"
            )

    def _run_direct_import(self, job_id: int) -> None:
        target = self.jobs.get(job_id)["target"]
        gid = int(target["gallery_id"])
        token = str(target["remote_token"])
        library_id = target.get("library_id")

        stage_dir = self.settings.tmp_dir / f"eh-direct-{gid}-{job_id}"
        local_cbz = self.settings.tmp_dir / f"eh-direct-{gid}-{job_id}.cbz"
        try:
            self.jobs.checkpoint(job_id)
            self.archive.libraries.download_write_root(library_id)
            self.jobs.mark_running(job_id, "fetching_gallery", 1, 5, 4)

            meta = self.ehentai_client.gallery_metadata(gid, token)
            self.ehentai_discover.cache_gallery(meta)
            total_pages = int(meta.get("filecount") or 0)
            if total_pages <= 0:
                raise ValueError("该 E-Hentai 作品没有可下载页面")

            stage_dir.mkdir(parents=True, exist_ok=True)
            self.jobs.log(job_id, "info", f"开始内置限速直下 E-Hentai #{gid}（共 {total_pages} 页）")
            self.jobs.update_progress(job_id, "running", "downloading_pages", 0, total_pages, 6)

            for page_index in range(1, total_pages + 1):
                self.jobs.checkpoint(job_id)
                data, ext = self._download_single_page_with_retry(gid, token, page_index)
                (stage_dir / f"{page_index:04d}{ext}").write_bytes(data)
                pct = 6 + int((page_index / total_pages) * 76)
                self.jobs.update_progress(job_id, "running", "downloading_pages", page_index, total_pages, pct)

            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "packaging_cbz", total_pages, total_pages, 86)
            tags = parse_ehentai_tags(meta.get("tags") or [])
            comic_xml = _build_ehentai_comicinfo_xml(meta, tags, total_pages)
            packed_pages = _pack_source_to_cbz(
                stage_dir,
                local_cbz,
                comic_xml,
                checkpoint=lambda: self.jobs.checkpoint(job_id),
            )

            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "ingesting", packed_pages, total_pages, 93)
            work_id = self._ingest_and_bind(local_cbz, meta, tags, library_id, job_id)

            self.jobs.merge_target(job_id, {"work_id": work_id, "page_count": packed_pages, "cleaned": True})
            self.jobs.complete(job_id)
            self.jobs.log(job_id, "info", f"E-Hentai #{gid} 直下并迁移入库完成（Work #{work_id}，{packed_pages} 页），暂存目录已清理。")
        except JobCancelled:
            self.jobs.mark_cancelled(job_id)
        except NhentaiApiError as exc:
            self.jobs.fail(job_id, exc.message, exc.retry_after)
        except Exception as exc:
            self.jobs.fail(job_id, str(exc))
        finally:
            shutil.rmtree(stage_dir, ignore_errors=True)
            local_cbz.unlink(missing_ok=True)

    def _download_single_page_with_retry(self, gid: int, token: str, page_index: int) -> tuple[bytes, str]:
        last_exc: Exception | None = None
        for attempt in range(3):
            try:
                media_type, _cl, iterator = self.ehentai_client.open_page_image(gid, token, page_index, retry=attempt)
                body = b"".join(iterator)
                if not body:
                    raise NhentaiApiError(502, "remote_error", f"第 {page_index} 页返回空图片")
                ext = _ext_for_media_type(media_type)
                return body, ext
            except NhentaiApiError as exc:
                if exc.code == "quota_exceeded" or exc.status_code == 429:
                    raise
                last_exc = exc
                if attempt < 2:
                    time.sleep(1.5)
        raise last_exc or NhentaiApiError(502, "remote_error", f"第 {page_index} 页下载失败")

    def _ingest_and_bind(
        self,
        local_cbz: Path,
        meta: dict[str, Any],
        tags: list[dict[str, Any]],
        library_id: int | None,
        job_id: int,
    ) -> int:
        gid = int(meta["gid"])
        token = str(meta.get("token") or "").strip().lower()
        english = str(meta.get("title") or f"Gallery {gid}")
        japanese = str(meta.get("title_jpn") or "").strip() or None
        pretty = _pretty_title(japanese or english)
        language = _ehentai_language(tags)

        work_id = self.archive.ingest_cbz(
            local_cbz,
            source="ehentai",
            title=english,
            remote_gallery_id=None,
            metadata={
                "remote": "ehentai",
                "title_japanese": japanese,
                "pretty_title": pretty,
            },
            library_id=library_id,
            checkpoint=lambda: self.jobs.checkpoint(job_id),
            filename_marker=f"eh-{gid}",
        )
        with self.archive.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                """
                UPDATE works
                SET remote = 'ehentai',
                    ehentai_gid = ?,
                    ehentai_token = ?,
                    language = COALESCE(language, ?),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (gid, token, language, work_id),
            )
            self.dictionary.sync_ehentai_work_tags(work_id, tags, conn)
            values = {
                "title": english,
                "title_japanese": japanese,
                "pretty_title": pretty,
                "language": language,
            }
            for kind in ("artist", "group", "parody", "character", "tag"):
                values["tags" if kind == "tag" else kind] = ", ".join(
                    str(tag.get("name") or "").strip() for tag in tags if tag.get("type") == kind and tag.get("name")
                ) or None
            for field, value in values.items():
                if value:
                    conn.execute(
                        """
                        INSERT INTO work_metadata(work_id, field, value, source) VALUES (?, ?, ?, 'remote')
                        ON CONFLICT(work_id, field) DO UPDATE SET
                          value = CASE WHEN work_metadata.source IN ('manual', 'current') THEN work_metadata.value ELSE excluded.value END,
                          source = CASE WHEN work_metadata.source IN ('manual', 'current') THEN work_metadata.source ELSE 'remote' END,
                          updated_at = CURRENT_TIMESTAMP
                        """,
                        (work_id, field, value),
                    )
        return work_id

    def _cleanup_qb_and_handoff(
        self,
        job_id: int,
        qb_hash: str | None,
        container_handoff_dir: Path | str | None,
    ) -> None:
        if qb_hash:
            try:
                self.qb.delete(qb_hash, delete_files=True)
                self.jobs.log(job_id, "info", f"已从 qBittorrent 移除种子 {qb_hash[:10]}… 并删除源下载文件")
            except Exception as exc:
                self.jobs.log(job_id, "warning", f"移除 qBittorrent 种子时出现提示：{exc}")
        if container_handoff_dir:
            path = Path(container_handoff_dir)
            try:
                # Give qBittorrent a brief moment if deleteFiles is still unlinking on FUSE.
                if path.exists():
                    time.sleep(0.5)
                    shutil.rmtree(path, ignore_errors=True)
                parent = path.parent
                if parent.name == HANDOFF_DIR_NAME and parent.exists() and not any(parent.iterdir()):
                    parent.rmdir()
            except OSError:
                pass


def _ext_for_media_type(media_type: str) -> str:
    mt = (media_type or "").lower()
    if "png" in mt:
        return ".png"
    if "webp" in mt:
        return ".webp"
    if "gif" in mt:
        return ".gif"
    return ".jpg"
