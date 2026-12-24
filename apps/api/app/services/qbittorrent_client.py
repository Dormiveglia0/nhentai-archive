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


class QBittorrentClient:
    def __init__(self, timeout: int = 20):
        self.timeout = timeout
        self.enabled: bool = False
        self.url: str = ""
        self.username: str = ""
        self.password: str = ""
        self.category: str = "nh-archive"
        self.temp_path: str = ""
        self.handoff_host_path: str = ""
        self.handoff_container_path: str = ""
        self._lock = threading.RLock()
        self._http: httpx.Client | None = None
        self._logged_in = False

    def configure(
        self,
        *,
        enabled: bool = False,
        url: str = "",
        username: str = "",
        password: str = "",
        category: str = "nh-archive",
        temp_path: str = "",
        handoff_host_path: str = "",
        handoff_container_path: str = "",
    ) -> None:
        with self._lock:
            clean_url = url.strip().rstrip("/")
            changed = (
                self.url != clean_url
                or self.username != username
                or self.password != password
            )
            self.enabled = bool(enabled)
            self.url = clean_url
            self.username = username
            self.password = password
            self.category = category.strip() or "nh-archive"
            self.temp_path = temp_path.strip()
            self.handoff_host_path = handoff_host_path.strip()
            self.handoff_container_path = handoff_container_path.strip()
            if changed:
                self._reset_http()

    def close(self) -> None:
        with self._lock:
            self._reset_http()

    def _reset_http(self) -> None:
        self._logged_in = False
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

    def login(self) -> None:
        self._ensure_ready()
        client = self._client()
        try:
            response = client.post(
                f"{self.url}/api/v2/auth/login",
                data={"username": self.username, "password": self.password},
                headers={"Referer": self.url},
            )
        except httpx.HTTPError as exc:
            raise QBittorrentError(502, f"无法连接 qBittorrent WebUI：{exc}") from exc
        if response.status_code == 403:
            raise QBittorrentError(403, "qBittorrent 拒绝登录（IP 可能已被临时封禁）")
        if response.status_code >= 400:
            raise QBittorrentError(response.status_code, f"qBittorrent 登录返回 HTTP {response.status_code}")
        if response.text.strip() != "Ok.":
            raise QBittorrentError(401, "qBittorrent 用户名或密码错误")
        self._logged_in = True

    def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        self._ensure_ready()
        with self._lock:
            if not self._logged_in:
                self.login()
            client = self._client()
            url = f"{self.url}{path}"
            headers = dict(kwargs.pop("headers", {}) or {})
            headers.setdefault("Referer", self.url)
            try:
                response = client.request(method, url, headers=headers, **kwargs)
            except httpx.HTTPError as exc:
                raise QBittorrentError(502, f"qBittorrent 请求失败：{exc}") from exc
            if response.status_code == 403:
                self.login()
                try:
                    response = client.request(method, url, headers=headers, **kwargs)
                except httpx.HTTPError as exc:
                    raise QBittorrentError(502, f"qBittorrent 重试请求失败：{exc}") from exc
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
    ) -> None:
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
        if text and text.lower() != "ok.":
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

    def probe_container_handoff(self) -> tuple[bool, str]:
        if not self.handoff_container_path:
            return False, "未配置容器内交接目录"
        root = Path(self.handoff_container_path)
        if not root.exists() or not root.is_dir():
            return False, f"容器内交接目录不存在：{root}"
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
            return True, f"容器交接目录可读写：{root}"
        except OSError as exc:
            return False, f"容器交接目录不可写：{exc}"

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
        try:
            self._reset_http()
            self.login()
            version = self.app_version()
            prefs = self.preferences()
            ver_tuple = _parse_version_tuple(version)
            supports_download_path = ver_tuple >= (4, 5)
            qb_temp_enabled = bool(prefs.get("temp_path_enabled"))
            qb_temp_path = str(prefs.get("temp_path") or "")
            handoff_ok, handoff_message = self.probe_container_handoff()
            host_ok = bool(self.handoff_host_path)
            warnings: list[str] = []
            if not host_ok:
                warnings.append("尚未填写宿主机对应交接路径")
            if not handoff_ok:
                warnings.append(handoff_message)
            if not self.temp_path and not qb_temp_enabled:
                warnings.append("建议在 qBittorrent 中开启未完成本地暂存目录，或填写宿主机本地暂存目录，避免直接随机写入 rclone 挂载")
            ok = host_ok and handoff_ok
            msg = (
                f"qBittorrent {version} 连接成功，交接目录就绪"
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
                "handoff_ok": handoff_ok and host_ok,
                "handoff_message": handoff_message if host_ok else "尚未填写宿主机对应交接路径",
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
