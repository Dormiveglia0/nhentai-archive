from __future__ import annotations

from collections import OrderedDict
import contextlib
from html import unescape
from html.parser import HTMLParser
import io
import ipaddress
import json
import re
import socket
import threading
import time
from typing import Any
import urllib.parse

import httpx
from PIL import Image

from app.services.nhentai_client import NhentaiApiError


EHENTAI_BASE_URL = "https://e-hentai.org"
EXHENTAI_BASE_URL = "https://exhentai.org"
EHENTAI_API_URL = "https://api.e-hentai.org/api.php"

EHENTAI_CATEGORY_PATHS: dict[str, str] = {
    "doujinshi": "/doujinshi",
    "manga": "/manga",
    "artistcg": "/artistcg",
    "gamecg": "/gamecg",
    "western": "/western",
    "non-h": "/non-h",
    "imageset": "/imageset",
    "cosplay": "/cosplay",
    "asianporn": "/asianporn",
    "misc": "/misc",
}

EHENTAI_CATEGORY_DISPLAY: dict[str, str] = {
    "Doujinshi": "同人志",
    "Manga": "漫画",
    "Artist CG": "画师 CG",
    "Game CG": "游戏 CG",
    "Western": "西方",
    "Non-H": "非 H",
    "Image Set": "图集",
    "Cosplay": "Cosplay",
    "Asian Porn": "写真",
    "Misc": "杂项",
}

EHENTAI_KNOWN_NAMESPACES = {
    "artist",
    "character",
    "cosplayer",
    "female",
    "group",
    "language",
    "male",
    "mixed",
    "other",
    "parody",
    "reclass",
    "temp",
}

RASTER_MEDIA_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"}

ALLOWED_MEDIA_HOST_SUFFIXES = (
    "ehgt.org",
    "e-hentai.org",
    "exhentai.org",
    "hath.network",
)

GALLERY_LINK_RE = re.compile(
    r"https?://(?:e-hentai|exhentai)\.org/g/(\d+)/([0-9a-f]{10})/?",
    re.IGNORECASE,
)
SHOWPAGE_LINK_RE = re.compile(
    r"https?://(?:e-hentai|exhentai)\.org/s/([0-9a-f]+)/(\d+)-(\d+)",
    re.IGNORECASE,
)
SPRITE_STYLE_RE = re.compile(
    r"width\s*:\s*(\d+)px.*?height\s*:\s*(\d+)px.*?url\((['\"]?)([^)'\"]+)\3\)\s*(-?\d+)(?:px)?\s+(-?\d+)(?:px)?",
    re.IGNORECASE | re.DOTALL,
)
BG_URL_RE = re.compile(r"url\((['\"]?)([^)'\"]+)\1\)", re.IGNORECASE)
IMG_MAIN_RE = re.compile(r'<img\b[^>]*\bid=["\']img["\'][^>]*>', re.IGNORECASE)
ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
NL_RE = re.compile(r"return\s+nl\(\s*['\"]([^'\"]+)['\"]\s*\)", re.IGNORECASE)
IP_BAN_RE = re.compile(
    r"Your IP address has been temporarily banned.*?(?:expires in\s+([^.<]+))?",
    re.IGNORECASE | re.DOTALL,
)
FOUND_RESULTS_RE = re.compile(
    r"Found\s+(about\s+)?([\d,]+)\+?\s+results",
    re.IGNORECASE,
)
FAVCOUNT_RE = re.compile(r'id=["\']favcount["\'][^>]*>\s*([\d,]+)', re.IGNORECASE)
RATING_RE = re.compile(r'id=["\']rating_label["\'][^>]*>[^0-9]*([\d.]+)', re.IGNORECASE)
LIMITS_RE = re.compile(
    r"You are currently at\s*<strong>\s*([\d,]+)\s*</strong>\s*towards a limit of\s*<strong>\s*([\d,]+)\s*</strong>",
    re.IGNORECASE,
)


def parse_ehentai_url_or_id(value: str) -> tuple[int, str] | None:
    text = value.strip()
    if not text:
        return None
    match = GALLERY_LINK_RE.search(text)
    if match:
        return int(match.group(1)), match.group(2).lower()
    short = re.fullmatch(r"(?:g/)?(\d+)/([0-9a-f]{10})/?", text, re.IGNORECASE)
    if short:
        return int(short.group(1)), short.group(2).lower()
    return None


def parse_ehentai_tags(raw_tags: list[str] | None) -> list[dict[str, Any]]:
    tags: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for raw in raw_tags or []:
        if not isinstance(raw, str):
            continue
        cleaned = raw.strip()
        if not cleaned:
            continue
        namespace, sep, name = cleaned.partition(":")
        if sep and namespace.lower() in EHENTAI_KNOWN_NAMESPACES:
            ns = namespace.lower()
            value = name.strip()
        else:
            ns = "other"
            value = cleaned
        if not value:
            continue
        key = (ns, value.lower())
        if key in seen:
            continue
        seen.add(key)
        tag_type = map_ehentai_namespace_to_type(ns)
        tags.append(
            {
                "id": _stable_tag_id(ns, value),
                "type": tag_type,
                "namespace": ns,
                "name": value,
                "slug": f"{ns}:{value}",
                "display": value,
            }
        )
    return tags


def map_ehentai_namespace_to_type(namespace: str) -> str:
    ns = (namespace or "").lower()
    if ns in {"artist", "group", "parody", "character", "language"}:
        return ns
    if ns == "cosplayer":
        return "artist"
    return "tag"


