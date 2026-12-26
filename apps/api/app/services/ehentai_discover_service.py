from __future__ import annotations

import json
import random as py_random
import re
from typing import Any

from app.database import Database
from app.services.ehentai_client import (
    EHENTAI_CATEGORY_DISPLAY,
    EhentaiClient,
    _stable_tag_id,
    parse_ehentai_tags,
)
from app.services.nhentai_client import NhentaiApiError


LANGUAGE_ZH_FALLBACK: dict[str, str] = {
    "chinese": "中文",
    "japanese": "日语",
    "english": "英语",
    "korean": "韩语",
    "russian": "俄语",
    "spanish": "西班牙语",
    "french": "法语",
    "german": "德语",
    "italian": "意大利语",
    "portuguese": "葡萄牙语",
    "vietnamese": "越南语",
    "thai": "泰语",
    "speechless": "无字",
    "text cleaned": "去字",
    "translated": "翻译",
    "rewrite": "改字",
}

PRETTY_TITLE_RE = re.compile(r"^(?:\s*[\[(（][^\]\)）]*[\]\)）]\s*)+")


def _pretty_title(title: str) -> str:
    stripped = PRETTY_TITLE_RE.sub("", title or "").strip()
    return stripped or title or "Untitled"


class EhentaiDiscoverService:
    def __init__(self, db: Database, client: EhentaiClient):
        self.db = db
        self.client = client

    def feed(
        self,
        *,
        query: str = "",
        category: str = "all",
        language: str = "all",
        min_rating: int | None = None,
        tag_names: str = "",
        next_cursor: str | None = None,
        prev_cursor: str | None = None,
    ) -> dict[str, Any]:
        selected_tags = [value.strip() for value in tag_names.split(",") if value.strip()]
        payload = self.client.list_feed(
            query=query,
            category=category,
            language=language,
            min_rating=min_rating,
            tag_names=selected_tags,
            next_cursor=next_cursor or None,
            prev_cursor=prev_cursor or None,
        )
        items = self._map_items(payload["items"])
        return {
            "remote": "ehentai",
            "host": payload.get("host") or "e-hentai.org",
            "result": items,
            "total": payload.get("total"),
            "total_approx": bool(payload.get("total_approx")),
            "per_page": len(items) or 25,
            "num_pages": 1,
            "next_cursor": payload.get("next_cursor"),
            "prev_cursor": payload.get("prev_cursor"),
            "query": payload.get("query") or "",
            "source": "search" if payload.get("query") else "latest",
        }

    def popular(self) -> dict[str, Any]:
        raw_items = self.client.popular()
        items = self._map_items(raw_items)
        return {
            "remote": "ehentai",
            "result": items,
            "total": len(items),
            "num_pages": 1,
            "per_page": len(items),
        }

    def random(self) -> dict[str, Any]:
        candidates = self.client.popular()
        if not candidates:
            feed = self.client.list_feed()
            candidates = feed["items"]
        if not candidates:
            raise NhentaiApiError(404, "not_found", "当前没有可用的 E-Hentai 随机作品")
        picked = py_random.choice(candidates)
        return self.gallery(int(picked["gid"]), str(picked["token"]))

    def gallery(self, gid: int, token: str) -> dict[str, Any]:
        clean_token = token.strip().lower()
        meta = self.client.gallery_metadata(gid, clean_token)
        catalog = self.client.gallery_catalog_page(gid, clean_token, 0)
        self.cache_gallery(meta)

        page_count = int(meta.get("filecount") or len(catalog.get("pages") or []) or 0)
        catalog_by_index = {int(entry["index"]): entry for entry in catalog.get("pages") or []}
        pages: list[dict[str, Any]] = []
        for idx in range(1, page_count + 1):
            entry = catalog_by_index.get(idx)
            thumb_w = entry.get("thumb_w") if entry else None
            thumb_h = entry.get("thumb_h") if entry else None
            pages.append(
                {
                    "index": idx,
                    "url": f"/api/discover/ehentai/galleries/{gid}/{clean_token}/pages/{idx}",
                    "thumb_url": f"/api/discover/ehentai/galleries/{gid}/{clean_token}/pages/{idx}/thumb",
                    "width": None,
                    "height": None,
                    "thumb_width": thumb_w or None,
                    "thumb_height": thumb_h or None,
                }
            )

        thumb_raw = str(meta.get("thumb") or "")
        thumb_proxy = self.client.media_proxy_url(thumb_raw)
        english_title = str(meta.get("title") or f"Gallery {gid}")
        japanese_title = str(meta.get("title_jpn") or "").strip() or None
        category = str(meta.get("category") or "Misc")
        tags = self._build_tags_with_dictionary(meta.get("tags") or [], category)
        rating_raw = catalog.get("rating")
        if rating_raw is None:
            try:
                rating_raw = float(meta.get("rating") or 0)
            except (TypeError, ValueError):
                rating_raw = 0.0
        posted: int | None = None
        try:
            posted = int(meta.get("posted") or 0) or None
        except (TypeError, ValueError):
            posted = None

        work = self.db.fetchone("SELECT id FROM works WHERE ehentai_gid = ?", (gid,))
        return {
            "remote": "ehentai",
            "gallery_id": gid,
            "remote_token": clean_token,
            "external_url": f"{self.client.base_url}/g/{gid}/{clean_token}/",
            "title": {
                "english": english_title,
                "japanese": japanese_title,
                "pretty": _pretty_title(japanese_title or english_title),
            },
            "cover": {"url": thumb_proxy, "path": thumb_raw},
            "thumbnail": {"url": thumb_proxy, "path": thumb_raw},
            "category": category,
            "category_display": EHENTAI_CATEGORY_DISPLAY.get(category, category),
            "uploader": meta.get("uploader"),
            "filesize": int(meta.get("filesize") or 0),
            "rating": round(float(rating_raw or 0), 2),
            "upload_date": posted,
            "tags": tags,
            "page_count": page_count,
            "pages": pages,
            "favorites": int(catalog.get("favorites") or 0),
            "torrents": meta.get("torrents") or [],
            "related": [],
            "imported": work is not None,
            "work_id": int(work["id"]) if work else None,
        }

    def open_media(self, url: str):
        return self.client.open_media(url)

    def open_page_image(self, gid: int, token: str, page: int, retry: int = 0):
        return self.client.open_page_image(gid, token.strip().lower(), page, retry=retry)

    def get_page_thumbnail(self, gid: int, token: str, page: int):
        return self.client.get_page_thumbnail(gid, token.strip().lower(), page)

    def cache_gallery(self, meta: dict[str, Any]) -> None:
        gid = int(meta["gid"])
        token = str(meta.get("token") or "").strip().lower()
        self.db.execute(
            """
            INSERT INTO ehentai_galleries (gid, token, payload_json, cached_at)
            VALUES (?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(gid) DO UPDATE SET
              token = excluded.token,
              payload_json = excluded.payload_json,
              cached_at = CURRENT_TIMESTAMP
            """,
            (gid, token, json.dumps(meta, ensure_ascii=False)),
        )

    def _map_items(self, raw_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not raw_items:
            return []
        dict_lookup = self._load_dictionary_map(raw_items)
        imported_ids = self._imported_work_ids(raw_items)
        mapped: list[dict[str, Any]] = []
        for meta in raw_items:
            gid = int(meta["gid"])
            token = str(meta.get("token") or "").strip().lower()
            english_title = str(meta.get("title") or f"Gallery {gid}")
            japanese_title = str(meta.get("title_jpn") or "").strip() or None
            category = str(meta.get("category") or "Misc")
            thumb_raw = str(meta.get("thumb") or "")
            try:
                rating = round(float(meta.get("rating") or 0), 2)
            except (TypeError, ValueError):
                rating = 0.0
            try:
                page_count = int(meta.get("filecount") or 0)
            except (TypeError, ValueError):
                page_count = 0
            try:
                posted = int(meta.get("posted") or 0) or None
            except (TypeError, ValueError):
                posted = None
            tags = self._apply_dictionary(parse_ehentai_tags(meta.get("tags") or []), category, dict_lookup)
            work_id = imported_ids.get(gid)
            mapped.append(
                {
                    "remote": "ehentai",
                    "gallery_id": gid,
                    "remote_token": token,
                    "external_url": f"{self.client.base_url}/g/{gid}/{clean_token_str(token)}/",
                    "title": english_title,
                    "title_japanese": japanese_title,
                    "pretty_title": _pretty_title(japanese_title or english_title),
                    "thumbnail": {
                        "path": thumb_raw,
                        "url": self.client.media_proxy_url(thumb_raw),
                    },
                    "category": category,
                    "category_display": EHENTAI_CATEGORY_DISPLAY.get(category, category),
                    "uploader": meta.get("uploader"),
                    "rating": rating,
                    "upload_date": posted,
                    "page_count": page_count,
                    "favorites": 0,
                    "tag_ids": [tag["id"] for tag in tags],
                    "tags": tags,
                    "blacklisted": False,
                    "imported": work_id is not None,
                    "work_id": work_id,
                }
            )
        return mapped

    def _imported_work_ids(self, raw_items: list[dict[str, Any]]) -> dict[int, int]:
        gids = list(dict.fromkeys(int(item["gid"]) for item in raw_items if item.get("gid") is not None))
        if not gids:
            return {}
        placeholders = ",".join("?" for _ in gids)
        return {
            int(row["ehentai_gid"]): int(row["id"])
            for row in self.db.fetchall(
                f"SELECT id, ehentai_gid FROM works WHERE ehentai_gid IN ({placeholders})",
                tuple(gids),
            )
        }

    def _build_tags_with_dictionary(self, raw_tags: list[str], category: str) -> list[dict[str, Any]]:
        parsed = parse_ehentai_tags(raw_tags)
        lookup = self._load_dictionary_map([{"tags": raw_tags}])
        return self._apply_dictionary(parsed, category, lookup)

    def _load_dictionary_map(self, raw_items: list[dict[str, Any]]) -> dict[tuple[str, str], str]:
        keys: set[str] = set()
        for item in raw_items:
            for tag in parse_ehentai_tags(item.get("tags") or []):
                keys.add(tag["name"].strip().lower())
        if not keys:
            return {}
        unique_keys = sorted(keys)
        result: dict[tuple[str, str], str] = {}
        for offset in range(0, len(unique_keys), 200):
            chunk = unique_keys[offset : offset + 200]
            placeholders = ",".join("?" for _ in chunk)
            rows = self.db.fetchall(
                f"""
                SELECT normalized_key, tag_type, zh_name
                FROM local_tag_dictionary
                WHERE ignored = 0 AND normalized_key IN ({placeholders})
                """,
                tuple(chunk),
            )
            for row in rows:
                norm = str(row["normalized_key"]).strip().lower()
                tag_type = str(row["tag_type"] or "tag").strip().lower()
                zh_name = str(row["zh_name"] or "").strip()
                if zh_name:
                    result[(tag_type, norm)] = zh_name
                    result.setdefault(("*", norm), zh_name)
        return result

    def _apply_dictionary(
        self,
        tags: list[dict[str, Any]],
        category: str,
        lookup: dict[tuple[str, str], str],
    ) -> list[dict[str, Any]]:
        enriched: list[dict[str, Any]] = []
        for tag in tags:
            norm = tag["name"].strip().lower()
            tag_type = tag["type"]
            display = lookup.get((tag_type, norm)) or lookup.get(("*", norm))
            if not display and tag_type == "language":
                display = LANGUAGE_ZH_FALLBACK.get(norm)
            enriched.append({**tag, "display": display or tag["name"]})
        if category:
            cat_slug = category.strip().lower().replace(" ", "")
            enriched.append(
                {
                    "id": _stable_tag_id("category", category),
                    "type": "category",
                    "namespace": "category",
                    "name": category,
                    "slug": cat_slug,
                    "display": EHENTAI_CATEGORY_DISPLAY.get(category, category),
                }
            )
        return enriched


def clean_token_str(token: str) -> str:
    return token.strip().lower()
