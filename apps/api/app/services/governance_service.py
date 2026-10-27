from __future__ import annotations

import hashlib
import json
import re
import os
import zipfile
from contextlib import nullcontext
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any
from xml.etree import ElementTree

from app.services.file_identity import sqlite_file_id
from app.database import Database
from app.config import Settings
from app.services import comicinfo
from app.services.dictionary_service import DEFAULT_IGNORED_REMOTE_TYPES
from app.services.media_library_service import MediaLibraryService
from app.services.archive_manifest import open_archive
from app.services.work_tag_display import visible_work_tags


METADATA_FIELDS = {
    "title": {"label": "标题", "work": "title", "comic": "Title"},
    "title_japanese": {"label": "副标题", "work": "title_japanese", "comic": "AlternateSeries"},
    "pretty_title": {"label": "整理标题", "work": "pretty_title", "comic": "LocalizedSeries"},
    "artist": {"label": "作者", "tag_type": "artist", "comic": "Writer"},
    "group": {"label": "社团", "tag_type": "group", "comic": "Publisher"},
    "parody": {"label": "原作", "tag_type": "parody", "comic": "Series"},
    "character": {"label": "角色", "tag_type": "character", "comic": "Characters"},
    "language": {"label": "语言", "work": "language", "tag_type": "language", "comic": "LanguageISO"},
    "tags": {"label": "标签", "tag_type": "tag", "comic": "Tags"},
    "summary": {"label": "简介", "comic": "Summary"},
    "published_at": {"label": "发布时间", "comic": "Year"},
    "pages": {"label": "页数", "work": "page_count", "comic": "PageCount"},
}

ALLOWED_METADATA_SOURCES = {"manual", "remote", "comicinfo", "current"}
PROBLEM_DICTIONARY_STATUSES = {"review", "conflict"}

# 自由文本字段，可机翻为中文建议供人工复核；artist/group/language/tags 走词典，
# pages/published_at 为结构化字段，均不机翻。
TRANSLATABLE_METADATA_FIELDS = ("title", "title_japanese", "summary")

# work_governance 的 source（comicinfo/json/remote/unknown）→ 允许写入 work_metadata 的 source。
SOURCE_TO_METADATA = {"comicinfo": "comicinfo", "remote": "remote", "json": "remote"}

TAG_GROUP_LABELS = {
    "artist": "作者",
    "group": "社团",
    "parody": "原作与角色",
    "character": "原作与角色",
    "tag": "内容标签",
    "language": "语言与分类",
    "category": "语言与分类",
}

REASON_GROUPS = {
    "metadata": {"missing_metadata"},
    "dictionary": {"untagged", "dictionary_unmapped", "dictionary_review", "dictionary_conflict"},
    "files": {"missing_source", "missing_comicinfo", "missing_cover"},
}

CHECK_DEFINITIONS = {
    "metadata": {
        "label": "元数据",
        "description": "自动检查标题与语言是否存在；其余字段在下方进行来源对照和人工取舍。",
    },
    "dictionary": {
        "label": "词典",
        "description": "检查标签是否存在，以及每个标签是否已映射、待复核或发生冲突。",
    },
    "files": {
        "label": "文件",
        "description": "检查源 CBZ、封面文件与 ComicInfo.xml 是否可用。",
    },
}