def _stable_tag_id(namespace: str, name: str) -> int:
    # Deterministic negative/high ID so E-Hentai synthetic tags never collide with nhentai IDs.
    raw = f"eh:{namespace.lower()}:{name.strip().lower()}".encode("utf-8")
    value = 0x811C9DC5
    for byte in raw:
        value ^= byte
        value = (value * 0x01000193) & 0x7FFFFFFF
    return 1_000_000_000 + (value % 1_000_000_000)


def build_ehentai_search_query(
    query: str = "",
    language: str = "all",
    tag_names: list[str] | None = None,
) -> str:
    parts = [query.strip()] if query.strip() else []
    language_map = {
        "chinese": "chinese",
        "japanese": "japanese",
        "english": "english",
    }
    if language in language_map:
        parts.append(f"language:{language_map[language]}$")
    for raw_tag in tag_names or []:
        clause = _ehentai_tag_clause(raw_tag)
        if clause:
            parts.append(clause)
    return " ".join(parts).strip()


def _ehentai_tag_clause(raw_tag: str) -> str:
    raw = raw_tag.strip()
    if not raw:
        return ""
    excluded = raw.startswith("-")
    if excluded:
        raw = raw[1:].strip()
    namespace, sep, value = raw.partition(":")
    if sep and namespace.lower() in EHENTAI_KNOWN_NAMESPACES:
        ns = namespace.lower()
        val = value.replace("\\", "").replace('"', "").strip()
        if not val:
            return ""
        clause = f'{ns}:"{val}$"' if " " in val else f"{ns}:{val}$"
    elif sep and namespace.lower() == "tag":
        val = value.replace("\\", "").replace('"', "").strip()
        if not val:
            return ""
        clause = f'"{val}$"' if " " in val else f"{val}$"
    else:
        val = raw.replace("\\", "").replace('"', "").strip()
        if not val:
            return ""
        clause = f'"{val}"' if " " in val else val
    return f"-{clause}" if excluded else clause


class _ListAnchorParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.galleries: list[tuple[int, str]] = []
        self._seen: set[int] = set()
        self.next_cursor: str | None = None
        self.prev_cursor: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "a":
            return
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        href = attr_map.get("href", "")
        el_id = attr_map.get("id", "").lower()

        if el_id in {"unext", "dnext"} and href:
            parsed = urllib.parse.urlparse(href)
            params = urllib.parse.parse_qs(parsed.query)
            if params.get("next"):
                self.next_cursor = params["next"][0]
            return
        if el_id in {"uprev", "dprev"} and href:
            parsed = urllib.parse.urlparse(href)
            params = urllib.parse.parse_qs(parsed.query)
            if params.get("prev"):
                self.prev_cursor = params["prev"][0]
            return

        if not href:
            return
        match = GALLERY_LINK_RE.search(href)
        if match:
            gid = int(match.group(1))
            token = match.group(2).lower()
            if gid not in self._seen:
                self._seen.add(gid)
                self.galleries.append((gid, token))


def parse_ehentai_list_html(html: str) -> dict[str, Any]:
    parser = _ListAnchorParser()
    parser.feed(html)
    total: int | None = None
    total_approx = False
    found_match = FOUND_RESULTS_RE.search(html)
    if found_match:
        total_approx = bool(found_match.group(1)) or "+" in found_match.group(0)
        try:
            total = int(found_match.group(2).replace(",", ""))
        except ValueError:
            total = None
    return {
        "galleries": parser.galleries,
        "next_cursor": parser.next_cursor,
        "prev_cursor": parser.prev_cursor,
        "total": total,
        "total_approx": total_approx,
    }


class _GalleryCatalogParser(HTMLParser):
    """Parses E-Hentai gallery HTML for page links and thumbnail info (both sprite and direct)."""

    def __init__(self, expected_gid: int | None = None) -> None:
        super().__init__(convert_charrefs=True)
        self._expected_gid = expected_gid
        self.pages: list[dict[str, Any]] = []
        self._seen_pages: set[int] = set()
        self._current_link: dict[str, Any] | None = None
        self._link_depth = 0
        self._div_stack: list[dict[str, Any] | None] = []
        self._comments_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t == "div":
            if self._comments_depth > 0 or attr_map.get("id", "").lower() == "cdiv":
                self._comments_depth += 1
            style = attr_map.get("style", "")
            sprite = _parse_sprite_style(style)
            self._div_stack.append(sprite)
            if self._current_link is not None and sprite and not self._current_link.get("thumb_url"):
                self._current_link.update(sprite)
            return

        if t == "a":
            if self._comments_depth > 0:
                return
            href = attr_map.get("href", "")
            match = SHOWPAGE_LINK_RE.search(href)
            if match:
                ptoken = match.group(1).lower()
                gid = int(match.group(2))
                page_index = int(match.group(3))
                if self._expected_gid is not None and gid != self._expected_gid:
                    return
                if page_index not in self._seen_pages:
                    self._seen_pages.add(page_index)
                    entry: dict[str, Any] = {
                        "index": page_index,
                        "gid": gid,
                        "ptoken": ptoken,
                        "thumb_url": None,
                        "thumb_x": 0,
                        "thumb_y": 0,
                        "thumb_w": 0,
                        "thumb_h": 0,
                        "is_sprite": False,
                    }
                    # Check if an enclosing div already specified sprite coordinates (older gdtm layout).
                    for parent_sprite in reversed(self._div_stack):
                        if parent_sprite:
                            entry.update(parent_sprite)
                            break
                    self._current_link = entry
                    self._link_depth = 1
                    self.pages.append(entry)
                    return
            if self._current_link is not None:
                self._link_depth += 1
            return

        if t == "img" and self._current_link is not None:
            src = attr_map.get("src", "")
            if src and not self._current_link.get("thumb_url"):
                self._current_link["thumb_url"] = src
                self._current_link["is_sprite"] = False
                if attr_map.get("width") and attr_map["width"].isdigit():
                    self._current_link["thumb_w"] = int(attr_map["width"])
                if attr_map.get("height") and attr_map["height"].isdigit():
                    self._current_link["thumb_h"] = int(attr_map["height"])

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "div":
            if self._comments_depth > 0:
                self._comments_depth -= 1
            if self._div_stack:
                self._div_stack.pop()
            return
        if t == "a" and self._current_link is not None:
            self._link_depth -= 1
            if self._link_depth <= 0:
                self._current_link = None
                self._link_depth = 0


