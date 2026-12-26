from __future__ import annotations

import io
import json
import os
import shutil
import sqlite3
import threading
import time
import zipfile
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
from PIL import Image

from app.config import Settings
from app.services import comicinfo
from app.services.archive_service import IMAGE_EXTENSIONS, ArchiveService, _natural_key
from app.services.dictionary_service import DictionaryService
from app.services.ehentai_client import EhentaiClient, parse_ehentai_tags
from app.services.ehentai_discover_service import EhentaiDiscoverService, _pretty_title
from app.services.job_service import ACTIVE_STATUSES, JobCancelled, JobService
from app.services.nhentai_client import NhentaiApiError


MAX_PAGE_BYTES = 32 * 1024**2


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


def _pack_stage_to_cbz(
    stage_dir: Path,
    dest_cbz: Path,
    comic_info_xml: str,
    checkpoint=None,
) -> int:
    image_files: list[Path] = []
    if stage_dir.exists():
        for dirpath, _dirnames, filenames in os.walk(stage_dir):
            for name in filenames:
                if name.startswith("."):
                    continue
                path = Path(dirpath) / name
                if path.is_file() and not path.is_symlink() and path.suffix.lower() in IMAGE_EXTENSIONS:
                    image_files.append(path)
    if not image_files:
        raise ValueError("下载目录中未找到有效图片文件")
    image_files.sort(key=lambda p: _natural_key(p.relative_to(stage_dir).as_posix()))
    with zipfile.ZipFile(dest_cbz, "w", compression=zipfile.ZIP_STORED) as archive:
        for idx, img_path in enumerate(image_files, start=1):
            if checkpoint:
                checkpoint()
            suffix = img_path.suffix.lower() or ".jpg"
            archive.write(img_path, arcname=f"{idx:04d}{suffix}")
        archive.writestr("ComicInfo.xml", comic_info_xml)
    return len(image_files)


