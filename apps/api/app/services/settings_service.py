from __future__ import annotations

import json
from pathlib import Path
from typing import Any
import urllib.parse

from app.config import Settings
from app.database import Database
from app.services.ehentai_client import EhentaiClient
from app.services.media_library_service import MediaLibraryService
from app.services.nhentai_client import NhentaiApiError, NhentaiClient
from app.services.qbittorrent_client import QBittorrentClient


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
                 libraries: MediaLibraryService | None = None, ehentai_client: EhentaiClient | None = None,
                 qb_client: QBittorrentClient | None = None):
        self.db = db
        self.settings = settings
        self.client = client
        self.ehentai_client = ehentai_client
        self.qb_client = qb_client
        self.translation = translation
        self.libraries = libraries or MediaLibraryService(settings, db)
        self.apply_runtime_settings()

    def get(self) -> dict[str, Any]:
        effective_key, source = self._effective_api_key()
        blur_default = self._get("ui.blur_covers_default", "true") == "true"
        reader_mode = self._get("reader.default_mode", "single")
        export_dir = self._storage_path("storage.export_dir", self.settings.export_dir)
        eh_cfg = self._ehentai_config()
        qb_cfg = self._qb_config()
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
            "qbittorrent": {
                "enabled": qb_cfg["enabled"],
                "url": qb_cfg["url"],
                "api_key_configured": bool(qb_cfg["api_key"]),
                "category": qb_cfg["category"],
                "temp_path": qb_cfg["temp_path"],
                "save_library_id": qb_cfg["save_library_id"],
                "save_library_name": qb_cfg["save_library_name"],
                "save_container_path": qb_cfg["save_container_path"],
                "save_host_path": qb_cfg["save_host_path"],
                "ready": bool(
                    qb_cfg["enabled"]
                    and qb_cfg["url"]
                    and qb_cfg["api_key"]
                    and qb_cfg["save_container_path"]
                ),
                "last_verify": self._get_json("qbittorrent.last_verify"),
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
        if payload.get("clear_nhentai_api_key"):
            self._delete("nhentai.api_key")
        api_key = payload.get("nhentai_api_key")
        if isinstance(api_key, str) and api_key.strip():
            self._set("nhentai.api_key", api_key.strip())

        ehentai = payload.get("ehentai") or {}
        if ehentai:
            if ehentai.get("clear_cookies"):
                self._delete("ehentai.ipb_member_id")
                self._delete("ehentai.ipb_pass_hash")
                self._delete("ehentai.igneous")
            for field in ("ipb_member_id", "ipb_pass_hash", "igneous"):
                value = ehentai.get(field)
                if isinstance(value, str) and value.strip():
                    self._set(f"ehentai.{field}", value.strip())
            if "use_exhentai" in ehentai:
                self._set_bool("ehentai.use_exhentai", bool(ehentai["use_exhentai"]))
            if ehentai.get("clear_proxy"):
                self._delete("ehentai.proxy_url")
            elif "proxy_url" in ehentai:
                raw_proxy = str(ehentai.get("proxy_url") or "").strip()
                if not raw_proxy:
                    self._delete("ehentai.proxy_url")
                else:
                    parsed_proxy = urllib.parse.urlparse(raw_proxy)
                    if parsed_proxy.scheme not in {"http", "https", "socks5", "socks5h"} or not parsed_proxy.hostname:
                        raise ValueError("E-Hentai 代理地址无效，需以 http://、https:// 或 socks5:// 开头")
                    self._set("ehentai.proxy_url", raw_proxy)

        qb = payload.get("qbittorrent") or {}
        if qb:
            if "enabled" in qb:
                self._set_bool("qbittorrent.enabled", bool(qb["enabled"]))
            if "url" in qb:
                raw_url = str(qb.get("url") or "").strip().rstrip("/")
                if not raw_url:
                    self._delete("qbittorrent.url")
                else:
                    parsed_qb = urllib.parse.urlparse(raw_url)
                    if parsed_qb.scheme not in {"http", "https"} or not parsed_qb.hostname:
                        raise ValueError("qBittorrent WebUI 地址无效，需以 http:// 或 https:// 开头")
                    self._set("qbittorrent.url", raw_url)
            if qb.get("clear_api_key"):
                self._delete("qbittorrent.api_key")
            elif isinstance(qb.get("api_key"), str) and qb["api_key"].strip():
                raw_key = qb["api_key"].strip()
                if raw_key.lower().startswith("bearer "):
                    raw_key = raw_key[7:].strip()
                if raw_key:
                    self._set("qbittorrent.api_key", raw_key)
            if "category" in qb:
                val = str(qb.get("category") or "").strip()
                self._set("qbittorrent.category", val or "nh-archive")
            if "save_library_id" in qb:
                lib_id = qb.get("save_library_id")
                if lib_id is None or lib_id == "":
                    self._delete("qbittorrent.save_library_id")
                else:
                    if isinstance(lib_id, bool) or not isinstance(lib_id, int) or lib_id < 1:
                        raise ValueError("qBittorrent 保存媒体库无效")
                    library = self.libraries.get(lib_id)
                    if not library["enabled"] or library["read_only"]:
                        raise ValueError("qBittorrent 保存媒体库必须已启用且可写")
                    self._set("qbittorrent.save_library_id", str(lib_id))
            for field in ("temp_path", "save_host_path"):
                if field in qb:
                    val = str(qb.get(field) or "").strip()
                    if val:
                        self._set(f"qbittorrent.{field}", val)
                    else:
                        self._delete(f"qbittorrent.{field}")

        privacy = payload.get("privacy") or {}
        if "blur_covers_default" in privacy:
            self._set_bool("ui.blur_covers_default", bool(privacy["blur_covers_default"]))

        reader = payload.get("reader") or {}
        if reader.get("default_mode") in {"single", "scroll"}:
            self._set("reader.default_mode", reader["default_mode"])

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
            self._set("downloads.default_library_id", str(library_id))

        mt = payload.get("machine_translation") or {}
        if mt.get("clear_deepl_api_key"):
            self._delete("mt.deepl_api_key")
        deepl_key = mt.get("deepl_api_key")
        if isinstance(deepl_key, str) and deepl_key.strip():
            self._set("mt.deepl_api_key", deepl_key.strip())
        if mt.get("provider") in {"google_free", "deepl"}:
            self._set("mt.provider", mt["provider"])
        if mt.get("deepl_plan") in {"free", "pro"}:
            self._set("mt.deepl_plan", mt["deepl_plan"])
        if mt.get("target_lang") in {"zh-CN", "zh-TW"}:
            self._set("mt.target_lang", mt["target_lang"])
        batch_limit = mt.get("batch_limit")
        if isinstance(batch_limit, int) and 1 <= batch_limit <= 50:
            self._set("mt.batch_limit", str(batch_limit))

        storage = payload.get("storage") or {}
        export_dir = storage.get("export_dir")
        if isinstance(export_dir, str) and export_dir.strip():
            path = Path(export_dir.strip()).expanduser()
            path.mkdir(parents=True, exist_ok=True)
            self._set("storage.export_dir", str(path))

        export = payload.get("export") or {}
        if export:
            presets = export.get("presets")
            active_preset_id = export.get("active_preset_id")
            default_options = export.get("default_options")
            if isinstance(presets, list):
                cleaned = [preset for preset in presets if isinstance(preset, dict) and preset.get("id") and preset.get("name")]
                if cleaned:
                    self._set("export.presets", json.dumps(cleaned, ensure_ascii=False))
            if isinstance(active_preset_id, str) and active_preset_id.strip():
                self._set("export.active_preset_id", active_preset_id.strip())
            if isinstance(default_options, dict):
                current = self._export_default_options()
                merged = {key: bool(default_options.get(key, current[key])) for key in current}
                self._set("export.default_options", json.dumps(merged, ensure_ascii=False))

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
            self._set("nhentai.last_verify", json.dumps(result, ensure_ascii=False))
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
        self._set("nhentai.last_verify", json.dumps(result, ensure_ascii=False))
        return result

    def verify_ehentai(self) -> dict[str, Any]:
        self.apply_runtime_settings()
        if not self.ehentai_client:
            result = {
                "ok": False,
                "status_code": None,
                "host": "e-hentai.org",
                "gallery_count": 0,
                "image_limits": None,
                "message": "E-Hentai 客户端未初始化",
            }
            self._set("ehentai.last_verify", json.dumps(result, ensure_ascii=False))
            return result
        result = self.ehentai_client.verify()
        self._set("ehentai.last_verify", json.dumps(result, ensure_ascii=False))
        return result

    def verify_qbittorrent(self) -> dict[str, Any]:
        self.apply_runtime_settings()
        if not self.qb_client:
            result = {
                "ok": False,
                "configured": False,
                "version": None,
                "supports_download_path": False,
                "qb_temp_path_enabled": False,
                "qb_temp_path": "",
                "handoff_ok": False,
                "handoff_message": "",
                "message": "qBittorrent 客户端未初始化",
            }
            self._set("qbittorrent.last_verify", json.dumps(result, ensure_ascii=False))
            return result
        result = self.qb_client.verify()
        self._set("qbittorrent.last_verify", json.dumps(result, ensure_ascii=False))
        return result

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
        if self.qb_client is not None:
            qb = self._qb_config()
            self.qb_client.configure(
                enabled=qb["enabled"],
                url=qb["url"],
                api_key=qb["api_key"],
                category=qb["category"],
                temp_path=qb["temp_path"],
                save_library_id=qb["save_library_id"],
                save_container_path=qb["save_container_path"],
                save_host_path=qb["save_host_path"],
            )

    def _resolve_qb_save_library(self) -> dict[str, Any]:
        raw_id = self._get("qbittorrent.save_library_id")
        if raw_id and raw_id.isdigit():
            try:
                lib = self.libraries.get(int(raw_id))
                if lib["enabled"] and not lib["read_only"]:
                    return lib
            except (KeyError, ValueError):
                pass
        return self.libraries.default_download_library()

    def _qb_config(self) -> dict[str, Any]:
        save_lib = self._resolve_qb_save_library()
        return {
            "enabled": self._get("qbittorrent.enabled", "false") == "true",
            "url": self._get("qbittorrent.url", "") or "",
            "api_key": self._get("qbittorrent.api_key", "") or "",
            "category": self._get("qbittorrent.category", "nh-archive") or "nh-archive",
            "temp_path": self._get("qbittorrent.temp_path", "") or "",
            "save_library_id": int(save_lib["id"]),
            "save_library_name": str(save_lib["name"]),
            "save_container_path": str(save_lib["root_path"]),
            "save_host_path": self._get("qbittorrent.save_host_path", "") or "",
        }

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

    def _set(self, key: str, value: str) -> None:
        self.db.execute(
            """
            INSERT INTO settings (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
              value = excluded.value,
              updated_at = CURRENT_TIMESTAMP
            """,
            (key, value),
        )

    def _set_bool(self, key: str, value: bool) -> None:
        self._set(key, "true" if value else "false")

    def _delete(self, key: str) -> None:
        self.db.execute("DELETE FROM settings WHERE key = ?", (key,))


def _mask_proxy_url(url: str | None) -> str:
    if not url:
        return ""
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.password:
            host = parsed.hostname or ""
            port = f":{parsed.port}" if parsed.port else ""
            user = f"{parsed.username}:***@" if parsed.username else "***@"
            return f"{parsed.scheme}://{user}{host}{port}{parsed.path}"
        return url
    except ValueError:
        return ""