def _parse_sprite_style(style: str) -> dict[str, Any] | None:
    if not style or "url(" not in style.lower():
        return None
    match = SPRITE_STYLE_RE.search(style)
    if match:
        width = int(match.group(1))
        height = int(match.group(2))
        url = unescape(match.group(4).strip())
        offset_x = abs(int(match.group(5)))
        offset_y = abs(int(match.group(6)))
        return {
            "thumb_url": url,
            "thumb_x": offset_x,
            "thumb_y": offset_y,
            "thumb_w": width,
            "thumb_h": height,
            "is_sprite": True,
        }
    return None


def parse_ehentai_gallery_html(html: str, expected_gid: int | None = None) -> dict[str, Any]:
    parser = _GalleryCatalogParser(expected_gid=expected_gid)
    parser.feed(html)
    favorites = 0
    fav_match = FAVCOUNT_RE.search(html)
    if fav_match:
        try:
            favorites = int(fav_match.group(1).replace(",", ""))
        except ValueError:
            favorites = 0
    rating: float | None = None
    rating_match = RATING_RE.search(html)
    if rating_match:
        try:
            rating = float(rating_match.group(1))
        except ValueError:
            rating = None
    pages = sorted(parser.pages, key=lambda item: item["index"])
    return {
        "pages": pages,
        "favorites": favorites,
        "rating": rating,
    }


def parse_ehentai_showpage_html(html: str) -> dict[str, Any]:
    img_match = IMG_MAIN_RE.search(html)
    if not img_match:
        raise NhentaiApiError(502, "remote_error", "无法从 E-Hentai 页面解析图片地址")
    tag_html = img_match.group(0)
    attrs = {m.group(1).lower(): unescape(m.group(2) if m.group(2) is not None else (m.group(3) or "")) for m in ATTR_RE.finditer(tag_html)}
    img_url = attrs.get("src", "").strip()
    if not img_url:
        raise NhentaiApiError(502, "remote_error", "E-Hentai 页面未返回有效图片地址")
    if "509.gif" in img_url or "509s.gif" in img_url:
        raise NhentaiApiError(
            429,
            "quota_exceeded",
            "E-Hentai 图片浏览配额已耗尽（509）。请在设置中配置账号 Cookie 或稍后再试。",
            retry_after=300,
        )
    style = attrs.get("style", "")
    width = _extract_px(style, "width")
    height = _extract_px(style, "height")
    nl_match = NL_RE.search(html)
    nl = nl_match.group(1) if nl_match else None
    return {
        "url": img_url,
        "width": width,
        "height": height,
        "nl": nl,
    }


def parse_ehentai_home_limits_html(html: str) -> dict[str, int] | None:
    match = LIMITS_RE.search(html)
    if not match:
        return None
    try:
        return {
            "used": int(match.group(1).replace(",", "")),
            "limit": int(match.group(2).replace(",", "")),
        }
    except ValueError:
        return None


def _extract_px(style: str, prop: str) -> int | None:
    match = re.search(rf"\b{prop}\s*:\s*(\d+)px", style, re.IGNORECASE)
    return int(match.group(1)) if match else None


def _is_safe_media_url(url: str, allow_any_public_host: bool = False) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    try:
        if parsed.port == 0:
            return False
    except ValueError:
        return False
    host = parsed.hostname.lower().strip(".")
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            return False
        # H@H image servers can be public raw IP addresses returned directly by /s/...
        return allow_any_public_host
    except ValueError:
        pass
    if allow_any_public_host:
        return True
    return any(host == suffix or host.endswith(f".{suffix}") for suffix in ALLOWED_MEDIA_HOST_SUFFIXES)


def _check_resolved_host_public(url: str) -> None:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").strip("[]")
    if not host:
        raise NhentaiApiError(400, "validation_error", "无效的媒体 URL")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise NhentaiApiError(400, "validation_error", "拒绝访问内网媒体地址")
        return
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror:
        return
    for _family, _socktype, _proto, _canon, sockaddr in infos:
        try:
            ip = ipaddress.ip_address(sockaddr[0])
        except ValueError:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise NhentaiApiError(400, "validation_error", "拒绝访问内网媒体地址")


def _parse_ban_cooldown_seconds(text: str) -> int:
    hours = re.search(r"(\d+)\s*hour", text, re.IGNORECASE)
    minutes = re.search(r"(\d+)\s*minute", text, re.IGNORECASE)
    seconds = re.search(r"(\d+)\s*second", text, re.IGNORECASE)
    total = 0
    if hours:
        total += int(hours.group(1)) * 3600
    if minutes:
        total += int(minutes.group(1)) * 60
    if seconds:
        total += int(seconds.group(1))
    return max(60, min(total or 300, 3600))