class EhentaiImportService:
    def __init__(
        self,
        settings: Settings,
        ehentai_client: EhentaiClient,
        ehentai_discover: EhentaiDiscoverService,
        jobs: JobService,
        archive: ArchiveService,
        dictionary: DictionaryService,
    ):
        self.settings = settings
        self.ehentai_client = ehentai_client
        self.ehentai_discover = ehentai_discover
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
        library_id: int | None = None,
    ) -> dict[str, Any]:
        clean_token = token.strip().lower()
        if not clean_token:
            raise ValueError("缺少 E-Hentai 作品 Token")

        with self._enqueue_lock:
            existing = self.archive.db.fetchone(
                "SELECT id FROM works WHERE ehentai_gid = ?",
                (gid,),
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

            target_library, _root = self.archive.libraries.download_write_root(library_id)
            target = {
                "remote": "ehentai",
                "gallery_id": gid,
                "remote_token": clean_token,
                "library_id": int(target_library["id"]),
                "library_name": target_library["name"],
            }
            job = self.jobs.create("ehentai_import", target)
            self._start_worker(job["id"])
            return job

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
        with self._enqueue_lock:
            existing = self.jobs.get(job_id)
            if existing["status"] != "failed" or existing["type"] != "ehentai_import":
                raise ValueError("仅失败的 E-Hentai 下载任务可以重试")
            target = existing.get("target") or {}
            gid = target.get("gallery_id")
            if isinstance(gid, int) and gid > 0:
                bound = self.archive.db.fetchone(
                    "SELECT id FROM works WHERE ehentai_gid = ?",
                    (gid,),
                )
                if bound:
                    raise ValueError("该 E-Hentai 作品已在本地库中，无需重复下载")
                active = self._active_job(gid)
                if active and int(active["id"]) != int(job_id):
                    raise ValueError(f"该作品已有进行中的下载任务（#{active['id']}）")
            job = self.jobs.retry(job_id)
            self._start_worker(job_id)
            return job

    def resume_job(self, job_id: int) -> dict[str, Any]:
        with self._enqueue_lock:
            existing = self.jobs.get(job_id)
            if existing["status"] != "paused":
                return existing
            if existing["type"] != "ehentai_import":
                raise ValueError("无效的 E-Hentai 下载任务")
            job = self.jobs.resume(job_id)
            self._ensure_worker(job_id)
            return job

    def cancel_job(self, job_id: int) -> dict[str, Any]:
        job = self.jobs.cancel(job_id)
        if job["status"] == "cancelling" and not self._worker_alive(job_id):
            self.jobs.mark_cancelled(job_id)
            return self.jobs.get(job_id)
        return job

    def _worker_alive(self, job_id: int) -> bool:
        with self._worker_lock:
            thread = self._workers.get(job_id)
            return bool(thread and thread.is_alive())

    def _start_worker(self, job_id: int) -> None:
        self._ensure_worker(job_id)

    def _ensure_worker(self, job_id: int) -> None:
        with self._worker_lock:
            existing = self._workers.get(job_id)
            if existing and existing.is_alive():
                return
            thread = threading.Thread(target=self._run_worker, args=(job_id,), daemon=True)
            self._workers[job_id] = thread
        thread.start()

    def _run_worker(self, job_id: int) -> None:
        try:
            self._run_direct_import(job_id)
        finally:
            with self._worker_lock:
                if self._workers.get(job_id) is threading.current_thread():
                    self._workers.pop(job_id, None)

    def _run_direct_import(self, job_id: int) -> None:
        target = self.jobs.get(job_id)["target"]
        gid = int(target["gallery_id"])
        token = str(target["remote_token"])
        library_id = target.get("library_id")

        stage_dir = self.settings.tmp_dir / f"eh-direct-{gid}-{job_id}-{uuid4().hex[:6]}"
        local_cbz = stage_dir.with_suffix(".cbz")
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
            self.jobs.log(job_id, "info", f"开始限速直下 E-Hentai #{gid}（共 {total_pages} 页）")
            self.jobs.update_progress(job_id, "running", "downloading_pages", 0, total_pages, 6)

            for page_index in range(1, total_pages + 1):
                if self._closing.is_set():
                    raise JobCancelled()
                self.jobs.checkpoint(job_id)
                data, ext = self._download_single_page_with_retry(gid, token, page_index)
                (stage_dir / f"{page_index:04d}{ext}").write_bytes(data)
                pct = 6 + int((page_index / total_pages) * 76)
                self.jobs.update_progress(job_id, "running", "downloading_pages", page_index, total_pages, pct)

            self.jobs.checkpoint(job_id)
            self.jobs.update_progress(job_id, "running", "packaging_cbz", total_pages, total_pages, 86)
            tags = parse_ehentai_tags(meta.get("tags") or [])
            comic_xml = _build_ehentai_comicinfo_xml(meta, tags, total_pages)
            packed_pages = _pack_stage_to_cbz(
                stage_dir,
                local_cbz,
                comic_xml,
                checkpoint=lambda: self.jobs.checkpoint(job_id),
            )

            self.jobs.checkpoint(job_id)
            if packed_pages != total_pages:
                raise ValueError(f"打包页数不符：应为 {total_pages} 页，实际 {packed_pages} 页")
            self.jobs.update_progress(job_id, "running", "ingesting", packed_pages, total_pages, 93)
            work_id = self._ingest_and_bind(local_cbz, meta, tags, library_id, job_id)

            target_update = {"work_id": work_id, "page_count": packed_pages, "cleaned": True}
            try:
                self.jobs.complete(job_id, target_update=target_update)
            except JobCancelled:
                # Work was already committed on disk and in DB before late cancellation arrived;
                # preserve work_id in target and complete cleanly instead of leaving an orphaned work.
                self.jobs.merge_target(job_id, target_update)
                with self.archive.db.connect() as conn:
                    conn.execute(
                        """
                        UPDATE jobs
                        SET status = 'completed', stage = 'completed', progress_current = 1,
                            progress_total = 1, progress_percent = 100, error = NULL,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                        """,
                        (job_id,),
                    )
            self.jobs.log(job_id, "info", f"E-Hentai #{gid} 下载并迁移入库完成（Work #{work_id}，{packed_pages} 页），暂存目录已清理。")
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
        for attempt in range(3):
            try:
                _, _, iterator = self.ehentai_client.open_page_image(gid, token, page_index, retry=attempt)
                buffer = io.BytesIO()
                try:
                    for chunk in iterator:
                        if buffer.tell() + len(chunk) > MAX_PAGE_BYTES:
                            raise ValueError(f"第 {page_index} 页超过单页大小限制（32 MiB）")
                        buffer.write(chunk)
                finally:
                    if hasattr(iterator, "close"):
                        iterator.close()
                body = buffer.getvalue()
                return body, _verified_extension(body, page_index)
            except (NhentaiApiError, httpx.HTTPError, OSError) as exc:
                if attempt == 2:
                    raise
                if isinstance(exc, NhentaiApiError) and (exc.code == "quota_exceeded" or exc.status_code == 429):
                    raise
                if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429:
                    raise
                time.sleep(1.5)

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

        existing = self.archive.db.fetchone(
            "SELECT id FROM works WHERE ehentai_gid = ?",
            (gid,),
        )
        if existing:
            raise ValueError(f"该 E-Hentai 作品已关联本地作品 #{int(existing['id'])}，无需重复入库")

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
        try:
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
        except sqlite3.IntegrityError as exc:
            self._cleanup_orphan_work(work_id)
            raise ValueError("该 E-Hentai 作品已由其他任务关联到本地库，已清理重复文件") from exc
        return work_id

    def _cleanup_orphan_work(self, work_id: int) -> None:
        files = self.archive.db.fetchall("SELECT path FROM work_files WHERE work_id = ?", (work_id,))
        work = self.archive.db.fetchone("SELECT cover_path FROM works WHERE id = ?", (work_id,))
        with self.archive.db.connect() as conn:
            conn.execute("DELETE FROM library_items WHERE work_id = ?", (work_id,))
            conn.execute("DELETE FROM work_files WHERE work_id = ?", (work_id,))
            conn.execute("DELETE FROM work_tags WHERE work_id = ?", (work_id,))
            conn.execute("DELETE FROM work_metadata WHERE work_id = ?", (work_id,))
            conn.execute("DELETE FROM works WHERE id = ?", (work_id,))
        for row in files:
            path = Path(str(row["path"]))
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        if work and work.get("cover_path"):
            self.archive.clear_unused_covers([str(work["cover_path"])])


def _verified_extension(body: bytes, page_index: int) -> str:
    extensions = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp", "GIF": ".gif"}
    try:
        with Image.open(io.BytesIO(body)) as image:
            ext = extensions.get(image.format)
            image.verify()
        if not ext:
            raise ValueError("不支持的图片格式")
        # Some decoders (notably JPEG) only detect truncation while decoding.
        with Image.open(io.BytesIO(body)) as image:
            image.load()
        return ext
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        raise NhentaiApiError(502, "invalid_image", f"第 {page_index} 页返回无效图片") from exc
