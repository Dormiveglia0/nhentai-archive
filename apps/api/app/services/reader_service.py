from __future__ import annotations

import json
from typing import Any

from app.database import Database


class ReaderService:
    def __init__(self, db: Database, cache=None):
        self.db = db
        self.cache = cache

    def get_state(self, work_id: int) -> dict[str, Any]:
        state = self.db.fetchone("SELECT * FROM reader_progress WHERE work_id = ?", (work_id,))
        if state:
            state["completed"] = bool(state["completed"])
            return state

        work = self.db.fetchone("SELECT page_count FROM works WHERE id = ?", (work_id,))
        page_count = int(work["page_count"]) if work else 0
        return {
            "work_id": work_id,
            "page_index": 1 if page_count else 0,
            "page_count": page_count,
            "progress_percent": 0,
            "completed": False,
            "last_read_at": None,
        }

    def update_state(self, work_id: int, page_index: int, completed: bool = False, cache_lease: str | None = None,
                     source_revision: str | None = None) -> dict[str, Any]:
        if cache_lease and source_revision:
            raise ValueError("不能同时指定缓存和直接阅读版本")
        work = self.db.fetchone("SELECT page_count FROM works WHERE id = ?", (work_id,))
        if not work:
            raise ValueError(f"Work {work_id} does not exist")
        page_count = int(work["page_count"])
        snapshot = None
        if cache_lease:
            from app.services.archive_manifest import unpack_manifest
            snapshot = self.cache.touch_lease(work_id, cache_lease) if self.cache else None
            if not snapshot:
                raise ValueError("阅读缓存不可用")
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            work = conn.execute("SELECT page_count FROM works WHERE id = ?", (work_id,)).fetchone()
            if not work:
                raise ValueError(f"Work {work_id} does not exist")
            page_count = int(work["page_count"])
            if snapshot and (len(unpack_manifest(snapshot["manifest"])) != page_count or not self.cache.is_current(snapshot)):
                return self.get_state(work_id)
            if source_revision:
                if not self.cache:
                    raise ValueError("阅读源不可用")
                self.cache.direct_source(work_id, source_revision)
            bounded_page = max(1, min(page_index, page_count)) if page_count else 0
            progress_percent = round((bounded_page / page_count) * 100) if page_count else 0
            is_completed = completed or (page_count > 0 and bounded_page >= page_count)
            conn.execute(
                """
                INSERT INTO reader_progress (
                  work_id, page_index, page_count, progress_percent, completed, last_read_at
                )
                VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(work_id) DO UPDATE SET
                  page_index=excluded.page_index,
                  page_count=excluded.page_count,
                  progress_percent=excluded.progress_percent,
                  completed=excluded.completed,
                  last_read_at=CURRENT_TIMESTAMP
                """,
                (work_id, bounded_page, page_count, progress_percent, int(is_completed)),
            )
        return self.get_state(work_id)

    def start_session(self, work_id: int, client_key: str, page_index: int, cache_lease: str | None = None,
                      source_revision: str | None = None) -> dict[str, Any]:
        if cache_lease and source_revision:
            raise ValueError("不能同时指定缓存和直接阅读版本")
        work = self.db.fetchone("SELECT page_count FROM works WHERE id = ?", (work_id,))
        if not work:
            raise ValueError(f"Work {work_id} does not exist")
        page_count = int(work["page_count"])
        if cache_lease:
            from app.services.archive_manifest import unpack_manifest
            if not self.cache:
                raise ValueError("阅读缓存不可用")
            page_count = len(unpack_manifest(self.cache.touch_lease(work_id, cache_lease)["manifest"]))
        bounded_page = max(1, min(page_index, page_count)) if page_count else 0

        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("""SELECT 1 FROM jobs j, json_each(j.target_json, '$.plan') p
                WHERE j.type='library_migration' AND j.status IN ('queued','running','paused','cancelling')
                AND json_extract(j.target_json, '$.move')=1 AND json_extract(p.value, '$.work_id')=? LIMIT 1""", (work_id,)).fetchone():
                raise ValueError("作品正在移动，请完成迁移后再阅读")
            if source_revision:
                if not self.cache:
                    raise ValueError("阅读源不可用")
                source = self.cache.direct_source(work_id, source_revision)
                from app.services.archive_manifest import unpack_manifest
                page_count = len(unpack_manifest(source["manifest"])) if source.get("manifest") else int(
                    conn.execute("SELECT page_count FROM works WHERE id = ?", (work_id,)).fetchone()["page_count"])
                bounded_page = max(1, min(page_index, page_count)) if page_count else 0
            inserted = conn.execute(
                """
                INSERT OR IGNORE INTO reading_sessions (client_key, work_id, last_page_index, cache_lease, page_count)
                VALUES (?, ?, ?, ?, ?)
                """,
                (client_key, work_id, bounded_page, cache_lease, page_count),
            ).rowcount
            row = conn.execute(
                "SELECT * FROM reading_sessions WHERE client_key = ?",
                (client_key,),
            ).fetchone()
            if row is None or int(row["work_id"]) != work_id:
                raise ValueError("Reading session key belongs to another work")
            if inserted:
                conn.execute(
                    "INSERT INTO reading_history (work_id, page_index) VALUES (?, ?)",
                    (work_id, bounded_page),
                )
            return dict(row)

    def update_session(
        self,
        work_id: int,
        session_id: int,
        duration_seconds: int,
        page_index: int,
        finished: bool = False,
        cache_lease: str | None = None,
    ) -> dict[str, Any]:
        work = self.db.fetchone("SELECT page_count FROM works WHERE id = ?", (work_id,))
        if not work:
            raise ValueError(f"Work {work_id} does not exist")
        page_count = int(work["page_count"])
        session = self.db.fetchone("SELECT cache_lease, page_count FROM reading_sessions WHERE id = ? AND work_id = ?", (session_id, work_id))
        if session:
            page_count = int(session["page_count"])
        if finished:
            cache_lease = None
        if cache_lease:
            from app.services.archive_manifest import unpack_manifest
            if not self.cache or not session:
                raise ValueError("阅读缓存不可用")
            snapshot = self.cache.touch_lease(work_id, cache_lease)
            if len(unpack_manifest(snapshot["manifest"])) != page_count or not self.cache.is_current(snapshot):
                raise ValueError("阅读缓存来源已变化")
        if session and session["cache_lease"] and self.cache and not cache_lease and not finished:
            self.cache.touch_lease(work_id, session["cache_lease"])
        bounded_page = max(1, min(page_index, page_count)) if page_count else 0

        with self.db.connect() as conn:
            updated = conn.execute(
                """
                UPDATE reading_sessions
                SET duration_seconds = MAX(duration_seconds, ?),
                    cache_lease = COALESCE(?, cache_lease),
                    last_page_index = ?,
                    ended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND work_id = ?
                """,
                (duration_seconds, cache_lease, bounded_page, int(finished), session_id, work_id),
            ).rowcount
            if not updated:
                raise ValueError(f"Reading session {session_id} does not exist")
            row = conn.execute("SELECT * FROM reading_sessions WHERE id = ?", (session_id,)).fetchone()
            result = dict(row)
        return result

    def get_remote_state(self, gallery_id: int) -> dict[str, int]:
        row = self.db.fetchone(
            "SELECT last_page_index, page_count FROM remote_reading_sessions "
            "WHERE gallery_id = ? ORDER BY started_at DESC, id DESC LIMIT 1",
            (gallery_id,),
        )
        return {"page_index": row["last_page_index"], "page_count": row["page_count"]} if row else {
            "page_index": 1, "page_count": 0,
        }

    def start_remote_session(self, gallery_id: int, client_key: str, page_index: int) -> dict[str, Any]:
        cached = self.db.fetchone("SELECT payload_json FROM remote_galleries WHERE gallery_id = ?", (gallery_id,))
        if not cached:
            raise ValueError(f"Remote gallery {gallery_id} is not cached")
        try:
            payload = json.loads(cached["payload_json"])
        except (TypeError, json.JSONDecodeError) as exc:
            raise ValueError(f"Remote gallery {gallery_id} cache is invalid") from exc
        title = payload.get("title") if isinstance(payload.get("title"), dict) else {}
        english = payload.get("english_title") or title.get("english") or f"Gallery {gallery_id}"
        japanese = payload.get("japanese_title") or title.get("japanese")
        pretty = title.get("pretty")
        page_count = int(payload.get("num_pages") or len(payload.get("pages") or []))
        bounded_page = max(1, min(page_index, page_count)) if page_count else 0

        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO remote_reading_sessions (
                  client_key, gallery_id, title, title_japanese, pretty_title, page_count, last_page_index
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (client_key, gallery_id, english, japanese, pretty, page_count, bounded_page),
            )
            row = conn.execute(
                "SELECT * FROM remote_reading_sessions WHERE client_key = ?",
                (client_key,),
            ).fetchone()
            if row is None or int(row["gallery_id"]) != gallery_id:
                raise ValueError("Reading session key belongs to another remote gallery")
            return dict(row)

    def update_remote_session(
        self,
        gallery_id: int,
        session_id: int,
        duration_seconds: int,
        page_index: int,
        finished: bool = False,
    ) -> dict[str, Any]:
        # A delayed heartbeat must not replace a more recent page on exit.
        # Elapsed time is monotonic even when the reader turns backwards.
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE remote_reading_sessions
                SET duration_seconds = ?,
                    last_page_index = MIN(page_count, MAX(1, ?)),
                    ended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND gallery_id = ? AND duration_seconds <= ?
                  AND (ended_at IS NULL OR ? OR duration_seconds < ?)
                """,
                (duration_seconds, page_index, int(finished), session_id, gallery_id,
                 duration_seconds, int(finished), duration_seconds),
            )
            row = conn.execute(
                "SELECT * FROM remote_reading_sessions WHERE id = ? AND gallery_id = ?",
                (session_id, gallery_id),
            ).fetchone()
            if row is None:
                raise ValueError(f"Remote reading session {session_id} does not exist")
            return dict(row)

    def get_ehentai_state(self, gid: int) -> dict[str, int]:
        row = self.db.fetchone(
            "SELECT last_page_index, page_count FROM ehentai_reading_sessions "
            "WHERE gid = ? ORDER BY started_at DESC, id DESC LIMIT 1",
            (gid,),
        )
        return {"page_index": row["last_page_index"], "page_count": row["page_count"]} if row else {
            "page_index": 1, "page_count": 0,
        }

    def start_ehentai_session(self, gid: int, token: str, client_key: str, page_index: int) -> dict[str, Any]:
        clean_token = token.strip().lower()
        cached = self.db.fetchone("SELECT payload_json FROM ehentai_galleries WHERE gid = ?", (gid,))
        if not cached:
            raise ValueError(f"E-Hentai gallery {gid} is not cached")
        try:
            payload = json.loads(cached["payload_json"])
        except (TypeError, json.JSONDecodeError) as exc:
            raise ValueError(f"E-Hentai gallery {gid} cache is invalid") from exc
        english = str(payload.get("title") or f"Gallery {gid}")
        japanese = str(payload.get("title_jpn") or "").strip() or None
        thumb = str(payload.get("thumb") or "").strip() or None
        page_count = int(payload.get("filecount") or 0)
        bounded_page = max(1, min(page_index, page_count)) if page_count else 0

        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO ehentai_reading_sessions (
                  client_key, gid, token, title, title_japanese, pretty_title, thumb_url, page_count, last_page_index
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (client_key, gid, clean_token, english, japanese, japanese or english, thumb, page_count, bounded_page),
            )
            row = conn.execute(
                "SELECT * FROM ehentai_reading_sessions WHERE client_key = ?",
                (client_key,),
            ).fetchone()
            if row is None or int(row["gid"]) != gid:
                raise ValueError("Reading session key belongs to another E-Hentai gallery")
            return dict(row)

    def update_ehentai_session(
        self,
        gid: int,
        session_id: int,
        duration_seconds: int,
        page_index: int,
        finished: bool = False,
    ) -> dict[str, Any]:
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE ehentai_reading_sessions
                SET duration_seconds = ?,
                    last_page_index = MIN(page_count, MAX(1, ?)),
                    ended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND gid = ? AND duration_seconds <= ?
                  AND (ended_at IS NULL OR ? OR duration_seconds < ?)
                """,
                (duration_seconds, page_index, int(finished), session_id, gid,
                 duration_seconds, int(finished), duration_seconds),
            )
            row = conn.execute(
                "SELECT * FROM ehentai_reading_sessions WHERE id = ? AND gid = ?",
                (session_id, gid),
            ).fetchone()
            if row is None:
                raise ValueError(f"E-Hentai reading session {session_id} does not exist")
            return dict(row)