class GovernanceService:
    """Local-only metadata/tag governance aggregate backed by SQLite and stored CBZ files."""

    def __init__(self, db: Database, dictionary_service: Any | None = None, settings: Any | None = None, cache: Any | None = None, metadata_refresh: Any | None = None):
        self.db = db
        self.dictionary_service = dictionary_service
        self.settings = settings
        self.libraries = MediaLibraryService(settings or Settings(data_dir=db.path.parent), db)
        self.cache = cache
        self.metadata_refresh = metadata_refresh

    def queue(self, q: str = "", status: str = "all", page: int = 1, per_page: int = 30) -> dict[str, Any]:
        if status not in {"all", "review", "approved", *REASON_GROUPS}:
            raise ValueError("未知整理队列分类")
        page, per_page = max(1, page), max(1, min(100, per_page))
        query = q.strip().casefold()
        pattern = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        rows = self.db.fetchall(
            """
            SELECT
              w.*,
              rg.payload_json AS remote_payload_json
            FROM works w
            LEFT JOIN remote_galleries rg ON rg.gallery_id = COALESCE(w.metadata_gallery_id, w.remote_gallery_id)
            WHERE ? = '' OR lower(COALESCE(w.title, '') || ' ' || COALESCE(w.title_japanese, '') || ' ' ||
              COALESCE(w.pretty_title, '') || ' ' || COALESCE(w.remote_gallery_id, '')) LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM work_metadata m WHERE m.work_id=w.id AND lower(m.value) LIKE ? ESCAPE '\\')
              OR EXISTS (SELECT 1 FROM work_files f WHERE f.work_id=w.id AND lower(f.path) LIKE ? ESCAPE '\\')
              OR EXISTS (SELECT 1 FROM work_tags t LEFT JOIN local_tag_dictionary d ON d.id=t.dictionary_id
                WHERE t.work_id=w.id AND lower(COALESCE(t.remote_name, '') || ' ' || COALESCE(t.remote_slug, '') || ' ' ||
                  COALESCE(d.zh_name, '')) LIKE ? ESCAPE '\\')
            ORDER BY w.updated_at DESC, w.id DESC
            """, (query, pattern, pattern, pattern, pattern)
        )
        review_context = self._queue_review_context()
        items = []
        counts = dict.fromkeys(("all", "review", "approved", *REASON_GROUPS), 0)
        summary = {
            "total": 0,
            "unreviewed": 0,
            "stale": 0,
            "approved": 0,
            "automatic_issues": 0,
            "missing_metadata": 0,
            "untagged": 0,
            "dictionary_unmapped": 0,
            "dictionary_review": 0,
            "dictionary_conflict": 0,
            "missing_source": 0,
            "missing_comicinfo": 0,
            "missing_cover": 0,
        }
        for row in rows:
            work_id = int(row["id"])
            files = review_context["files"].get(work_id, [])
            row["size_bytes"] = sum(file["size_bytes"] for file in files if file["kind"] == "source_cbz")
            row.update(self._queue_row_for_work(row, files, review_context["tags"].get(work_id, []),
                {field["field"]: field for field in review_context["metadata"].get(work_id, [])}))
            reasons = self._queue_reasons(row)
            fingerprint = self._review_fingerprint(
                row,
                review_context["files"].get(work_id, []),
                review_context["metadata"].get(work_id, []),
                review_context["tags"].get(work_id, []),
            )
            review = self._review_state(review_context["reviews"].get(work_id), fingerprint)
            if review["state"] != "approved":
                summary["total"] += 1
            summary[review["state"]] += 1
            if reasons:
                summary["automatic_issues"] += 1
            for reason in reasons:
                if reason["code"] in summary:
                    summary[reason["code"]] += 1
            codes = {reason["code"] for reason in reasons}
            matches = {"all", "approved" if review["state"] == "approved" else "review"}
            matches.update(group for group, reasons in REASON_GROUPS.items() if codes & reasons)
            for group in matches:
                counts[group] += 1
            if status not in matches:
                continue
            items.append(
                {
                    "work": self._work_summary(row),
                    "reasons": reasons,
                    "review": review,
                    "completeness_percent": self._completeness(reasons),
                    "updated_at": row.get("updated_at"),
                }
            )
        total = len(items)
        page = min(page, max(1, (total + per_page - 1) // per_page))
        return {"result": items[(page - 1) * per_page:page * per_page], "summary": summary,
                "counts": counts, "total": total, "page": page, "per_page": per_page}

    def work_governance(self, work_id: int) -> dict[str, Any]:
        work = self._work_row(work_id)
        if not work:
            raise ValueError(f"Work {work_id} not found")
        files = self.libraries.files(work_id, metadata=True)
        source = next((row for row in files if row["kind"] == "source_cbz"), None)
        archive_sources = self._archive_metadata(source)
        remote_payload = self._remote_payload(work)
        saved = {
            row["field"]: row
            for row in self.db.fetchall("SELECT field, value, source, source_value, updated_at FROM work_metadata WHERE work_id = ?", (work_id,))
        }
        tag_rows = self._tag_rows(work_id)
        metadata_fields = self._metadata_fields(work, tag_rows, archive_sources, remote_payload, saved)
        tag_groups, tag_summary, dictionary_summary = self._tag_summary(tag_rows)
        reasons = self._queue_reasons(self._queue_row_for_work(work, files, tag_rows, saved))
        fingerprint = self._review_fingerprint(work, files, list(saved.values()), tag_rows)
        latest_review = self._latest_review(work_id)
        review = self._review_state(latest_review, fingerprint)
        review["history"] = self._review_history(work_id)

        return {
            "work": self._work_summary(work),
            "remote": {
                "gallery_id": work["remote_gallery_id"],
                "fields": [
                    {"field": field, "label": config["label"], "value": self._remote_source_value(field, remote_payload)}
                    for field, config in METADATA_FIELDS.items()
                    if field != "pretty_title"
                ],
            } if work.get("remote_gallery_id") else None,
            "files": [self._file_summary(row) for row in files],
            "metadata": {"fields": metadata_fields},
            "tags": {"groups": tag_groups, "summary": tag_summary},
            "dictionary": dictionary_summary,
            "exports": [],
            "automatic_issues": reasons,
            "checks": self._automatic_checks(reasons),
            "review": review,
            "recommended_actions": self._recommended_actions(reasons),
            "completeness_percent": self._completeness(reasons),
        }

    def review(self, work_id: int, action: str, note: str | None = None) -> dict[str, Any]:
        work = self._work_row(work_id)
        if not work:
            raise ValueError(f"Work {work_id} not found")
        if action not in {"approve", "reopen"}:
            raise ValueError("Unsupported governance review action")
        clean_note = self._stringify(note)
        if clean_note and len(clean_note) > 1000:
            raise ValueError("审核备注不能超过 1000 个字符")

        snapshot_hash = None
        if action == "approve":
            files = self.libraries.files(work_id, metadata=True)
            metadata = self.db.fetchall("SELECT * FROM work_metadata WHERE work_id = ? ORDER BY field", (work_id,))
            tags = self._tag_rows(work_id)
            saved = {str(row["field"]): row for row in metadata}
            reasons = self._queue_reasons(self._queue_row_for_work(work, files, tags, saved))
            if reasons and not clean_note:
                raise ValueError("当前仍有系统提示，请填写审核备注说明保留或延期处理的原因")
            snapshot_hash = self._review_fingerprint(work, files, metadata, tags)

        self.db.execute(
            "INSERT INTO governance_reviews (work_id, action, snapshot_hash, note) VALUES (?, ?, ?, ?)",
            (work_id, action, snapshot_hash, clean_note),
        )
        aggregate = self.work_governance(work_id)
        return {"review": aggregate["review"], "governance": aggregate}

    def apply(self, work_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        work = self._work_row(work_id)
        if not work:
            raise ValueError(f"Work {work_id} not found")
        metadata_rows = payload.get("metadata") or []
        if not isinstance(metadata_rows, list):
            raise ValueError("metadata must be a list")

        aggregate = self.work_governance(work_id)
        source_values = {field["field"]: field.get("source_value") for field in aggregate["metadata"]["fields"]}
        saved = 0
        review_item, review_version = payload.get("review_item_id"), payload.get("review_version")
        with self.db.connect() as conn:
            if review_item is not None or review_version is not None:
                if not review_item or not review_version or self.metadata_refresh is None:
                    raise ValueError("审批保存需要有效的来源和版本")
                conn.execute("BEGIN IMMEDIATE")
                item = conn.execute("SELECT status,scrape_status FROM library_items WHERE id=?", (review_item,)).fetchone()
                snapshot = self.metadata_refresh._snapshot(work_id, review_item, conn)
                if not item or item['status'] != 'ready' or snapshot['version'] != review_version:
                    raise ValueError("作品或设置已变化，请刷新后重新编辑")
                if item['scrape_status'] == 'running':
                    raise ValueError("当前作品正在刮削，请等待本次完成")
            for row in metadata_rows:
                if not isinstance(row, dict):
                    raise ValueError("metadata entries must be objects")
                field = str(row.get("field") or "").strip()
                source = str(row.get("source") or "manual").strip()
                if field not in METADATA_FIELDS:
                    raise ValueError(f"Unsupported metadata field: {field}")
                if source not in ALLOWED_METADATA_SOURCES:
                    raise ValueError(f"Unsupported metadata source: {source}")
                value = row.get("value")
                if value is not None:
                    value = str(value)
                if field in {"artist", "group", "parody", "character", "language", "tags"}:
                    value = " / ".join(dict.fromkeys(part.strip() for part in re.split(r"\s+/(?:\s+|$)|[,，;；\n]", value or "") if part.strip()))
                conn.execute(
                    """
                    INSERT INTO work_metadata (work_id, field, value, source, source_value, updated_at)
                    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(work_id, field) DO UPDATE SET
                      value = excluded.value,
                      source = excluded.source,
                      source_value = excluded.source_value,
                      updated_at = CURRENT_TIMESTAMP
                    """,
                    (work_id, field, value, source, source_values.get(field)),
                )
                if field in {"artist", "group", "parody", "character", "language", "tags"}:
                    self._save_field_tags(conn, work_id, field, value, source)
                saved += 1
            conn.execute("UPDATE works SET updated_at=CURRENT_TIMESTAMP WHERE id=?", (work_id,))
            if review_item is not None:
                conn.execute("""UPDATE library_items SET scrape_status='completed',scrape_retry_at=0,scrape_attempts=0,
                    scrape_result_json=? WHERE id=?""", (json.dumps({'reason': '已手动确认元数据'}, ensure_ascii=False), review_item))

        dictionary_results = []
        for dictionary_payload in payload.get("dictionary_apply") or []:
            if self.dictionary_service is None:
                raise ValueError("dictionary apply is not configured")
            dictionary_results.append(self.dictionary_service.apply(dictionary_payload))

        response: dict[str, Any] = {
            "saved": saved,
            "dictionary": dictionary_results,
        }
        if payload.get("write_back"):
            try:
                response["write_back"] = self.write_back_comicinfo(work_id)
            except Exception as exc:  # metadata already persisted; a failed write-back does not roll back
                response["write_back"] = {"error": str(exc)}
        response["governance"] = self.work_governance(work_id)
        return response

    def _save_field_tags(self, conn, work_id, field, value, source):
        from app.services.dictionary_service import normalize_key
        parts = list(dict.fromkeys(part.strip() for part in re.split(r"\s+/(?:\s+|$)|[,，;；\n]", value or "") if part.strip()))
        if len(parts) > 200:
            raise ValueError("单项不能超过200个词条")
        kind = "tag" if field == "tags" else field
        if kind == "language":
            aliases = {"zh": "chinese", "zh-cn": "chinese", "zh-tw": "chinese", "中文": "chinese",
                       "ja": "japanese", "jp": "japanese", "日文": "japanese", "日语": "japanese",
                       "en": "english", "英文": "english", "英语": "english"}
            parts = list(dict.fromkeys(aliases.get(part.lower(), part.lower()) for part in parts))
            conn.execute("UPDATE works SET language=? WHERE id=?", (parts[0] if parts else None, work_id))
        conn.execute("DELETE FROM work_tags WHERE work_id=? AND tag_type=?", (work_id, kind))
        for part in parts:
            matches = conn.execute("""SELECT id,remote_tag_id,original_text FROM local_tag_dictionary
                WHERE tag_type=? AND ignored=0 AND (normalized_key=? OR zh_name=?) LIMIT 2""", (kind, normalize_key(part), part)).fetchall()
            match = matches[0] if len(matches) == 1 else None
            name = match["original_text"] if match else part
            conn.execute("""INSERT OR IGNORE INTO work_tags(work_id,remote_tag_id,dictionary_id,tag_type,remote_name,remote_slug,source)
                VALUES (?,?,?,?,?,?,?)""", (work_id, match["remote_tag_id"] if match else None, match["id"] if match else None,
                                           kind, name, normalize_key(name), "manual" if source == "current" else source))

    def translate_metadata(self, work_id: int, fields: list[str] | None = None) -> dict[str, Any]:
        """机翻自由文本元数据字段为中文，返回可复核建议。

        只读：绝不写库，绝不自动改写任何字段。仅为指定（默认全部可译）字段
        生成 `{field, label, original, suggestion}`，由前端预填进编辑框，经人工
        确认后才通过现有 apply 路径以 source=manual 持久化。
        """
        translation = getattr(self.dictionary_service, "translation", None)
        if translation is None:
            raise ValueError("机翻服务未配置")

        aggregate = self.work_governance(work_id)
        field_map = {field["field"]: field for field in aggregate["metadata"]["fields"]}
        requested = [f for f in (fields or TRANSLATABLE_METADATA_FIELDS) if f in TRANSLATABLE_METADATA_FIELDS]

        pending: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []
        for field in requested:
            diff = field_map.get(field)
            if not diff:
                continue
            original = self._translatable_original(diff)
            label = str(diff.get("label") or METADATA_FIELDS.get(field, {}).get("label") or field)
            if not original:
                skipped.append({"field": field, "label": label, "reason": "no_source"})
                continue
            pending.append({"field": field, "label": label, "original": original})

        translations = translation.translate([item["original"] for item in pending], source="auto") if pending else []
        result: list[dict[str, Any]] = []
        for item, raw in zip(pending, translations):
            suggestion = str(raw or "").strip()
            if not suggestion or self._normalize_value(suggestion) == self._normalize_value(item["original"]):
                skipped.append({"field": item["field"], "label": item["label"], "reason": "no_change"})
                continue
            result.append({**item, "suggestion": suggestion})

        return {"result": result, "skipped": skipped, "provider": translation.config().get("provider")}

    def _translatable_original(self, diff: dict[str, Any]) -> str | None:
        """选用字段当前最有意义的原文:本地最终值 → 库内当前值 → 解析来源值。"""
        for key in ("working_value", "current_value", "source_value"):
            if self._normalize_value(diff.get(key)):
                return str(diff.get(key))
        return None

    def _fill_fields_for(self, aggregate: dict[str, Any]) -> list[dict[str, Any]]:
        """空值且有来源值的字段，作为「可补全」返回。绝不含已有非空终值的字段。"""
        fills: list[dict[str, Any]] = []
        for field in aggregate["metadata"]["fields"]:
            working = self._normalize_value(field.get("working_value"))
            source_value = field.get("source_value")
            source = str(field.get("source") or "")
            if working == "" and source_value and source in SOURCE_TO_METADATA:
                fills.append(
                    {
                        "field": field["field"],
                        "label": field["label"],
                        "source_value": source_value,
                        "source": source,
                    }
                )
        return fills

    def bulk_preview(self, work_ids: list[int], actions: dict[str, Any]) -> dict[str, Any]:
        fill = bool(actions.get("fill_missing_metadata"))
        write_back = bool(actions.get("write_back"))
        confirm_terms = bool(actions.get("confirm_dictionary_terms"))
        if not (fill or write_back or confirm_terms):
            raise ValueError("至少选择一个批量动作。")

        result = []
        fields_to_fill = 0
        write_back_ready = 0
        dictionary_terms: set[int] = set()
        skipped_dictionary_terms: set[int] = set()
        for work_id in work_ids:
            work = self._work_row(int(work_id))
            if not work:
                continue
            aggregate = self.work_governance(int(work_id))
            fill_fields = self._fill_fields_for(aggregate) if fill else []
            fields_to_fill += len(fill_fields)
            ready, blockers = (False, [])
            if write_back:
                ready, blockers = self._write_back_readiness(int(work_id))
                if ready:
                    write_back_ready += 1
            confirmable, skipped = self._dictionary_terms_for_bulk_confirm(int(work_id)) if confirm_terms else ([], [])
            dictionary_terms.update(int(item["dictionary_id"]) for item in confirmable)
            skipped_dictionary_terms.update(int(item["dictionary_id"]) for item in skipped)
            result.append(
                {
                    "work": aggregate["work"],
                    "fill_fields": fill_fields,
                    "write_back_ready": ready,
                    "blockers": blockers,
                    "dictionary_terms": confirmable,
                    "skipped_dictionary_terms": skipped,
                }
            )
        return {
            "result": result,
            "summary": {
                "works": len(result),
                "fields_to_fill": fields_to_fill,
                "write_back_ready": write_back_ready,
                "dictionary_terms_to_confirm": len(dictionary_terms),
                "dictionary_terms_skipped": len(skipped_dictionary_terms),
            },
        }

    def bulk_apply(self, work_ids: list[int], actions: dict[str, Any]) -> dict[str, Any]:
        fill = bool(actions.get("fill_missing_metadata"))
        write_back = bool(actions.get("write_back"))
        backfill_web = bool(actions.get("backfill_source_web"))
        confirm_terms = bool(actions.get("confirm_dictionary_terms"))
        if not (fill or write_back or backfill_web or confirm_terms):
            raise ValueError("至少选择一个批量动作。")

        result = []
        filled_total = 0
        written = 0
        errors = 0
        skipped: list[dict[str, Any]] = []
        web_written = 0
        web_errors = 0
        confirmed_dictionary_terms: set[int] = set()
        skipped_dictionary_terms: set[int] = set()
        for work_id in work_ids:
            work_id = int(work_id)
            work = self._work_row(work_id)
            if not work:
                continue
            entry: dict[str, Any] = {"work_id": work_id, "filled": [], "write_back": None, "dictionary_terms": []}

            if fill:
                aggregate = self.work_governance(work_id)
                fill_fields = self._fill_fields_for(aggregate)
                if fill_fields:
                    with self.db.connect() as conn:
                        for field in fill_fields:
                            conn.execute(
                                """
                                INSERT INTO work_metadata (work_id, field, value, source, source_value, updated_at)
                                VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                                ON CONFLICT(work_id, field) DO UPDATE SET
                                  value = excluded.value,
                                  source = excluded.source,
                                  source_value = excluded.source_value,
                                  updated_at = CURRENT_TIMESTAMP
                                """,
                                (
                                    work_id,
                                    field["field"],
                                    field["source_value"],
                                    SOURCE_TO_METADATA[field["source"]],
                                    field["source_value"],
                                ),
                            )
                    entry["filled"] = [field["field"] for field in fill_fields]
                    filled_total += len(fill_fields)

            if write_back:
                try:
                    entry["write_back"] = self.write_back_comicinfo(work_id)
                    written += 1
                except Exception as exc:  # 失败隔离：记录并继续下一作品，不回滚已写 metadata
                    entry["write_back"] = {"error": str(exc)}
                    errors += 1

            if confirm_terms:
                confirmable, skipped_terms = self._dictionary_terms_for_bulk_confirm(work_id)
                entry["dictionary_terms"] = confirmable
                skipped_dictionary_terms.update(int(item["dictionary_id"]) for item in skipped_terms)
                for term in confirmable:
                    dictionary_id = int(term["dictionary_id"])
                    if dictionary_id in confirmed_dictionary_terms:
                        continue
                    self.db.execute(
                        """
                        UPDATE local_tag_dictionary
                        SET status = 'configured', ignored = 0, updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                        """,
                        (dictionary_id,),
                    )
                    confirmed_dictionary_terms.add(dictionary_id)

            if backfill_web:
                gallery_id = work.get("remote_gallery_id")
                if not gallery_id:
                    skip_entry = {"work_id": work_id, "reason": "no_gallery_id"}
                    skipped.append(skip_entry)
                    entry["backfill_web"] = {"skipped": "no_gallery_id"}
                else:
                    row = next((file for file in self.libraries.files(work_id, metadata=True) if file["kind"] == "source_cbz"), None)
                    if not row or not row["path"]:
                        skip_entry = {"work_id": work_id, "reason": "no_source_cbz"}
                        skipped.append(skip_entry)
                        entry["backfill_web"] = {"skipped": "no_source_cbz"}
                    else:
                        comicinfo_fields = self._archive_metadata(row)["comicinfo"]
                        if comicinfo_fields.get("Web"):
                            skip_entry = {"work_id": work_id, "reason": "already_has_web"}
                            skipped.append(skip_entry)
                            entry["backfill_web"] = {"skipped": "already_has_web"}
                        else:
                            try:
                                wb_result = self.write_back_comicinfo(work_id)
                                entry["backfill_web"] = {"written": True, "new_sha256": wb_result["new_sha256"]}
                                web_written += 1
                            except Exception as exc:  # 失败隔离：记录并继续下一作品
                                entry["backfill_web"] = {"error": str(exc)}
                                web_errors += 1

            result.append(entry)

        return {
            "result": result,
            "summary": {
                "works": len(result),
                "filled_fields": filled_total,
                "written": written,
                "errors": errors,
                "web_written": web_written,
                "web_errors": web_errors,
                "skipped": skipped,
                "dictionary_terms_confirmed": len(confirmed_dictionary_terms),
                "dictionary_terms_skipped": len(skipped_dictionary_terms),
            },
        }

    def _dictionary_terms_for_bulk_confirm(self, work_id: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        rows = self.db.fetchall(
            """
            SELECT DISTINCT
              d.id AS dictionary_id,
              d.original_text,
              d.zh_name,
              d.tag_type,
              d.status,
              d.locked,
              d.ignored
            FROM work_tags wt
            JOIN local_tag_dictionary d ON d.id = wt.dictionary_id
            WHERE wt.work_id = ?
              AND d.status IN ('review', 'conflict')
            ORDER BY d.tag_type ASC, d.original_text ASC, d.id ASC
            """,
            (work_id,),
        )
        confirmable: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []
        for row in rows:
            item = {
                "dictionary_id": int(row["dictionary_id"]),
                "original_text": row["original_text"],
                "zh_name": row["zh_name"],
                "tag_type": row["tag_type"],
                "status": row["status"],
            }
            reason = None
            if int(row.get("ignored") or 0):
                reason = "ignored"
            elif int(row.get("locked") or 0):
                reason = "locked"
            elif not str(row.get("zh_name") or "").strip():
                reason = "missing_zh_name"
            if reason:
                skipped.append(item | {"reason": reason})
            else:
                confirmable.append(item)
        return confirmable, skipped

    def _write_back_readiness(self, work_id: int) -> tuple[bool, list[str]]:
        """复用 write_back_comicinfo 的前置防护判定，但不动盘。"""
        if self.settings is None:
            return False, ["未配置 library 目录"]
        if self.cache and self.cache.direct_in_use(work_id):
            return False, ["作品正在读取或导出，请结束后再回写"]
        row = next((file for file in self.libraries.files(work_id) if file["kind"] == "source_cbz"), None)
        if not row:
            return False, ["源 CBZ 不存在或不是有效 ZIP"]
        if not self.libraries.can_modify(row, "writeback"):
            return False, ["该目录库只读，不能修改源文件"]
        library_id = row["library_id"] or self.db.fetchone("SELECT id FROM media_libraries WHERE kind = 'managed'")["id"]
        if self.db.fetchone("""SELECT 1 FROM jobs WHERE type='reader_verify' AND status IN ('queued','running','paused','cancelling')
            AND json_extract(target_json,'$.work_id')=? LIMIT 1""", (work_id,)):
            return False, ["作品正在核验，请结束任务后再回写"]
        if self.db.fetchone("""SELECT 1 FROM jobs j, json_each(j.target_json, '$.plan') p
            WHERE j.type='library_migration' AND j.status IN ('queued','running','paused','cancelling')
            AND json_extract(p.value, '$.work_id')=? LIMIT 1""", (work_id,)):
            return False, ["作品正在迁移，请结束任务后再回写"]
        if self.db.fetchone("SELECT 1 FROM library_scan_runs WHERE library_id = ? AND status = 'running' LIMIT 1", (library_id,)):
            return False, ["源文件正在扫描，请结束扫描后再回写"]
        if not self.libraries.file_available(row):
            return False, ["源 CBZ 不存在或不是有效 ZIP"]
        if self.db.fetchone("""SELECT 1 FROM jobs WHERE type = 'library_scan' AND status IN ('queued', 'running', 'paused', 'cancelling')
            AND CASE WHEN json_valid(target_json) THEN json_extract(target_json, '$.library_id') END = ?
            UNION ALL SELECT 1 FROM archive_cache WHERE work_id = ? AND status IN ('queued', 'downloading', 'blocked') LIMIT 1""", (library_id, work_id)):
            return False, ["源文件正在扫描或缓存，请结束任务后再回写"]
        if self.db.fetchone("SELECT 1 FROM work_files WHERE work_id <> ? AND path IN (?, ?) LIMIT 1", (work_id, row["path"], self.db.managed_path(row["path"]))):
            return False, ["源文件被其他作品引用，不能回写"]
        if not row["library_item_id"]:
            try:
                self.libraries.resolve_file(row, for_write=True)
            except (OSError, ValueError) as exc:
                return False, [str(exc)]
        return True, []

    def write_back_comicinfo(self, work_id: int) -> dict[str, Any]:
        # ponytail: shared lifecycle lock serializes local writes; per-work locks if throughput requires it.
        with self.cache._lock if self.cache else nullcontext():
            return self._write_back_comicinfo(work_id)

    def _write_back_comicinfo(self, work_id: int) -> dict[str, Any]:
        from app.services.archive_manifest import inspect_archive
        from app.services.archive_service import clear_direct_thumbnails
        if self.settings is None:
            raise ValueError("write-back requires settings (library directory)")
        allowed, blockers = self._write_back_readiness(work_id)
        if not allowed:
            raise ValueError("；".join(blockers))
        row = next((file for file in self.libraries.files(work_id) if file["kind"] == "source_cbz"), None)
        if not row:
            raise ValueError("源 CBZ 文件不存在或不是有效 ZIP，无法回写。")
        try:
            source_path = self.libraries.resolve_file(row, for_write=True)
            before = source_path.stat()
        except (OSError, ValueError) as exc:
            raise ValueError(str(exc)) from exc
        if row["library_item_id"] and (row["size_bytes"], row["mtime_ns"], row["device"], row["inode"]) != (before.st_size, before.st_mtime_ns, sqlite_file_id(before.st_dev), sqlite_file_id(before.st_ino)):
            raise ValueError("源文件已变化，请重新扫描后重试")
        aggregate = self.work_governance(work_id)
        fields = comicinfo.build_fields(aggregate)
        xml = comicinfo.to_xml(fields)
        with NamedTemporaryFile(dir=source_path.parent, prefix=".writeback-", suffix=".tmp", delete=False) as handle:
            tmp_path = Path(handle.name)
        try:
            comicinfo.reseal_cbz_to(source_path, tmp_path, xml, keep_json=True, compress=True)
            data = inspect_archive(tmp_path)
            with tmp_path.open("rb") as handle:
                new_sha256 = hashlib.file_digest(handle, "sha256").hexdigest()
            with tmp_path.open("rb") as handle:
                os.fchmod(handle.fileno(), before.st_mode & 0o777)
                info = os.fstat(handle.fileno())
                os.fsync(handle.fileno())
            with self.db.connect() as connection:
                connection.execute("BEGIN IMMEDIATE")
                allowed, blockers = self._write_back_readiness(work_id)
                if not allowed:
                    raise ValueError("；".join(blockers))
                current = connection.execute("SELECT path FROM work_files WHERE id = ?", (row["id"],)).fetchone()
                if not current or current["path"] not in {row["path"], self.db.managed_path(row["path"])}:
                    raise ValueError("源文件关联已变化，请重新预览")
                if self.libraries.resolve_file(row, for_write=True) != source_path:
                    raise ValueError("源文件路径已变化")
                after = source_path.stat()
                if (before.st_size, before.st_mtime_ns, sqlite_file_id(before.st_dev), sqlite_file_id(before.st_ino)) != (after.st_size, after.st_mtime_ns, sqlite_file_id(after.st_dev), sqlite_file_id(after.st_ino)):
                    raise ValueError("源文件已变化，请重新扫描后重试")
                os.replace(tmp_path, source_path)
                info = source_path.stat()
                connection.execute("UPDATE work_files SET sha256 = ?, size_bytes = ? WHERE id = ?", (new_sha256, info.st_size, row["id"]))
                if row["library_item_id"]:
                    connection.execute("""UPDATE library_items SET size_bytes = ?, mtime_ns = ?, device = ?, inode = ?,
                        fingerprint = ?, manifest = ?, metadata_json = ?, archive_info_json = ?, status = 'ready',
                        last_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?""",
                        (info.st_size, info.st_mtime_ns, sqlite_file_id(info.st_dev), sqlite_file_id(info.st_ino), data["fingerprint"], data["manifest"],
                         json.dumps(data["metadata"], ensure_ascii=False), json.dumps(data["archive_info"], ensure_ascii=False), row["library_item_id"]))
                connection.execute("UPDATE works SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (work_id,))
            clear_direct_thumbnails(self.settings, work_id)
        finally:
            tmp_path.unlink(missing_ok=True)
        return {
            "written": True,
            "fields": fields,
            "new_sha256": new_sha256,
            "new_size_bytes": info.st_size,
        }

    def _queue_review_context(self) -> dict[str, dict[int, Any]]:
        context: dict[str, dict[int, Any]] = {
            "files": {},
            "metadata": {},
            "tags": {},
            "reviews": {},
        }
        for row in self.libraries.files(metadata=True):
            context["files"].setdefault(int(row["work_id"]), []).append(row)
        for row in self.db.fetchall("SELECT * FROM work_metadata ORDER BY work_id, field"):
            context["metadata"].setdefault(int(row["work_id"]), []).append(row)
        for row in self.db.fetchall(
            """
            SELECT
              wt.id, wt.work_id, wt.remote_tag_id, wt.dictionary_id, wt.tag_type,
              wt.remote_name, wt.remote_slug, wt.created_at,
              d.zh_name, d.status AS dictionary_status, d.ignored
            FROM work_tags wt
            LEFT JOIN local_tag_dictionary d ON d.id = wt.dictionary_id
            ORDER BY wt.work_id, wt.tag_type, wt.id
            """
        ):
            context["tags"].setdefault(int(row["work_id"]), []).append(row)
        for row in self.db.fetchall(
            """
            SELECT gr.*
            FROM governance_reviews gr
            JOIN (
              SELECT work_id, MAX(id) AS id
              FROM governance_reviews
              GROUP BY work_id
            ) latest ON latest.id = gr.id
            """
        ):
            context["reviews"][int(row["work_id"])] = row
        return context

    def _review_fingerprint(
        self,
        work: dict[str, Any],
        files: list[dict[str, Any]],
        metadata: list[dict[str, Any]],
        tags: list[dict[str, Any]],
    ) -> str:
        file_rows = []
        for row in files:
            if row.get("library_item_id"):
                actual = {"exists": self.libraries.file_available(row), "size": row["size_bytes"], "mtime_ns": row.get("mtime_ns")}
            else:
                path = Path(str(row.get("path") or ""))
                try:
                    stat = path.stat()
                    actual = {"exists": True, "size": stat.st_size, "mtime_ns": stat.st_mtime_ns}
                except OSError:
                    actual = {"exists": False, "size": None, "mtime_ns": None}
            file_rows.append(
                {
                    "id": row.get("id"),
                    "kind": row.get("kind"),
                    "path": row.get("path"),
                    "size_bytes": row.get("size_bytes"),
                    "sha256": row.get("sha256"),
                    **actual,
                }
            )

        cover_value = self._stringify(work.get("cover_path"))
        cover_path = Path(cover_value) if cover_value else None
        try:
            cover_stat = cover_path.stat() if cover_path else None
            cover = {
                "path": str(cover_path) if cover_path else None,
                "exists": cover_stat is not None,
                "size": cover_stat.st_size if cover_stat else None,
                "mtime_ns": cover_stat.st_mtime_ns if cover_stat else None,
            }
        except OSError:
            cover = {"path": str(cover_path), "exists": False, "size": None, "mtime_ns": None}

        remote_payload_json = work.get("remote_payload_json")
        if "remote_payload_json" not in work and (work.get("metadata_gallery_id") or work.get("remote_gallery_id")):
            remote_row = self.db.fetchone(
                "SELECT payload_json FROM remote_galleries WHERE gallery_id = ?",
                (work.get("metadata_gallery_id") or work["remote_gallery_id"],),
            )
            remote_payload_json = remote_row.get("payload_json") if remote_row else None

        payload = {
            "work": {
                key: work.get(key)
                for key in (
                    "id",
                    "remote",
                    "remote_gallery_id",
                    "media_id",
                    "title",
                    "title_japanese",
                    "pretty_title",
                    "source",
                    "language",
                    "page_count",
                    "cover_path",
                )
            },
            "metadata": [
                {
                    "field": row.get("field"),
                    "value": row.get("value"),
                    "source": row.get("source"),
                    "source_value": row.get("source_value"),
                }
                for row in sorted(metadata, key=lambda item: (str(item.get("field") or ""), int(item.get("id") or 0)))
            ],
            "tags": [
                {
                    "id": row.get("id"),
                    "remote_tag_id": row.get("remote_tag_id"),
                    "dictionary_id": row.get("dictionary_id"),
                    "tag_type": row.get("tag_type"),
                    "remote_name": row.get("remote_name"),
                    "remote_slug": row.get("remote_slug"),
                    "zh_name": row.get("zh_name"),
                    "dictionary_status": row.get("dictionary_status"),
                    "ignored": row.get("ignored"),
                }
                for row in sorted(tags, key=lambda item: int(item.get("id") or 0))
            ],
            "files": sorted(file_rows, key=lambda item: int(item.get("id") or 0)),
            "cover": cover,
            "remote_payload_json": remote_payload_json,
        }
        body = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
        return hashlib.sha256(body.encode("utf-8")).hexdigest()

    def _review_state(self, latest: dict[str, Any] | None, fingerprint: str) -> dict[str, Any]:
        if not latest or latest.get("action") == "reopen":
            return {"state": "unreviewed", "reviewed_at": None, "note": latest.get("note") if latest else None}
        state = "approved" if latest.get("snapshot_hash") == fingerprint else "stale"
        return {"state": state, "reviewed_at": latest.get("created_at"), "note": latest.get("note")}

    def _latest_review(self, work_id: int) -> dict[str, Any] | None:
        return self.db.fetchone(
            "SELECT * FROM governance_reviews WHERE work_id = ? ORDER BY id DESC LIMIT 1",
            (work_id,),
        )

    def _review_history(self, work_id: int) -> list[dict[str, Any]]:
        return [
            {
                "action": row["action"],
                "note": row.get("note"),
                "created_at": row.get("created_at"),
            }
            for row in self.db.fetchall(
                "SELECT action, note, created_at FROM governance_reviews WHERE work_id = ? ORDER BY id DESC LIMIT 8",
                (work_id,),
            )
        ]

    def _automatic_checks(self, reasons: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks = []
        for key, definition in CHECK_DEFINITIONS.items():
            issues = [reason for reason in reasons if reason["code"] in REASON_GROUPS[key]]
            status = "danger" if any(reason["severity"] == "danger" for reason in issues) else "warning" if issues else "passed"
            checks.append({"key": key, **definition, "status": status, "issues": issues})
        return checks

    def _queue_reasons(self, row: dict[str, Any]) -> list[dict[str, Any]]:
        reasons: list[dict[str, Any]] = []
        missing_fields = self._missing_metadata_fields(row)
        if missing_fields:
            reasons.append(
                {
                    "code": "missing_metadata",
                    "label": f"缺少{'、'.join(missing_fields)}",
                    "detail": "标题与语言是当前自动检查的必填字段。",
                    "severity": "warning",
                }
            )
        if int(row.get("tag_count") or 0) == 0:
            reasons.append({"code": "untagged", "label": "暂无标签", "detail": "没有可供词典治理的标签。", "severity": "warning"})
        if int(row.get("unmapped_count") or 0) > 0:
            reasons.append(
                {
                    "code": "dictionary_unmapped",
                    "label": f"{int(row.get('unmapped_count') or 0)} 个词条未映射",
                    "detail": "标签尚未建立本地词典映射。",
                    "severity": "warning",
                }
            )
        if int(row.get("review_count") or 0) > 0:
            reasons.append({"code": "dictionary_review", "label": "词典待复核", "detail": "已有译名尚未人工确认。", "severity": "warning"})
        if int(row.get("conflict_count") or 0) > 0:
            reasons.append({"code": "dictionary_conflict", "label": "词典冲突", "detail": "同一词条存在互斥映射。", "severity": "danger"})
        source = row.get("_source_file")
        source_path = row.get("source_path")
        source_exists = self.libraries.file_available(source) if source else bool(source_path and Path(str(source_path)).exists())
        if not source_exists:
            reasons.append({"code": "missing_source", "label": "源 CBZ 不可用", "detail": "源文件不存在或未建立关联。", "severity": "danger"})
        elif not self._archive_has_comicinfo(source or str(source_path)):
            reasons.append({"code": "missing_comicinfo", "label": "缺 ComicInfo", "detail": "源 CBZ 内没有 ComicInfo.xml。", "severity": "warning"})
        cover_path = row.get("cover_path")
        if not cover_path or not Path(str(cover_path)).exists():
            reasons.append({"code": "missing_cover", "label": "缺封面", "detail": "封面文件不存在或路径失效。", "severity": "warning"})
        return reasons

    def _missing_metadata(self, row: dict[str, Any]) -> bool:
        return bool(self._missing_metadata_fields(row))

    def _missing_metadata_fields(self, row: dict[str, Any]) -> list[str]:
        title = self._final_metadata_value(row, "title")
        language = self._final_metadata_value(row, "language")
        language_overridden = int(row.get("language_metadata_count") or 0) > 0
        has_language = bool(self._normalize_value(language)) or (
            not language_overridden and int(row.get("language_tag_count") or 0) > 0
        )
        missing = []
        if not self._normalize_value(title):
            missing.append("标题")
        if not has_language:
            missing.append("语言")
        return missing

    def _final_metadata_value(self, row: dict[str, Any], field: str) -> Any:
        saved_key = f"{field}_metadata"
        count_key = f"{field}_metadata_count"
        if int(row.get(count_key) or 0) > 0:
            return row.get(saved_key)
        if saved_key in row and row.get(saved_key) is not None:
            return row.get(saved_key)
        return row.get(field)

    def _archive_has_comicinfo(self, source_path: str | dict[str, Any] | None) -> bool:
        if isinstance(source_path, dict):
            if source_path.get("library_item_id"):
                info = self.libraries.archive_info(source_path)
                return bool(info.get("comicinfo_present", info["comicinfo"]))
            source_path = source_path.get("path")
        if not source_path or not Path(source_path).exists() or not zipfile.is_zipfile(source_path):
            return False
        try:
            with open_archive(Path(source_path)) as archive:
                return any(
                    Path(info.filename).name.lower() == "comicinfo.xml"
                    for info in archive.infolist()
                    if not info.is_dir()
                )
        except (OSError, ValueError, zipfile.BadZipFile):
            return False

    def _archive_metadata(self, source_path: str | dict[str, Any] | None) -> dict[str, dict[str, str]]:
        result: dict[str, dict[str, str]] = {"comicinfo": {}, "json": {}}
        if isinstance(source_path, dict):
            if source_path.get("library_item_id"):
                info = self.libraries.archive_info(source_path)
                return {"comicinfo": info["comicinfo"], "json": self._parse_json_metadata(json.dumps(info.get("json", {})).encode())}
            source_path = source_path.get("path")
        if not source_path or not Path(source_path).exists() or not zipfile.is_zipfile(source_path):
            return result
        try:
            with open_archive(Path(source_path)) as archive:
                metadata_reads = {"comicinfo.xml": 0, "json": 0}
                for info in archive.infolist():
                    if info.is_dir():
                        continue
                    name = Path(info.filename).name.lower()
                    if info.file_size > comicinfo.MAX_XML_BYTES or info.flag_bits & 1:
                        continue
                    if name == "comicinfo.xml":
                        if metadata_reads[name] >= 3:
                            continue
                        metadata_reads[name] += 1
                        result["comicinfo"] = self._parse_comicinfo(archive.read(info.filename))
                    elif name.endswith(".json") and not result["json"] and metadata_reads["json"] < 3:
                        metadata_reads["json"] += 1
                        result["json"] = self._parse_json_metadata(archive.read(info.filename))
        except (OSError, ValueError, RuntimeError, zipfile.BadZipFile):
            return {"comicinfo": {}, "json": {}}
        return result

    def _parse_comicinfo(self, body: bytes) -> dict[str, str]:
        if len(body) > comicinfo.MAX_XML_BYTES or b"<!DOCTYPE" in body.upper() or b"<!ENTITY" in body.upper():
            return {}
        try:
            root = ElementTree.fromstring(body)
        except ElementTree.ParseError:
            return {}
        parsed: dict[str, str] = {}
        for child in root:
            tag = _strip_namespace(child.tag)
            text = (child.text or "").strip()
            if text:
                parsed[tag] = text
        return parsed

    def _parse_json_metadata(self, body: bytes) -> dict[str, str]:
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return {}
        if not isinstance(payload, dict):
            return {}
        return {str(key): self._stringify(value) for key, value in payload.items() if value is not None and self._stringify(value)}

    def _metadata_fields(
        self,
        work: dict[str, Any],
        tag_rows: list[dict[str, Any]],
        archive_sources: dict[str, dict[str, str]],
        remote_payload: dict[str, Any],
        saved: dict[str, dict[str, Any]],
    ) -> list[dict[str, Any]]:
        fields = []
        for field, config in METADATA_FIELDS.items():
            current_value = self._current_value(work, tag_rows, field, config)
            source_value, source = self._source_value(field, config, archive_sources, remote_payload)
            saved_row = saved.get(field)
            working_value = saved_row["value"] if saved_row else current_value
            working_source = saved_row["source"] if saved_row else "current"
            fields.append(
                {
                    "field": field,
                    "label": config["label"],
                    "current_value": current_value,
                    "source_value": source_value,
                    "source": source,
                    "working_value": working_value,
                    "working_source": working_source,
                    "dirty": self._normalize_value(working_value) != self._normalize_value(current_value),
                    "differs_from_source": self._normalize_value(working_value) != self._normalize_value(source_value),
                    "updated_at": saved_row["updated_at"] if saved_row else None,
                }
            )
        return fields

    def _current_value(self, work: dict[str, Any], tag_rows: list[dict[str, Any]], field: str, config: dict[str, Any]) -> str | None:
        if "tag_type" in config:
            value = self._joined_tag_names(tag_rows, str(config["tag_type"]))
            if value:
                return value
        work_column = config.get("work")
        if work_column and work.get(str(work_column)) is not None:
            return self._stringify(work.get(str(work_column)))
        if field == "pages":
            return self._stringify(work.get("page_count"))
        return None

    def _source_value(
        self,
        field: str,
        config: dict[str, Any],
        archive_sources: dict[str, dict[str, str]],
        remote_payload: dict[str, Any],
    ) -> tuple[str | None, str]:
        comic_key = str(config.get("comic") or "")
        comic_value = archive_sources.get("comicinfo", {}).get(comic_key)
        if comic_value:
            return comic_value, "comicinfo"
        json_value = self._json_source_value(field, archive_sources.get("json", {}))
        if json_value:
            return json_value, "json"
        remote_value = self._remote_source_value(field, remote_payload)
        if remote_value:
            return remote_value, "remote"
        return None, "unknown"

    def _json_source_value(self, field: str, payload: dict[str, str]) -> str | None:
        for key in (field, field.lower(), "page_count" if field == "pages" else ""):
            if key and payload.get(key):
                return payload[key]
        return None

    def _remote_source_value(self, field: str, payload: dict[str, Any]) -> str | None:
        title = payload.get("title") if isinstance(payload.get("title"), dict) else {}
        if field == "title":
            return self._stringify(title.get("english") or payload.get("title"))
        if field == "title_japanese":
            return self._stringify(title.get("japanese"))
        if field == "pretty_title":
            return self._stringify(title.get("pretty"))
        if field == "pages":
            return self._stringify(payload.get("num_pages") or payload.get("page_count"))
        if field == "published_at":
            return self._format_timestamp(payload.get("upload_date"))
        if field in {"artist", "group", "parody", "character", "language", "tags"}:
            tag_type = {"tags": "tag"}.get(field, field)
            values = [
                self._stringify(tag.get("name") or tag.get("slug"))
                for tag in payload.get("tags", [])
                if isinstance(tag, dict) and tag.get("type") == tag_type
            ]
            return " / ".join(value for value in values if value) or None
        return None

    def _tag_rows(self, work_id: int) -> list[dict[str, Any]]:
        return self.db.fetchall(
            """
            SELECT
              wt.id, wt.work_id, wt.remote_tag_id, wt.dictionary_id, wt.tag_type,
              wt.remote_name, wt.remote_slug, wt.created_at,
              d.zh_name, d.status AS dictionary_status, d.ignored
            FROM work_tags wt
            LEFT JOIN local_tag_dictionary d ON d.id = wt.dictionary_id
            WHERE wt.work_id = ?
            ORDER BY wt.tag_type ASC, wt.remote_name ASC, wt.remote_slug ASC
            """,
            (work_id,),
        )

    def _tag_summary(self, rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int]]:
        groups: dict[str, dict[str, Any]] = {}
        tag_summary = {"confirmed": 0, "preserved": 0, "unmapped": 0, "review": 0, "pending": 0, "conflicts": 0}
        dictionary_summary = {"matched": 0, "preserved": 0, "unmapped": 0, "review": 0, "pending": 0, "conflicts": 0}
        visible = visible_work_tags(rows)
        for row in visible:
            status = row.get("dictionary_status")
            state = "confirmed"
            default_preserved = not row.get("dictionary_id") and row.get("tag_type") in DEFAULT_IGNORED_REMOTE_TYPES
            if default_preserved:
                state = "preserved"
            elif not row.get("dictionary_id"):
                state = "unmapped"
            elif status == "review":
                state = "pending"
            elif status == "conflict":
                state = "conflict"
            if state == "conflict":
                tag_summary["conflicts"] += 1
            elif state == "pending":
                tag_summary["review"] += 1
                tag_summary["pending"] += 1
            elif state == "unmapped":
                tag_summary["unmapped"] += 1
                tag_summary["pending"] += 1
            elif state == "preserved":
                tag_summary["preserved"] += 1
                tag_summary["confirmed"] += 1
            else:
                tag_summary["confirmed"] += 1
            group_key = TAG_GROUP_LABELS.get(str(row.get("tag_type") or "other"), "其他")
            group = groups.setdefault(group_key, {"key": group_key, "label": group_key, "tags": []})
            group["tags"].append(
                {
                    "id": row["id"],
                    "remote_tag_id": row["remote_tag_id"],
                    "dictionary_id": row["dictionary_id"],
                    "type": row["tag_type"] or "tag",
                    "name": row["remote_name"],
                    "slug": row["remote_slug"],
                    "display": row["display"],
                    "dictionary_status": status,
                    "state": state,
                }
            )
        # 同译名可以合并显示，独立词典条目的审批仍分别计数。
        dictionaries = {row["dictionary_id"]: row for row in rows if row.get("dictionary_id")}
        for row in [*dictionaries.values(), *(row for row in visible if not row.get("dictionary_id"))]:
            status = row.get("dictionary_status")
            if row.get("dictionary_id") and status not in PROBLEM_DICTIONARY_STATUSES:
                dictionary_summary["matched"] += 1
            elif not row.get("dictionary_id") and row.get("tag_type") in DEFAULT_IGNORED_REMOTE_TYPES:
                dictionary_summary["preserved"] += 1
            elif not row.get("dictionary_id"):
                dictionary_summary["unmapped"] += 1
                dictionary_summary["pending"] += 1
            elif status == "review":
                dictionary_summary["review"] += 1
                dictionary_summary["pending"] += 1
            elif status == "conflict":
                dictionary_summary["conflicts"] += 1
        return list(groups.values()), tag_summary, dictionary_summary

    def _joined_tag_names(self, tag_rows: list[dict[str, Any]], tag_type: str) -> str | None:
        values = [
            self._stringify(row["display"])
            for row in visible_work_tags(tag_rows)
            if row.get("tag_type") == tag_type
        ]
        return " / ".join(value for value in values if value) or None

    def _remote_payload(self, work: dict[str, Any]) -> dict[str, Any]:
        gallery_id = work.get("remote_gallery_id")
        if not gallery_id:
            return {}
        row = self.db.fetchone("SELECT payload_json FROM remote_galleries WHERE gallery_id = ?", (gallery_id,))
        if not row:
            return {}
        try:
            payload = json.loads(row["payload_json"])
        except json.JSONDecodeError:
            return {}
        return payload if isinstance(payload, dict) else {}

    def _work_row(self, work_id: int) -> dict[str, Any] | None:
        return self.db.fetchone("SELECT * FROM works WHERE id = ?", (work_id,))

    def _queue_row_for_work(
        self,
        work: dict[str, Any],
        files: list[dict[str, Any]],
        tag_rows: list[dict[str, Any]],
        saved: dict[str, dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        dictionaries = {row["dictionary_id"]: row for row in tag_rows if row.get("dictionary_id")}
        tag_rows = visible_work_tags(tag_rows)
        source_file = next((row for row in files if row["kind"] == "source_cbz"), None)
        review_count = sum(1 for row in dictionaries.values() if row.get("dictionary_status") == "review")
        conflict_count = sum(1 for row in dictionaries.values() if row.get("dictionary_status") == "conflict")
        unmapped_count = sum(
            1
            for row in tag_rows
            if not row.get("dictionary_id") and row.get("tag_type") not in DEFAULT_IGNORED_REMOTE_TYPES
        )
        saved = saved or {}
        return {
            **work,
            "_source_file": source_file,
            "source_path": source_file["path"] if source_file else None,
            "title_metadata": saved.get("title", {}).get("value"),
            "language_metadata": saved.get("language", {}).get("value"),
            "title_metadata_count": int("title" in saved),
            "language_metadata_count": int("language" in saved),
            "tag_count": len(tag_rows),
            "language_tag_count": sum(
                1
                for row in tag_rows
                if row.get("tag_type") == "language"
                and self._stringify(row.get("zh_name") or row.get("remote_name") or row.get("remote_slug"))
            ),
            "review_count": review_count,
            "conflict_count": conflict_count,
            "unmapped_count": unmapped_count,
        }

    def _work_summary(self, row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "remote": row.get("remote"),
            "remote_gallery_id": row.get("remote_gallery_id"),
            "media_id": row.get("media_id"),
            "title": row.get("title"),
            "title_japanese": row.get("title_japanese"),
            "pretty_title": row.get("pretty_title"),
            "source": row.get("source"),
            "language": row.get("language"),
            "page_count": int(row.get("page_count") or 0),
            "cover_path": row.get("cover_path"),
            "size_bytes": int(row.get("size_bytes") or 0),
            "updated_at": row.get("updated_at"),
        }

    def _file_summary(self, row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "kind": row["kind"],
            "path": row["path"],
            "size_bytes": int(row.get("size_bytes") or 0),
            "sha256": row.get("sha256"),
            "created_at": row.get("created_at"),
            "exists": self.libraries.file_available(row),
            "read_only": not self.libraries.can_modify(row, "writeback"),
            "rename_allowed": row["kind"] == "source_cbz" and self.libraries.can_modify(row, "rename"),
            "library_name": row.get("library_name"),
        }

    def _recommended_actions(self, reasons: list[dict[str, Any]]) -> list[dict[str, str]]:
        labels = {
            "missing_metadata": "补全文本元数据",
            "untagged": "应用词典或重新解析标签",
            "dictionary_unmapped": "为未映射词条设置译名",
            "dictionary_review": "复核词典映射",
            "dictionary_conflict": "解决词典冲突",
            "missing_source": "修复源文件关联",
            "missing_comicinfo": "确认后回写 ComicInfo",
            "missing_cover": "检查源文件封面",
        }
        return [{"code": reason["code"], "label": labels[reason["code"]]} for reason in reasons if reason["code"] in labels]

    def _completeness(self, reasons: list[dict[str, Any]]) -> int:
        penalty = sum(20 if reason["severity"] == "danger" else 12 for reason in reasons)
        return max(0, min(100, 100 - penalty))

    def _stringify(self, value: Any) -> str | None:
        if value is None:
            return None
        if isinstance(value, (list, tuple)):
            return " / ".join(str(item).strip() for item in value if str(item).strip()) or None
        text = str(value).strip()
        return text or None

    def _normalize_value(self, value: Any) -> str:
        return str(value or "").strip()

    def _format_timestamp(self, value: Any) -> str | None:
        if value is None:
            return None
        try:
            timestamp = int(value)
        except (TypeError, ValueError):
            return self._stringify(value)
        return datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()


def _strip_namespace(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag
