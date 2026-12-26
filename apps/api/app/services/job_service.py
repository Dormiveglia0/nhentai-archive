from __future__ import annotations

import json
import time
from typing import Any

from app.database import Database


class JobCancelled(Exception):
    pass


class JobActive(Exception):
    """Raised when an in-flight job is targeted by a history-only operation."""


ACTIVE_STATUSES = frozenset({"queued", "running", "paused", "cancelling"})


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value)
    return None


class JobService:
    def __init__(self, db: Database):
        self.db = db

    def create(self, job_type: str, target: dict[str, Any]) -> dict[str, Any]:
        with self.db.connect() as conn:
            cursor = conn.execute(
                """
                INSERT INTO jobs (type, status, stage, target_json)
                VALUES (?, 'queued', 'queued', ?)
                """,
                (job_type, json.dumps(target, ensure_ascii=False)),
            )
            job_id = int(cursor.lastrowid)
            self._log_with_conn(conn, job_id, "info", "任务已创建")
        return self.get(job_id)

    def get(self, job_id: int) -> dict[str, Any]:
        row = self.db.fetchone("SELECT * FROM jobs WHERE id = ?", (job_id,))
        if not row:
            raise ValueError(f"Job {job_id} does not exist")
        return self._map(row)

    def list(self) -> list[dict[str, Any]]:
        rows = self.db.fetchall("SELECT * FROM jobs ORDER BY updated_at DESC LIMIT 100")
        jobs = [self._map(row, include_meta=False) for row in rows]
        work_ids = sorted({value for job in jobs if (value := _as_int(job["target"].get("work_id"))) is not None})
        nh_gallery_ids = sorted({
            value
            for job in jobs
            if job["target"].get("remote") != "ehentai"
            and (value := _as_int(job["target"].get("gallery_id"))) is not None
        })
        eh_gallery_ids = sorted({
            value
            for job in jobs
            if job["target"].get("remote") == "ehentai"
            and (value := _as_int(job["target"].get("gallery_id"))) is not None
        })
        works: dict[int, dict[str, Any]] = {}
        galleries: dict[int, dict[str, Any]] = {}
        eh_galleries: dict[int, dict[str, Any]] = {}
        if work_ids:
            placeholders = ",".join("?" for _ in work_ids)
            works = {
                int(row["id"]): row
                for row in self.db.fetchall(
                    f"SELECT id, title, pretty_title, page_count, cover_path FROM works WHERE id IN ({placeholders})",
                    work_ids,
                )
            }
        if nh_gallery_ids:
            placeholders = ",".join("?" for _ in nh_gallery_ids)
            galleries = {
                int(row["gallery_id"]): row
                for row in self.db.fetchall(
                    f"SELECT gallery_id, payload_json FROM remote_galleries WHERE gallery_id IN ({placeholders})",
                    nh_gallery_ids,
                )
            }
        if eh_gallery_ids:
            placeholders = ",".join("?" for _ in eh_gallery_ids)
            eh_galleries = {
                int(row["gid"]): row
                for row in self.db.fetchall(
                    f"SELECT gid, payload_json FROM ehentai_galleries WHERE gid IN ({placeholders})",
                    eh_gallery_ids,
                )
            }
        for job in jobs:
            job["meta"] = self._resolve_meta(job["target"], works, galleries, eh_galleries)
        return jobs

    def recover_interrupted(self) -> int:
        """Turn process-owned in-flight jobs into retryable terminal records on startup."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, status FROM jobs WHERE status IN ('queued', 'running', 'cancelling')"
            ).fetchall()
            for row in rows:
                job_id = int(row["id"])
                if row["status"] == "cancelling":
                    conn.execute(
                        "UPDATE jobs SET status='cancelled', stage='cancelled', error=NULL, "
                        "retry_after=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        (job_id,),
                    )
                    self._log_with_conn(conn, job_id, "info", "应用重启，任务取消已完成")
                else:
                    message = "应用重启导致任务中断，可从任务中心重试。"
                    conn.execute(
                        "UPDATE jobs SET status='failed', stage='failed', error=?, "
                        "retry_after=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        (message, job_id),
                    )
                    self._log_with_conn(conn, job_id, "error", message)
        return len(rows)

    def mark_running(
        self, job_id: int, stage: str, current: int = 0, total: int = 0, percent: int | None = None
    ) -> None:
        self.update_progress(job_id, "running", stage, current, total, percent)

    def update_progress(
        self,
        job_id: int,
        status: str,
        stage: str,
        current: int,
        total: int,
        percent: int | None = None,
    ) -> None:
        current_job = self.checkpoint(job_id)
        percent = max(0, min(100, percent if percent is not None else round((current / total) * 100) if total else 0))
        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE jobs
                SET status = ?, stage = ?, progress_current = ?, progress_total = ?,
                    progress_percent = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status IN ('queued', 'running')
                """,
                (status, stage, current, total, percent, job_id),
            )
            if updated.rowcount and current_job["stage"] != stage:
                self._log_with_conn(conn, job_id, "info", f"进入阶段: {stage}")

    def complete(self, job_id: int, target_update: dict[str, Any] | None = None) -> None:
        while True:
            job = self.checkpoint(job_id)
            if job["status"] == "completed" and not target_update:
                return
            if job["status"] not in {"queued", "running", "completed"}:
                raise ValueError("仅运行中的任务可以完成")
            target = job["target"] | (target_update or {})
            with self.db.connect() as conn:
                updated = conn.execute(
                    """
                    UPDATE jobs
                    SET status = 'completed', stage = 'completed', progress_current = 1,
                        progress_total = 1, progress_percent = 100, target_json = ?,
                        error = NULL, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND status IN ('queued', 'running', 'completed')
                    """,
                    (json.dumps(target, ensure_ascii=False), job_id),
                )
                if updated.rowcount:
                    if job["status"] != "completed":
                        self._log_with_conn(conn, job_id, "info", "任务已完成")
                    return

    def fail(self, job_id: int, message: str, retry_after: int | None = None) -> None:
        if self.get(job_id)["status"] in {"cancelled", "cancelling"}:
            return
        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE jobs
                SET status = 'failed', stage = 'failed', error = ?, retry_after = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status NOT IN ('cancelled', 'cancelling')
                """,
                (message, retry_after, job_id),
            )
            if updated.rowcount:
                self._log_with_conn(conn, job_id, "error", message)

    def retry(self, job_id: int) -> dict[str, Any]:
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'queued', stage = 'queued', error = NULL, retry_after = NULL,
                    progress_current = 0, progress_total = 0, progress_percent = 0,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (job_id,),
            )
            self._log_with_conn(conn, job_id, "info", "任务已重新加入队列")
        return self.get(job_id)

    def pause(self, job_id: int) -> dict[str, Any]:
        job = self.get(job_id)
        if job["status"] == "paused":
            return job
        if job["status"] not in {"queued", "running"}:
            return job
        target = job["target"] | {"_paused_from": job["status"]}
        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE jobs
                SET status = 'paused', target_json = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status IN ('queued', 'running')
                """,
                (json.dumps(target, ensure_ascii=False), job_id),
            )
            if updated.rowcount:
                self._log_with_conn(conn, job_id, "info", "任务已暂停")
        return self.get(job_id)

    def resume(self, job_id: int) -> dict[str, Any]:
        job = self.get(job_id)
        if job["status"] != "paused":
            return job
        target = job["target"]
        next_status = target.pop("_paused_from", "running")
        if next_status not in {"queued", "running"}:
            next_status = "running"
        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE jobs
                SET status = ?, target_json = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status = 'paused'
                """,
                (next_status, json.dumps(target, ensure_ascii=False), job_id),
            )
            if updated.rowcount:
                self._log_with_conn(conn, job_id, "info", "任务已恢复")
        return self.get(job_id)

    def cancel(self, job_id: int) -> dict[str, Any]:
        job = self.get(job_id)
        if job["status"] in {"completed", "failed", "cancelled", "cancelling"}:
            return job
        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE jobs
                SET status = 'cancelling', stage = 'cancelling', error = NULL,
                    retry_after = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status IN ('queued', 'running', 'paused')
                """,
                (job_id,),
            )
            if updated.rowcount:
                self._log_with_conn(conn, job_id, "info", "任务已取消")
        return self.get(job_id)

    def mark_cancelled(self, job_id: int) -> None:
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'cancelled', stage = 'cancelled', error = NULL,
                    retry_after = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (job_id,),
            )

    def delete(self, job_id: int) -> dict[str, Any]:
        job = self.get(job_id)
        if job["status"] in ACTIVE_STATUSES:
            raise JobActive("仅可删除已结束的任务，请先取消进行中的任务")
        with self.db.connect() as conn:
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
        return {"deleted": job_id}

    def clear_finished(self) -> dict[str, Any]:
        with self.db.connect() as conn:
            cursor = conn.execute(
                "DELETE FROM jobs WHERE status IN ('completed', 'failed', 'cancelled')"
            )
            deleted = cursor.rowcount
        return {"deleted": deleted}

    def checkpoint(self, job_id: int) -> dict[str, Any]:
        while True:
            job = self.get(job_id)
            if job["status"] in {"cancelled", "cancelling"}:
                raise JobCancelled(f"Job {job_id} cancelled")
            if job["status"] != "paused":
                return job
            time.sleep(0.2)

    def logs(self, job_id: int) -> dict[str, Any]:
        self.get(job_id)
        rows = self.db.fetchall(
            "SELECT * FROM job_logs WHERE job_id = ? ORDER BY id ASC",
            (job_id,),
        )
        return {"result": [self._map_log(row) for row in rows]}

    def log(self, job_id: int, level: str, message: str) -> None:
        with self.db.connect() as conn:
            self._log_with_conn(conn, job_id, level, message)

    def merge_target(self, job_id: int, patch: dict[str, Any]) -> None:
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT target_json FROM jobs WHERE id = ?", (job_id,)).fetchone()
            if not row:
                return
            try:
                current = json.loads(row["target_json"] or "{}")
            except (json.JSONDecodeError, TypeError):
                current = {}
            if not isinstance(current, dict):
                current = {}
            merged = current | patch
            conn.execute(
                "UPDATE jobs SET target_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (json.dumps(merged, ensure_ascii=False), job_id),
            )

    def _log_with_conn(self, conn, job_id: int, level: str, message: str) -> None:
        conn.execute(
            "INSERT INTO job_logs (job_id, level, message) VALUES (?, ?, ?)",
            (job_id, level, message),
        )

    def _map(self, row: dict[str, Any], include_meta: bool = True) -> dict[str, Any]:
        try:
            target = json.loads(row["target_json"] or "{}")
        except (json.JSONDecodeError, TypeError):
            target = {}
        if not isinstance(target, dict):
            target = {}
        return {
            "id": row["id"],
            "type": row["type"],
            "status": row["status"],
            "stage": row["stage"],
            "progress": {
                "current": row["progress_current"],
                "total": row["progress_total"],
                "percent": row["progress_percent"],
            },
            "target": target,
            "meta": self._resolve_meta(target) if include_meta else None,
            "error": row["error"],
            "retry_after": row["retry_after"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def _resolve_meta(
        self,
        target: dict[str, Any],
        works: dict[int, dict[str, Any]] | None = None,
        galleries: dict[int, dict[str, Any]] | None = None,
        eh_galleries: dict[int, dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        """Attach real cover/title metadata from local tables only (no network).

        Imported works expose a local cover; in-flight jobs reuse the cached
        gallery payload so the row can still show a real title and page count.
        """
        work_id = _as_int(target.get("work_id"))
        if work_id is not None:
            work = works.get(work_id) if works is not None else self.db.fetchone(
                "SELECT title, pretty_title, page_count, cover_path FROM works WHERE id = ?", (work_id,)
            )
            if work:
                return {
                    "title": work["pretty_title"] or work["title"],
                    "page_count": work["page_count"],
                    "cover_url": f"/api/works/{work_id}/cover" if work["cover_path"] else None,
                }

        gallery_id = _as_int(target.get("gallery_id"))
        if gallery_id is not None and target.get("remote") == "ehentai":
            cached_eh = (
                eh_galleries.get(gallery_id)
                if eh_galleries is not None
                else self.db.fetchone(
                    "SELECT payload_json FROM ehentai_galleries WHERE gid = ?", (gallery_id,)
                )
            )
            if cached_eh:
                try:
                    payload = json.loads(cached_eh["payload_json"] or "{}")
                except (json.JSONDecodeError, TypeError):
                    payload = {}
                if isinstance(payload, dict):
                    from app.services.ehentai_client import EhentaiClient
                    thumb = payload.get("thumb")
                    return {
                        "title": payload.get("title_jpn") or payload.get("title") or None,
                        "page_count": _as_int(payload.get("filecount")),
                        "cover_url": EhentaiClient.media_proxy_url(thumb) if isinstance(thumb, str) else None,
                    }
        if gallery_id is not None:
            cached = galleries.get(gallery_id) if galleries is not None else self.db.fetchone(
                "SELECT payload_json FROM remote_galleries WHERE gallery_id = ?", (gallery_id,)
            )
            if cached:
                try:
                    payload = json.loads(cached["payload_json"] or "{}")
                except (json.JSONDecodeError, TypeError):
                    payload = {}
                if not isinstance(payload, dict):
                    payload = {}
                title = payload.get("title") or {}
                if isinstance(title, dict):
                    title = title.get("pretty") or title.get("english") or title.get("japanese")
                return {
                    "title": title or None,
                    "page_count": payload.get("num_pages"),
                    "cover_url": None,
                }

        return None

    def _map_log(self, row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "job_id": row["job_id"],
            "level": row["level"],
            "message": row["message"],
            "created_at": row["created_at"],
        }
