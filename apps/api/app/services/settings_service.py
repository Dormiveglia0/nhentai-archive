from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import re
from typing import Any
import urllib.parse

import httpx

_COOKIE_VALUE_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z:=/?@\[\]]+$")

from app.config import Settings
from app.database import Database
from app.services.ehentai_client import EhentaiClient
from app.services.media_library_service import MediaLibraryService
from app.services.nhentai_client import NhentaiApiError, NhentaiClient


DEFAULT_EXPORT_PRESET = {
    "id": "default-v2",
    "name": "默认预设 v2",
    "naming_rule": "{title} ({circle})",
    "comicinfo_rule": "完整写入（覆盖缺失项）",
    "meta_rule": "保留原文件（不覆盖）",
    "compression": "ZIP - 最佳压缩",
}


class SettingsService:
    def __init__(self, db: Database, settings: Settings, client: NhentaiClient, translation: Any = None,
                 libraries: MediaLibraryService | None = None, ehentai_client: EhentaiClient | None = None):
        self.db = db
        self.settings = settings
        self.client = client
        self.ehentai_client = ehentai_client
        self.translation = translation
        self.libraries = libraries or MediaLibraryService(settings, db)
        self.apply_runtime_settings()

    def get(self) -> dict[str, Any]:
        effective_key, source = self._effective_api_key()
        blur_default = self._get("ui.blur_covers_default", "true") == "true"
        reader_mode = self._get("reader.default_mode", "single")
        export_dir = self._storage_path("storage.export_dir", self.settings.export_dir)
        eh_cfg = self._ehentai_config()
        return {
            "nhentai": {
                "base_url": self.settings.nhentai_base_url,
                "user_agent": self.settings.user_agent,
                "request_timeout": self.settings.request_timeout,
                "api_key_configured": bool(effective_key),
                "api_key_source": source,
                "last_verify": self._get_json("nhentai.last_verify"),
            },
            "ehentai": {
                "use_exhentai": eh_cfg["use_exhentai"],
                "host": "exhentai.org" if eh_cfg["use_exhentai"] and eh_cfg["ipb_member_id"] and eh_cfg["ipb_pass_hash"] and eh_cfg["igneous"] else "e-hentai.org",
                "ipb_member_id_configured": bool(eh_cfg["ipb_member_id"]),
                "ipb_pass_hash_configured": bool(eh_cfg["ipb_pass_hash"]),
                "igneous_configured": bool(eh_cfg["igneous"]),
                "cookies_configured": bool(eh_cfg["ipb_member_id"] and eh_cfg["ipb_pass_hash"]),
                "proxy_configured": bool(eh_cfg["proxy_url"]),
                "proxy_url": _mask_proxy_url(eh_cfg["proxy_url"]),
                "last_verify": self._get_json("ehentai.last_verify"),
            },
            "storage": {
                "data_dir": str(self.settings.data_dir),
                "library_dir": str(self.settings.library_dir),
                "covers_dir": str(self.settings.covers_dir),
                "page_cache_dir": str(self.settings.page_cache_dir),
                "export_dir": str(export_dir),
            },
            "privacy": {
                "blur_covers_default": blur_default,
            },
            "reader": {
                "default_mode": reader_mode,
            },
            "downloads": {
                "default_library_id": self.libraries.default_download_library()["id"],
            },
            "machine_translation": self.translation.public_config() if self.translation else None,
            "export": {**self._export_settings(), "default_options": self._export_default_options()},
        }

    def patch(self, payload: dict[str, Any]) -> dict[str, Any]:
        changes: dict[str, str | None] = {}
        if payload.get("clear_nhentai_api_key"):
            changes["nhentai.api_key"] = None
        api_key = payload.get("nhentai_api_key")
        if isinstance(api_key, str) and api_key.strip():
            changes["nhentai.api_key"] = api_key.strip()

        ehentai = payload.get("ehentai") or {}
        if ehentai:
            if ehentai.get("clear_cookies"):
                changes["ehentai.ipb_member_id"] = None
                changes["ehentai.ipb_pass_hash"] = None
                changes["ehentai.igneous"] = None
            for field in ("ipb_member_id", "ipb_pass_hash", "igneous"):
                value = ehentai.get(field)
                if isinstance(value, str) and value.strip():
                    cleaned = value.strip()
                    if not _COOKIE_VALUE_RE.match(cleaned):
                        raise ValueError(f"E-Hentai Cookie 字段 {field} 包含非法字符，请仅填写纯值")
                    changes[f"ehentai.{field}"] = cleaned
            if "use_exhentai" in ehentai:
                changes["ehentai.use_exhentai"] = "true" if ehentai["use_exhentai"] else "false"
            if ehentai.get("clear_proxy"):
                changes["ehentai.proxy_url"] = None
            elif "proxy_url" in ehentai:
                raw_proxy = str(ehentai.get("proxy_url") or "").strip()
                if not raw_proxy:
                    changes["ehentai.proxy_url"] = None
                else:
                    parsed_proxy = urllib.parse.urlparse(raw_proxy)
                    if (parsed_proxy.scheme not in {"http", "https", "socks5", "socks5h"}
                            or not parsed_proxy.hostname or parsed_proxy.port == 0):
                        raise ValueError("E-Hentai 代理地址无效，需以 http://、https:// 或 socks5:// 开头")
                    if parsed_proxy.scheme in {"socks5", "socks5h"} and (
                        importlib.util.find_spec("socksio") is None
                        or (parsed_proxy.scheme == "socks5h" and httpx.__version__.startswith("0.27."))
                    ):
                        raise ValueError("当前环境未安装 SOCKS 代理依赖，请使用 http:// 或 https:// 代理地址")
                    try:
                        httpx.Proxy(raw_proxy)
                    except (httpx.InvalidURL, ValueError) as exc:
                        raise ValueError("E-Hentai 代理地址无效") from exc
                    changes["ehentai.proxy_url"] = raw_proxy

        privacy = payload.get("privacy") or {}
        if "blur_covers_default" in privacy:
            changes["ui.blur_covers_default"] = "true" if privacy["blur_covers_default"] else "false"

        reader = payload.get("reader") or {}
        if reader.get("default_mode") in {"single", "scroll"}:
            changes["reader.default_mode"] = reader["default_mode"]

        downloads = payload.get("downloads") or {}
        if set(downloads) - {"default_library_id"}:
            raise ValueError("下载设置包含未知选项")
        if "default_library_id" in downloads:
            library_id = downloads["default_library_id"]
            if isinstance(library_id, bool) or not isinstance(library_id, int) or library_id < 1:
                raise ValueError("默认下载媒体库无效")
            library = self.libraries.get(library_id)
            if not library["enabled"] or library["read_only"]:
                raise ValueError("默认下载媒体库必须已启用且可写")
            changes["downloads.default_library_id"] = str(library_id)

        mt = payload.get("machine_translation") or {}
        if mt.get("clear_deepl_api_key"):
            changes["mt.deepl_api_key"] = None
        deepl_key = mt.get("deepl_api_key")
        if isinstance(deepl_key, str) and deepl_key.strip():
            changes["mt.deepl_api_key"] = deepl_key.strip()
        if mt.get("provider") in {"google_free", "deepl"}:
            changes["mt.provider"] = mt["provider"]
        if mt.get("deepl_plan") in {"free", "pro"}:
            changes["mt.deepl_plan"] = mt["deepl_plan"]
        if mt.get("target_lang") in {"zh-CN", "zh-TW"}:
            changes["mt.target_lang"] = mt["target_lang"]
        batch_limit = mt.get("batch_limit")
        if isinstance(batch_limit, int) and 1 <= batch_limit <= 50:
            changes["mt.batch_limit"] = str(batch_limit)

        storage = payload.get("storage") or {}
        export_dir = storage.get("export_dir")
        if isinstance(export_dir, str) and export_dir.strip():
            path = Path(export_dir.strip()).expanduser()
            path.mkdir(parents=True, exist_ok=True)
            changes["storage.export_dir"] = str(path)

        export = payload.get("export") or {}
        if export:
            presets = export.get("presets")
            active_preset_id = export.get("active_preset_id")
            default_options = export.get("default_options")
            if isinstance(presets, list):
                cleaned = [preset for preset in presets if isinstance(preset, dict) and preset.get("id") and preset.get("name")]
                if cleaned:
                    changes["export.presets"] = json.dumps(cleaned, ensure_ascii=False)
            if isinstance(active_preset_id, str) and active_preset_id.strip():
                changes["export.active_preset_id"] = active_preset_id.strip()
            if isinstance(default_options, dict):
                current = self._export_default_options()
                merged = {key: bool(default_options.get(key, current[key])) for key in current}
                changes["export.default_options"] = json.dumps(merged, ensure_ascii=False)

        self._save_changes(changes)
        self.apply_runtime_settings()
        return self.get()

    def verify_nhentai(self) -> dict[str, Any]:
        key, source = self._effective_api_key()
        if not key:
            result = {
                "configured": False,
                "ok": False,
                "source": "none",
                "status_code": None,
                "message": "NH API Key 未配置",
            }
            self._save_changes({"nhentai.last_verify": json.dumps(result, ensure_ascii=False)})
            return result

        self.apply_runtime_settings()
        try:
            self.client.user()
            result = {
                "configured": True,
                "ok": True,
                "source": source,
                "status_code": 200,
                "message": "连接验证通过",
            }
        except NhentaiApiError as exc:
            result = {
                "configured": True,
                "ok": False,
                "source": source,
                "status_code": exc.status_code,
                "message": exc.message,
            }
        except Exception as exc:
            result = {
                "configured": True,
                "ok": False,
                "source": source,
                "status_code": None,
                "message": str(exc),
            }
        self._save_changes({"nhentai.last_verify": json.dumps(result, ensure_ascii=False)})
        return result

    def verify_ehentai(self) -> dict[str, Any]:
        self.apply_runtime_settings()
        expected_rev = self._get("ehentai.config_revision", "0") or "0"
        if not self.ehentai_client:
            result = {
                "ok": False,
                "status_code": None,
                "host": "e-hentai.org",
                "gallery_count": 0,
                "image_limits": None,
                "message": "E-Hentai 客户端未初始化",
            }
            self._save_ehentai_last_verify(result, expected_rev)
            return result
        result = self.ehentai_client.verify()
        self._save_ehentai_last_verify(result, expected_rev)
        return result

    def _save_ehentai_last_verify(self, result: dict[str, Any], expected_rev: str) -> None:
        encoded = json.dumps(result, ensure_ascii=False)
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT value FROM settings WHERE key = 'ehentai.config_revision'").fetchone()
            current_rev = (row["value"] if row else "0") or "0"
            if current_rev != expected_rev:
                return
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at)
                VALUES ('ehentai.last_verify', ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                  value = excluded.value, updated_at = CURRENT_TIMESTAMP
                """,
                (encoded,),
            )

    def apply_runtime_settings(self) -> None:
        api_key, _source = self._effective_api_key()
        if self.client.api_key != api_key:
            self.client.api_key = api_key
            self.client.clear_runtime_cache()
        if self.ehentai_client is not None:
            eh = self._ehentai_config()
            self.ehentai_client.configure(
                use_exhentai=eh["use_exhentai"],
                ipb_member_id=eh["ipb_member_id"],
                ipb_pass_hash=eh["ipb_pass_hash"],
                igneous=eh["igneous"],
                proxy_url=eh["proxy_url"],
            )

    def _ehentai_config(self) -> dict[str, Any]:
        return {
            "use_exhentai": self._get("ehentai.use_exhentai", "false") == "true",
            "ipb_member_id": self._get("ehentai.ipb_member_id"),
            "ipb_pass_hash": self._get("ehentai.ipb_pass_hash"),
            "igneous": self._get("ehentai.igneous"),
            "proxy_url": self._get("ehentai.proxy_url"),
        }

    def _effective_api_key(self) -> tuple[str | None, str]:
        if self.settings.nhentai_api_key:
            return self.settings.nhentai_api_key, "env"
        stored = self._get("nhentai.api_key")
        if stored:
            return stored, "db"
        return None, "none"

    def _get(self, key: str, default: str | None = None) -> str | None:
        row = self.db.fetchone("SELECT value FROM settings WHERE key = ?", (key,))
        return row["value"] if row else default

    def _get_json(self, key: str) -> dict[str, Any] | None:
        value = self._get(key)
        if not value:
            return None
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None

    def _get_json_list(self, key: str) -> list[dict[str, Any]] | None:
        value = self._get(key)
        if not value:
            return None
        try:
            parsed = json.loads(value)
            return [item for item in parsed if isinstance(item, dict)] if isinstance(parsed, list) else None
        except json.JSONDecodeError:
            return None

    def _storage_path(self, key: str, fallback: Any) -> Any:
        value = self._get(key)
        return Path(value).expanduser() if value else fallback

    def _export_default_options(self) -> dict[str, bool]:
        defaults = {"write_comicinfo": True, "keep_json": True, "compress": True}
        stored = self._get_json("export.default_options") or {}
        return {key: bool(stored.get(key, value)) for key, value in defaults.items()}

    def _export_settings(self) -> dict[str, Any]:
        presets = self._get_json_list("export.presets") or [dict(DEFAULT_EXPORT_PRESET)]
        presets = [
            {
                **DEFAULT_EXPORT_PRESET,
                **preset,
                "id": str(preset["id"]),
                "name": str(preset["name"]),
            }
            for preset in presets
            if preset.get("id") and preset.get("name")
        ] or [dict(DEFAULT_EXPORT_PRESET)]
        preset_ids = {str(preset.get("id")) for preset in presets}
        active = self._get("export.active_preset_id", DEFAULT_EXPORT_PRESET["id"])
        if active not in preset_ids:
            active = str(presets[0]["id"])
        return {"active_preset_id": active, "presets": presets}

    def _save_changes(self, changes: dict[str, str | None]) -> None:
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            eh_changed = False
            for key, value in changes.items():
                if key.startswith("ehentai.") and key not in {"ehentai.last_verify", "ehentai.config_revision"}:
                    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
                    default = "false" if key == "ehentai.use_exhentai" else None
                    if (row["value"] if row else default) != value:
                        eh_changed = True
                if value is None:
                    conn.execute("DELETE FROM settings WHERE key = ?", (key,))
                else:
                    conn.execute(
                        """
                        INSERT INTO settings (key, value, updated_at)
                        VALUES (?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(key) DO UPDATE SET
                          value = excluded.value, updated_at = CURRENT_TIMESTAMP
                        """,
                        (key, value),
                    )
            if eh_changed:
                conn.execute("DELETE FROM settings WHERE key = 'ehentai.last_verify'")
                rev_row = conn.execute("SELECT value FROM settings WHERE key = 'ehentai.config_revision'").fetchone()
                try:
                    next_rev = str(int(rev_row["value"]) + 1) if rev_row else "1"
                except (TypeError, ValueError):
                    next_rev = "1"
                conn.execute(
                    """
                    INSERT INTO settings (key, value, updated_at)
                    VALUES ('ehentai.config_revision', ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(key) DO UPDATE SET
                      value = excluded.value, updated_at = CURRENT_TIMESTAMP
                    """,
                    (next_rev,),
                )


def _mask_proxy_url(url: str | None) -> str:
    if not url:
        return ""
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.username is not None or parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
            host = parsed.hostname or ""
            if ":" in host:
                host = f"[{host}]"
            port = f":{parsed.port}" if parsed.port else ""
            return f"{parsed.scheme}://***@{host}{port}"
        return url
    except ValueError:
        return ""
