from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
import threading
from typing import Any
import urllib.parse

import httpx


@dataclass
class QBittorrentError(Exception):
    status_code: int
    message: str

    def __str__(self) -> str:
        return self.message


def _parse_version_tuple(version_str: str) -> tuple[int, ...]:
    cleaned = version_str.strip().lstrip("vV")
    parts: list[int] = []
    for token in cleaned.split("."):
        digits = "".join(ch for ch in token if ch.isdigit())
        if not digits:
            break
        parts.append(int(digits))
    return tuple(parts)


def join_host_path(base: str, *parts: str) -> str:
    """Join a host-side path (POSIX or Windows style) without resolving on container FS."""
    raw = base.strip()
    sep = "\\" if ("\\" in raw and "/" not in raw) else "/"
    trimmed = raw.rstrip("/\\")
    suffix = sep.join(part.strip("/\\") for part in parts if part.strip("/\\"))
    return f"{trimmed}{sep}{suffix}" if suffix else trimmed


def _normalize_api_key(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.lower().startswith("bearer "):
        cleaned = cleaned[7:].strip()
    return cleaned


class QBittorrentClient:
    def __init__(self, timeout: int = 20):
        self.timeout = timeout
        self.enabled: bool = False
        self.url: str = ""
        self.api_key: str = ""
        self.category: str = "nh-archive"
        self.temp_path: str = ""
        self.save_library_id: int | None = None
        self.save_container_path: str = ""
        self.save_host_path: str = ""
        self._lock = threading.RLock()
        self._http: httpx.Client | None = None

    def configure(
        self,
        *,
        enabled: bool = False,
        url: str = "",
        api_key: str = "",
        category: str = "nh-archive",
        temp_path: str = "",
        save_library_id: int | None = None,
        save_container_path: str = "",
        save_host_path: str = "",
    ) -> None:
        with self._lock:
            clean_url = url.strip().rstrip("/")
            clean_key = _normalize_api_key(api_key)
            changed = self.url != clean_url or self.api_key != clean_key
            self.enabled = bool(enabled)
            self.url = clean_url
            self.api_key = clean_key
            self.category = category.strip() or "nh-archive"
            self.temp_path = temp_path.strip()
            self.save_library_id = save_library_id
            self.save_container_path = save_container_path.strip()
            self.save_host_path = save_host_path.strip()
            if changed:
                self._reset_http()

    def effective_save_host_path(self) -> str:
        return self.save_host_path or self.save_container_path

    def close(self) -> None:
        with self._lock:
            self._reset_http()

    def _reset_http(self) -> None:
        if self._http is not None:
            try:
                self._http.close()
            except Exception:
                pass
            self._http = None

    def _client(self) -> httpx.Client:
        with self._lock:
            if self._http is None:
                self._http = httpx.Client(
                    timeout=httpx.Timeout(self.timeout, connect=min(10.0, float(self.timeout))),
                    follow_redirects=True,
                )
            return self._http

    def _ensure_ready(self) -> None:
        if not self.url:
            raise QBittorrentError(400, "尚未配置 qBittorrent WebUI 地址")
        parsed = urllib.parse.urlparse(self.url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise QBittorrentError(400, "qBittorrent WebUI 地址无效，需以 http:// 或 https:// 开头")
        if not self.api_key:
            raise QBittorrentError(400, "尚未配置 qBittorrent API Key")

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Referer": self.url,
            "Origin": self.url,
        }

    def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        self._ensure_ready()
        with self._lock:
            client = self._client()
            url = f"{self.url}{path}"
            headers = self._auth_headers()
            extra_headers = kwargs.pop("headers", None)
            if extra_headers:
                headers.update(extra_headers)
            try:
                response = client.request(method, url, headers=headers, **kwargs)
            except httpx.HTTPError as exc:
                raise QBittorrentError(502, f"无法连接 qBittorrent WebUI：{exc}") from exc
            if response.status_code == 401:
                raise QBittorrentError(
                    401,
                    "qBittorrent API Key 认证失败（HTTP 401），请确认 qBittorrent 版本 ≥ 5.2 且 API Key 正确",
                )
            if response.status_code == 403:
                raise QBittorrentError(
                    403,
                    "qBittorrent 拒绝访问（HTTP 403），请检查 API Key、WebUI 主机头校验或反向代理是否透传 Authorization 请求头",
                )
            if response.status_code >= 400:
                raise QBittorrentError(response.status_code, f"qBittorrent API {path} 返回 HTTP {response.status_code}")
            return response

    def app_version(self) -> str:
        return self._request("GET", "/api/v2/app/version").text.strip()

    def preferences(self) -> dict[str, Any]:
        return self._request("GET", "/api/v2/app/preferences").json()

    def add_torrent(
        self,
        *,
        torrent_bytes: bytes | None = None,
        magnet_url: str | None = None,
        save_path: str,
        download_path: str | None = None,
        category: str | None = None,
        tags: str = "",
    ) -> str | None:
        if not torrent_bytes and not magnet_url:
            raise QBittorrentError(400, "缺少种子文件或磁力链接")
        data: dict[str, str] = {
            "savepath": save_path,
            "autoTMM": "false",
            "contentLayout": "Original",
            "category": category if category is not None else self.category,
        }
        if tags:
            data["tags"] = tags
        if download_path:
            data["useDownloadPath"] = "true"
            data["downloadPath"] = download_path
        files = None
        if torrent_bytes:
            files = {"torrents": ("gallery.torrent", torrent_bytes, "application/x-bittorrent")}
        elif magnet_url:
            data["urls"] = magnet_url
        response = self._request("POST", "/api/v2/torrents/add", data=data, files=files)
        text = response.text.strip()
        if not text or text.lower() == "ok.":
            return None
        if text.startswith("{"):
            try:
                payload = response.json()
            except ValueError:
                payload = None
            if isinstance(payload, dict):
                added_ids = payload.get("added_torrent_ids")
                success_count = int(payload.get("success_count") or 0)
                pending_count = int(payload.get("pending_count") or 0)
                failure_count = int(payload.get("failure_count") or 0)
                if success_count > 0 or pending_count > 0 or (isinstance(added_ids, list) and added_ids):
                    if isinstance(added_ids, list) and added_ids and isinstance(added_ids[0], str):
                        return added_ids[0].strip().lower() or None
                    return None
                if failure_count == 0:
                    return None
        raise QBittorrentError(502, f"qBittorrent 添加种子失败：{text}")

    def torrent_info(self, torrent_hash: str) -> dict[str, Any] | None:
        rows = self._request("GET", "/api/v2/torrents/info", params={"hashes": torrent_hash.lower()}).json()
        if isinstance(rows, list) and rows:
            return rows[0]
        return None

    def torrent_files(self, torrent_hash: str) -> list[dict[str, Any]]:
        rows = self._request("GET", "/api/v2/torrents/files", params={"hashes": torrent_hash.lower()}).json()
        return rows if isinstance(rows, list) else []

    def pause(self, torrent_hash: str) -> None:
        h = torrent_hash.lower()
        try:
            self._request("POST", "/api/v2/torrents/stop", data={"hashes": h})
        except QBittorrentError as exc:
            if exc.status_code == 404:
                self._request("POST", "/api/v2/torrents/pause", data={"hashes": h})
            else:
                raise

    def resume(self, torrent_hash: str) -> None:
        h = torrent_hash.lower()
        try:
            self._request("POST", "/api/v2/torrents/start", data={"hashes": h})
        except QBittorrentError as exc:
            if exc.status_code == 404:
                self._request("POST", "/api/v2/torrents/resume", data={"hashes": h})
            else:
                raise

    def delete(self, torrent_hash: str, delete_files: bool = True) -> None:
        self._request(
            "POST",
            "/api/v2/torrents/delete",
            data={"hashes": torrent_hash.lower(), "deleteFiles": "true" if delete_files else "false"},
        )

    def probe_save_dir(self, path_override: str | None = None) -> tuple[bool, str]:
        target = (path_override or self.save_container_path).strip()
        if not target:
            return False, "尚未选择保存媒体库"
        root = Path(target)
        if not root.exists() or not root.is_dir():
            return False, f"所选媒体库目录不存在：{root}"
        probe_dir = root / ".nh-eh-handoff"
        try:
            probe_dir.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=probe_dir, prefix=".probe-", delete=True) as handle:
                handle.write(b"ok")
                handle.flush()
            try:
                if not any(probe_dir.iterdir()):
                    probe_dir.rmdir()
            except OSError:
                pass
            return True, f"保存目录可读写：{root}"
        except OSError as exc:
            return False, f"保存目录不可写：{exc}"

    def verify(self) -> dict[str, Any]:
        if not self.url:
            return {
                "ok": False,
                "configured": False,
                "version": None,
                "supports_download_path": False,
                "qb_temp_path_enabled": False,
                "qb_temp_path": "",
                "handoff_ok": False,
                "handoff_message": "未配置 qBittorrent",
                "message": "尚未配置 qBittorrent WebUI 地址",
            }
        if not self.api_key:
            return {
                "ok": False,
                "configured": False,
                "version": None,
                "supports_download_path": False,
                "qb_temp_path_enabled": False,
                "qb_temp_path": "",
                "handoff_ok": False,
                "handoff_message": "尚未配置 API Key",
                "message": "尚未配置 qBittorrent API Key",
            }
        try:
            self._reset_http()
            version = self.app_version()
            prefs = self.preferences()
            ver_tuple = _parse_version_tuple(version)
            supports_download_path = ver_tuple >= (4, 5)
            qb_temp_enabled = bool(prefs.get("temp_path_enabled"))
            qb_temp_path = str(prefs.get("temp_path") or "")
            save_ok, save_message = self.probe_save_dir()
            warnings: list[str] = []
            if not save_ok:
                warnings.append(save_message)
            if not self.temp_path and not qb_temp_enabled:
                warnings.append("建议填写下载中暂存路径或在 qBittorrent 中开启未完成目录，避免直接随机写入网盘挂载")
            ok = save_ok
            effective_host = self.effective_save_host_path()
            msg = (
                f"qBittorrent {version} 连接成功，保存目录就绪（{effective_host}）"
                if ok and not warnings
                else f"qBittorrent {version} 连接成功；" + "；".join(warnings)
            )
            return {
                "ok": ok,
                "configured": True,
                "version": version,
                "supports_download_path": supports_download_path,
                "qb_temp_path_enabled": qb_temp_enabled,
                "qb_temp_path": qb_temp_path,
                "handoff_ok": save_ok,
                "handoff_message": save_message,
                "message": msg,
            }
        except QBittorrentError as exc:
            return {
                "ok": False,
                "configured": True,
                "version": None,
                "supports_download_path": False,
                "qb_temp_path_enabled": False,
                "qb_temp_path": "",
                "handoff_ok": False,
                "handoff_message": "",
                "message": exc.message,
            }
        except Exception as exc:
            return {
                "ok": False,
                "configured": True,
                "version": None,
                "supports_download_path": False,
                "qb_temp_path_enabled": False,
                "qb_temp_path": "",
                "handoff_ok": False,
                "handoff_message": "",
                "message": str(exc),
            }