class EhentaiClient:
    def __init__(self, user_agent: str, timeout: int = 30):
        self.user_agent = user_agent
        self.timeout = timeout
        self.use_exhentai = False
        self.ipb_member_id: str | None = None
        self.ipb_pass_hash: str | None = None
        self.igneous: str | None = None
        self.proxy_url: str | None = None

        self._lock = threading.RLock()
        self._http: httpx.Client | None = None
        self._http_refs: dict[int, int] = {}
        self._retired_http: dict[int, httpx.Client] = {}
        self._inflight_locks: dict[Any, tuple[threading.Lock, int]] = {}
        self._cache: dict[tuple[Any, ...], tuple[float, Any]] = {}
        self._sprite_cache: OrderedDict[str, tuple[float, bytes, str]] = OrderedDict()
        self._thumb_cache: OrderedDict[tuple[Any, ...], tuple[float, tuple[bytes, str]]] = OrderedDict()
        self._rate_limited_until = 0.0
        self._next_html_at = 0.0
        self._next_api_at = 0.0

    @property
    def base_url(self) -> str:
        if self.use_exhentai and self.has_exhentai_cookies:
            return EXHENTAI_BASE_URL
        return EHENTAI_BASE_URL

    @property
    def has_cookies(self) -> bool:
        return bool(self.ipb_member_id and self.ipb_pass_hash)

    @property
    def has_exhentai_cookies(self) -> bool:
        return bool(self.ipb_member_id and self.ipb_pass_hash and self.igneous)

    def configure(
        self,
        *,
        use_exhentai: bool = False,
        ipb_member_id: str | None = None,
        ipb_pass_hash: str | None = None,
        igneous: str | None = None,
        proxy_url: str | None = None,
    ) -> None:
        with self._lock:
            changed = (
                self.use_exhentai != bool(use_exhentai)
                or self.ipb_member_id != (ipb_member_id or None)
                or self.ipb_pass_hash != (ipb_pass_hash or None)
                or self.igneous != (igneous or None)
                or self.proxy_url != (proxy_url or None)
            )
            self.use_exhentai = bool(use_exhentai)
            self.ipb_member_id = ipb_member_id or None
            self.ipb_pass_hash = ipb_pass_hash or None
            self.igneous = igneous or None
            self.proxy_url = proxy_url or None
            if changed:
                self._retire_current_client_locked()
                self.clear_runtime_cache()

    def clear_runtime_cache(self) -> None:
        with self._lock:
            self._cache.clear()
            self._sprite_cache.clear()
            self._thumb_cache.clear()
            self._rate_limited_until = 0.0

    def runtime_stats(self) -> dict[str, Any]:
        with self._lock:
            now = time.monotonic()
            active_entries = sum(1 for expires_at, _ in self._cache.values() if expires_at > now)
            remaining = max(0, int(self._rate_limited_until - now))
            return {
                "host": urllib.parse.urlparse(self.base_url).hostname,
                "use_exhentai": self.use_exhentai,
                "cookies_configured": self.has_cookies,
                "exhentai_ready": self.has_exhentai_cookies,
                "proxy_configured": bool(self.proxy_url),
                "cache_entries": len(self._cache),
                "cache_active_entries": active_entries,
                "sprite_cache_entries": len(self._sprite_cache),
                "cooldown_active": remaining > 0,
                "cooldown_remaining_seconds": remaining,
            }

    def close(self) -> None:
        with self._lock:
            self._retire_current_client_locked()

    def _retire_current_client_locked(self) -> None:
        old = self._http
        if old is None:
            return
        self._http = None
        key = id(old)
        if self._http_refs.get(key, 0) <= 0:
            self._http_refs.pop(key, None)
            try:
                old.close()
            except Exception:
                pass
        else:
            self._retired_http[key] = old

    @staticmethod
    def media_proxy_url(url: str | None) -> str | None:
        if not url:
            return None
        return f"/api/discover/ehentai/media?url={urllib.parse.quote(url, safe='')}"

    def _client(self) -> httpx.Client:
        with self._lock:
            if self._http is None:
                kwargs: dict[str, Any] = {
                    "timeout": httpx.Timeout(self.timeout, connect=min(15.0, float(self.timeout))),
                    "follow_redirects": True,
                    "headers": {
                        "User-Agent": self.user_agent,
                        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8,ja;q=0.7",
                    },
                }
                if self.proxy_url:
                    kwargs["proxy"] = self.proxy_url
                self._http = httpx.Client(**kwargs)
            return self._http

    def _acquire_client(self) -> httpx.Client:
        with self._lock:
            client = self._client()
            key = id(client)
            self._http_refs[key] = self._http_refs.get(key, 0) + 1
            return client

    def _release_client(self, client: httpx.Client) -> None:
        to_close: httpx.Client | None = None
        with self._lock:
            key = id(client)
            remaining = self._http_refs.get(key, 0) - 1
            if remaining <= 0:
                self._http_refs.pop(key, None)
                to_close = self._retired_http.pop(key, None)
            else:
                self._http_refs[key] = remaining
        if to_close is not None:
            try:
                to_close.close()
            except Exception:
                pass

    @contextlib.contextmanager
    def _borrow_client(self):
        client = self._acquire_client()
        try:
            yield client
        finally:
            self._release_client(client)

    @contextlib.contextmanager
    def _singleflight(self, key: Any):
        with self._lock:
            entry = self._inflight_locks.get(key)
            if entry is None:
                flight_lock = threading.Lock()
                self._inflight_locks[key] = (flight_lock, 1)
            else:
                flight_lock, count = entry
                self._inflight_locks[key] = (flight_lock, count + 1)
        try:
            with flight_lock:
                yield
        finally:
            with self._lock:
                entry = self._inflight_locks.get(key)
                if entry is not None:
                    flight_lock, count = entry
                    if count <= 1:
                        self._inflight_locks.pop(key, None)
                    else:
                        self._inflight_locks[key] = (flight_lock, count - 1)

    @staticmethod
    def _host_matches(host: str, suffix: str) -> bool:
        return host == suffix or host.endswith(f".{suffix}")

    def _cookies_for_host(self, url: str) -> dict[str, str]:
        cookies: dict[str, str] = {"nw": "1"}
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme != "https":
            return cookies
        host = (parsed.hostname or "").lower()
        if self._host_matches(host, "e-hentai.org") or self._host_matches(host, "exhentai.org"):
            if self.ipb_member_id:
                cookies["ipb_member_id"] = self.ipb_member_id
            if self.ipb_pass_hash:
                cookies["ipb_pass_hash"] = self.ipb_pass_hash
            if self.igneous and self._host_matches(host, "exhentai.org"):
                cookies["igneous"] = self.igneous
        return cookies

    def _wait_slot(self, *, is_api: bool = False) -> None:
        with self._lock:
            now = time.monotonic()
            if self._rate_limited_until > now:
                remaining = max(1, int(self._rate_limited_until - now))
                raise NhentaiApiError(429, "rate_limited", f"E-Hentai 正在限流冷却，请 {remaining} 秒后重试", remaining)
            min_interval = 1.1 if is_api else 0.45
            target = self._next_api_at if is_api else self._next_html_at
            wait = max(0.0, target - now)
            scheduled = max(now, target) + min_interval
            if is_api:
                self._next_api_at = scheduled
            else:
                self._next_html_at = scheduled
        if wait > 0:
            time.sleep(wait)
            with self._lock:
                now = time.monotonic()
                if self._rate_limited_until > now:
                    remaining = max(1, int(self._rate_limited_until - now))
                    raise NhentaiApiError(429, "rate_limited", f"E-Hentai 正在限流冷却，请 {remaining} 秒后重试", remaining)

    def _cache_get(self, key: tuple[Any, ...]) -> Any | None:
        with self._lock:
            entry = self._cache.get(key)
            if not entry:
                return None
            expires_at, value = entry
            if expires_at <= time.monotonic():
                self._cache.pop(key, None)
                return None
            return value

    def _cache_set(self, key: tuple[Any, ...], value: Any, ttl: float) -> None:
        with self._lock:
            if len(self._cache) > 800:
                now = time.monotonic()
                expired = [k for k, (exp, _) in self._cache.items() if exp <= now]
                for k in expired:
                    self._cache.pop(k, None)
                if len(self._cache) > 800:
                    for k in list(self._cache.keys())[:200]:
                        self._cache.pop(k, None)
            self._cache[key] = (time.monotonic() + ttl, value)

    @staticmethod
    def _safe_transport_error(exc: Exception) -> str:
        """Return a user-facing error message without leaking Cookie headers or proxy credentials."""
        if isinstance(exc, httpx.TimeoutException):
            return "连接 E-Hentai 超时，请稍后重试或检查代理设置"
        if isinstance(exc, httpx.ProxyError):
            return "无法通过代理连接 E-Hentai，请检查代理地址与运行状态"
        if isinstance(exc, httpx.ConnectError):
            return "无法连接到 E-Hentai，请检查网络或代理设置"
        if isinstance(exc, (UnicodeEncodeError, ValueError, httpx.LocalProtocolError)):
            return "请求参数或 E-Hentai Cookie 格式无效，请检查是否包含非法字符"
        return "连接 E-Hentai 失败，请检查网络、代理或 Cookie 配置"

    def _request_html(self, url: str) -> str:
        self._wait_slot(is_api=False)
        with self._borrow_client() as client:
            try:
                response = client.get(
                    url,
                    cookies=self._cookies_for_host(url),
                    headers={"Referer": f"{self.base_url}/"},
                )
            except (httpx.HTTPError, UnicodeEncodeError, ValueError) as exc:
                raise NhentaiApiError(502, "remote_unreachable", self._safe_transport_error(exc)) from exc

        if response.status_code == 404:
            raise NhentaiApiError(404, "not_found", "E-Hentai 作品不存在或已被移除")
        if response.status_code == 429:
            self._set_cooldown(180)
            raise NhentaiApiError(429, "rate_limited", "E-Hentai 请求过于频繁，请稍后重试", 180)
        text = response.text
        ban_match = IP_BAN_RE.search(text)
        if ban_match:
            cooldown = _parse_ban_cooldown_seconds(ban_match.group(1) or text)
            self._set_cooldown(cooldown)
            raise NhentaiApiError(
                429,
                "rate_limited",
                f"当前 IP 被 E-Hentai 临时限流，请约 {cooldown} 秒后重试",
                cooldown,
            )
        content_type = (response.headers.get("content-type") or "").lower()
        if urllib.parse.urlparse(url).hostname == "exhentai.org" and (
            response.status_code == 403
            or "image/gif" in content_type
            or (response.status_code == 200 and len(response.content) < 200)
        ):
            raise NhentaiApiError(
                403,
                "remote_unauthorized",
                "ExHentai 返回受限页面（Sad Panda）。请检查 ipb_member_id、ipb_pass_hash 与 igneous Cookie。",
            )
        if response.status_code >= 400:
            raise NhentaiApiError(response.status_code, "remote_error", f"E-Hentai 返回 HTTP {response.status_code}")

        if "Key missing, or incorrect key provided." in text or "Gallery not available" in text:
            raise NhentaiApiError(404, "not_found", "E-Hentai 作品链接 Token 无效或作品不可用")
        return text

    def _set_cooldown(self, seconds: int) -> None:
        with self._lock:
            self._rate_limited_until = max(self._rate_limited_until, time.monotonic() + seconds)

    def fetch_gdata(self, pairs: list[tuple[int, str]]) -> dict[int, dict[str, Any]]:
        result: dict[int, dict[str, Any]] = {}
        missing: list[tuple[int, str]] = []
        for gid, token in pairs:
            cached = self._cache_get(("gdata", gid, token))
            if cached is not None:
                result[gid] = cached
            else:
                missing.append((gid, token))

        for offset in range(0, len(missing), 25):
            chunk = missing[offset : offset + 25]
            self._wait_slot(is_api=True)
            with self._borrow_client() as client:
                try:
                    response = client.post(
                        EHENTAI_API_URL,
                        json={
                            "method": "gdata",
                            "gidlist": [[gid, token] for gid, token in chunk],
                            "namespace": 1,
                        },
                        headers={"Content-Type": "application/json"},
                    )
                except (httpx.HTTPError, UnicodeEncodeError, ValueError) as exc:
                    raise NhentaiApiError(502, "remote_unreachable", self._safe_transport_error(exc)) from exc
            if response.status_code == 429 or response.status_code == 403:
                self._set_cooldown(180)
                raise NhentaiApiError(429, "rate_limited", "E-Hentai API 触发频率限制，请稍后再试", 180)
            if response.status_code >= 400:
                raise NhentaiApiError(response.status_code, "remote_error", f"E-Hentai API 返回 HTTP {response.status_code}")
            try:
                payload = response.json()
            except ValueError as exc:
                if IP_BAN_RE.search(response.text):
                    self._set_cooldown(300)
                    raise NhentaiApiError(429, "rate_limited", "当前 IP 被 E-Hentai 临时限流", 300) from exc
                raise NhentaiApiError(502, "remote_error", "E-Hentai API 返回非 JSON 响应") from exc
            if isinstance(payload, dict) and payload.get("error"):
                raise NhentaiApiError(502, "remote_error", str(payload["error"]))
            for item in payload.get("gmetadata") or []:
                if not isinstance(item, dict) or item.get("error"):
                    continue
                gid = int(item["gid"])
                token = str(item.get("token") or "")
                self._cache_set(("gdata", gid, token), item, ttl=1800)
                result[gid] = item
        return result

    def list_feed(
        self,
        *,
        query: str = "",
        category: str = "all",
        language: str = "all",
        min_rating: int | None = None,
        tag_names: list[str] | None = None,
        next_cursor: str | None = None,
        prev_cursor: str | None = None,
    ) -> dict[str, Any]:
        search_expr = build_ehentai_search_query(query, language, tag_names)
        path = EHENTAI_CATEGORY_PATHS.get(category.lower(), "/") if category and category != "all" else "/"
        params: dict[str, str] = {"inline_set": "dm_l"}
        if search_expr:
            params["f_search"] = search_expr
        if min_rating is not None and 2 <= min_rating <= 5:
            params["advsearch"] = "1"
            params["f_sr"] = "on"
            params["f_srdd"] = str(min_rating)
        if next_cursor:
            params["next"] = next_cursor
        elif prev_cursor:
            params["prev"] = prev_cursor

        cache_key = ("feed", self.base_url, path, tuple(sorted(params.items())))
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached

        url = f"{self.base_url}{path}?{urllib.parse.urlencode(params)}"
        html = self._request_html(url)
        parsed = parse_ehentai_list_html(html)
        pairs: list[tuple[int, str]] = parsed["galleries"]
        gdata_map = self.fetch_gdata(pairs) if pairs else {}
        items = [gdata_map[gid] for gid, _token in pairs if gid in gdata_map]
        payload = {
            "items": items,
            "next_cursor": parsed["next_cursor"],
            "prev_cursor": parsed["prev_cursor"],
            "total": parsed["total"],
            "total_approx": parsed["total_approx"],
            "query": search_expr,
            "host": urllib.parse.urlparse(self.base_url).hostname,
        }
        self._cache_set(cache_key, payload, ttl=180)
        return payload

    def popular(self) -> list[dict[str, Any]]:
        cache_key = ("popular", self.base_url)
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached
        url = f"{self.base_url}/popular?inline_set=dm_l"
        html = self._request_html(url)
        parsed = parse_ehentai_list_html(html)
        pairs: list[tuple[int, str]] = parsed["galleries"][:25]
        gdata_map = self.fetch_gdata(pairs) if pairs else {}
        items = [gdata_map[gid] for gid, _token in pairs if gid in gdata_map]
        self._cache_set(cache_key, items, ttl=300)
        return items

    def gallery_metadata(self, gid: int, token: str) -> dict[str, Any]:
        gdata_map = self.fetch_gdata([(gid, token)])
        item = gdata_map.get(gid)
        if not item:
            raise NhentaiApiError(404, "not_found", f"未找到 E-Hentai 作品 {gid}/{token}")
        return item

    def gallery_catalog_page(self, gid: int, token: str, catalog_page: int = 0) -> dict[str, Any]:
        catalog_page = max(0, int(catalog_page))
        cache_key = ("catalog", self.base_url, gid, token, catalog_page)
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached
        with self._singleflight(cache_key):
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached
            url = f"{self.base_url}/g/{gid}/{token}/?p={catalog_page}" if catalog_page > 0 else f"{self.base_url}/g/{gid}/{token}/"
            html = self._request_html(url)
            parsed = parse_ehentai_gallery_html(html, expected_gid=gid)
            self._cache_set(cache_key, parsed, ttl=1800)
            return parsed

    def get_page_entry(self, gid: int, token: str, page_index: int) -> dict[str, Any]:
        page_index = max(1, int(page_index))
        first = self.gallery_catalog_page(gid, token, 0)
        first_pages: list[dict[str, Any]] = first["pages"]
        if not first_pages:
            raise NhentaiApiError(404, "not_found", "无法解析该 E-Hentai 作品的页面列表")
        for entry in first_pages:
            if entry["index"] == page_index:
                return entry
        per_catalog_page = max(1, len(first_pages))
        catalog_page = (page_index - 1) // per_catalog_page
        catalog = self.gallery_catalog_page(gid, token, catalog_page)
        for entry in catalog["pages"]:
            if entry["index"] == page_index:
                return entry
        # Handle edge case where catalog_page shifted by 1 due to user profile settings.
        for candidate_page in (catalog_page - 1, catalog_page + 1):
            if candidate_page < 0:
                continue
            alt = self.gallery_catalog_page(gid, token, candidate_page)
            for entry in alt["pages"]:
                if entry["index"] == page_index:
                    return entry
        raise NhentaiApiError(404, "not_found", f"未找到第 {page_index} 页")

    def resolve_page_image(self, gid: int, token: str, page_index: int, retry: int = 0) -> dict[str, Any]:
        cache_key = ("showpage", self.base_url, gid, token, page_index)
        previous = self._cache_get(cache_key)
        if retry <= 0 and previous is not None:
            return previous
        entry = self.get_page_entry(gid, token, page_index)
        ptoken = entry["ptoken"]
        url = f"{self.base_url}/s/{ptoken}/{gid}-{page_index}"
        if retry > 0 and isinstance(previous, dict) and previous.get("nl"):
            url = f"{url}?nl={urllib.parse.quote(str(previous['nl']), safe='')}"
        html = self._request_html(url)
        resolved = parse_ehentai_showpage_html(html)
        self._cache_set(cache_key, resolved, ttl=600)
        return resolved

    def open_page_image(self, gid: int, token: str, page_index: int, retry: int = 0) -> tuple[str, str | None, Any]:
        resolved = self.resolve_page_image(gid, token, page_index, retry=retry)
        img_url = resolved["url"]
        if not _is_safe_media_url(img_url, allow_any_public_host=True):
            raise NhentaiApiError(400, "validation_error", "拒绝访问不安全的图片地址")
        _check_resolved_host_public(img_url)
        return self._stream_url(img_url, referer=f"{self.base_url}/", allow_any_public_host=True)

    def _thumb_cache_get(self, key: tuple[Any, ...]) -> tuple[bytes, str] | None:
        with self._lock:
            entry = self._thumb_cache.get(key)
            if not entry:
                return None
            expires_at, value = entry
            if expires_at <= time.monotonic():
                self._thumb_cache.pop(key, None)
                return None
            self._thumb_cache.move_to_end(key)
            return value

    def _thumb_cache_set(self, key: tuple[Any, ...], value: tuple[bytes, str], ttl: float) -> None:
        with self._lock:
            self._thumb_cache[key] = (time.monotonic() + ttl, value)
            self._thumb_cache.move_to_end(key)
            while len(self._thumb_cache) > 256:
                self._thumb_cache.popitem(last=False)

    def get_page_thumbnail(self, gid: int, token: str, page_index: int) -> tuple[bytes, str]:
        cache_key = ("page_thumb_bytes", gid, token, page_index)
        cached = self._thumb_cache_get(cache_key)
        if cached is not None:
            return cached
        entry = self.get_page_entry(gid, token, page_index)
        thumb_url = entry.get("thumb_url")
        if not thumb_url or not _is_safe_media_url(thumb_url, allow_any_public_host=True):
            raise NhentaiApiError(404, "not_found", f"第 {page_index} 页暂无缩略图")
        raw_bytes, media_type = self._fetch_sprite_bytes(thumb_url)
        if entry.get("is_sprite") and entry.get("thumb_w", 0) > 0 and entry.get("thumb_h", 0) > 0:
            x = max(0, int(entry.get("thumb_x", 0)))
            y = max(0, int(entry.get("thumb_y", 0)))
            w = int(entry["thumb_w"])
            h = int(entry["thumb_h"])
            try:
                with Image.open(io.BytesIO(raw_bytes)) as sheet:
                    box = (
                        min(x, max(0, sheet.width - 1)),
                        min(y, max(0, sheet.height - 1)),
                        min(x + w, sheet.width),
                        min(y + h, sheet.height),
                    )
                    cropped = sheet.crop(box)
                    if cropped.mode not in {"RGB", "L"}:
                        cropped = cropped.convert("RGB")
                    buf = io.BytesIO()
                    cropped.save(buf, format="JPEG", quality=85)
                    result = (buf.getvalue(), "image/jpeg")
            except (OSError, ValueError, Image.DecompressionBombError) as exc:
                with self._lock:
                    self._sprite_cache.pop(thumb_url, None)
                raise NhentaiApiError(502, "invalid_image", "无法解码 E-Hentai 缩略图") from exc
        else:
            result = (raw_bytes, media_type or "image/jpeg")
        self._thumb_cache_set(cache_key, result, ttl=1800)
        return result

    def _send_media_request(
        self,
        client: httpx.Client,
        url: str,
        *,
        referer: str,
        allow_any_public_host: bool,
        max_redirects: int = 5,
    ) -> httpx.Response:
        current_url = url
        for hop in range(max_redirects + 1):
            if not _is_safe_media_url(current_url, allow_any_public_host=allow_any_public_host):
                raise NhentaiApiError(400, "validation_error", "拒绝访问不安全的图片地址")
            _check_resolved_host_public(current_url)
            try:
                req = client.build_request(
                    "GET",
                    current_url,
                    cookies=self._cookies_for_host(current_url),
                    headers={"Referer": referer},
                )
                response = client.send(req, stream=True, follow_redirects=False)
            except (httpx.HTTPError, UnicodeEncodeError, ValueError) as exc:
                raise NhentaiApiError(502, "remote_unreachable", self._safe_transport_error(exc)) from exc
            if response.status_code in {301, 302, 303, 307, 308}:
                location = response.headers.get("location")
                response.close()
                if not location:
                    raise NhentaiApiError(502, "remote_error", "E-Hentai 图片重定向缺少目标地址")
                if hop >= max_redirects:
                    raise NhentaiApiError(502, "remote_error", "E-Hentai 图片重定向次数过多")
                current_url = urllib.parse.urljoin(current_url, location)
                continue
            if response.status_code < 400:
                media_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
                if media_type not in RASTER_MEDIA_TYPES:
                    response.close()
                    raise NhentaiApiError(502, "invalid_image", "E-Hentai 媒体响应不是支持的图片格式")
            return response
        raise NhentaiApiError(502, "remote_error", "E-Hentai 图片重定向次数过多")

    def _fetch_sprite_bytes(self, url: str) -> tuple[bytes, str]:
        with self._lock:
            cached = self._sprite_cache.get(url)
            if cached and cached[0] > time.monotonic():
                self._sprite_cache.move_to_end(url)
                return cached[1], cached[2]
        with self._singleflight(("sprite", url)):
            with self._lock:
                cached = self._sprite_cache.get(url)
                if cached and cached[0] > time.monotonic():
                    self._sprite_cache.move_to_end(url)
                    return cached[1], cached[2]
            max_sprite_bytes = 16 * 1024 * 1024
            with self._borrow_client() as client:
                response = self._send_media_request(
                    client,
                    url,
                    referer=f"{self.base_url}/",
                    allow_any_public_host=True,
                )
                try:
                    if response.status_code >= 400:
                        raise NhentaiApiError(response.status_code, "remote_error", f"缩略图返回 HTTP {response.status_code}")
                    chunks: list[bytes] = []
                    total = 0
                    try:
                        for chunk in response.iter_bytes(65536):
                            if not chunk:
                                continue
                            total += len(chunk)
                            if total > max_sprite_bytes:
                                raise NhentaiApiError(502, "invalid_image", "E-Hentai 缩略图体积过大")
                            chunks.append(chunk)
                    except httpx.HTTPError as exc:
                        raise NhentaiApiError(502, "remote_unreachable", self._safe_transport_error(exc)) from exc
                    data = b"".join(chunks)
                    media_type = (response.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
                finally:
                    response.close()
            if not media_type.lower().startswith("image/"):
                raise NhentaiApiError(502, "invalid_image", "E-Hentai 缩略图响应不是有效图片")
            with self._lock:
                self._sprite_cache[url] = (time.monotonic() + 900, data, media_type)
                self._sprite_cache.move_to_end(url)
                while len(self._sprite_cache) > 48:
                    self._sprite_cache.popitem(last=False)
            return data, media_type

    def open_media(self, url: str) -> tuple[str, str | None, Any]:
        if not _is_safe_media_url(url, allow_any_public_host=False):
            raise NhentaiApiError(400, "validation_error", "不允许的 E-Hentai 媒体域名")
        _check_resolved_host_public(url)
        return self._stream_url(url, referer=f"{self.base_url}/", allow_any_public_host=False)

    def _stream_url(
        self,
        url: str,
        *,
        referer: str,
        allow_any_public_host: bool = False,
    ) -> tuple[str, str | None, Any]:
        client = self._acquire_client()
        try:
            response = self._send_media_request(
                client,
                url,
                referer=referer,
                allow_any_public_host=allow_any_public_host,
            )
            if response.status_code >= 400:
                status = response.status_code
                response.close()
                raise NhentaiApiError(status, "remote_error", f"E-Hentai 图片返回 HTTP {status}")
        except BaseException:
            self._release_client(client)
            raise
        media_type = (response.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
        content_length = None if response.headers.get("content-encoding") else response.headers.get("content-length")

        def iterator():
            try:
                for chunk in response.iter_bytes(256 * 1024):
                    if chunk:
                        yield chunk
            finally:
                try:
                    response.close()
                finally:
                    self._release_client(client)

        return media_type, content_length, iterator()

    def verify(self) -> dict[str, Any]:
        host = urllib.parse.urlparse(self.base_url).hostname or "e-hentai.org"
        try:
            html = self._request_html(f"{self.base_url}/?inline_set=dm_l")
            parsed = parse_ehentai_list_html(html)
            count = len(parsed["galleries"])
            if not count and not re.search(
                r"""(?:class|id)\s*=\s*["'][^"']*\b(?:itg|gltc|searchbox)\b|No hits found""", html, re.I
            ):
                raise NhentaiApiError(502, "invalid_index", "无法识别 E-Hentai 首页内容")
            limits: dict[str, int] | None = None
            if self.has_cookies:
                try:
                    home_html = self._request_html(f"{EHENTAI_BASE_URL}/home.php")
                    limits = parse_ehentai_home_limits_html(home_html)
                except Exception:
                    limits = None
            return {
                "ok": True,
                "status_code": 200,
                "host": host,
                "gallery_count": count,
                "image_limits": limits,
                "message": f"连接 {host} 成功（首页读取到 {count} 部作品）",
            }
        except NhentaiApiError as exc:
            return {
                "ok": False,
                "status_code": exc.status_code,
                "host": host,
                "gallery_count": 0,
                "image_limits": None,
                "message": exc.message,
            }
        except Exception as exc:
            return {
                "ok": False,
                "status_code": None,
                "host": host,
                "gallery_count": 0,
                "image_limits": None,
                "message": self._safe_transport_error(exc),
            }
