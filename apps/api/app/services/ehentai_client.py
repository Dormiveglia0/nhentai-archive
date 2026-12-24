from __future__ import annotations

from collections import OrderedDict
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

ALLOWED_MEDIA_HOST_SUFFIXES = (
    "ehgt.org",
    "e-hentai.org",
    "exhentai.org",
    "hath.network",
    "ehtracker.org",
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
TORRENT_TABLE_RE = re.compile(r"<form\b[^>]*>.*?</form>", re.IGNORECASE | re.DOTALL)
TORRENT_GET_URL_RE = re.compile(
    r'href=["\'](https?://[^"\']*?(?:/get/\d+/([0-9a-f]{40})\.torrent|/torrent/[^"\']+))["\'][^>]*>([^<]+)</a>',
    re.IGNORECASE,
)
TORRENT_HASH_RE = re.compile(r"\b([0-9a-f]{40})\b", re.IGNORECASE)
TORRENT_FIELD_RE = {
    "posted": re.compile(r"Posted:\s*</span>\s*([^<]+)", re.IGNORECASE),
    "size": re.compile(r"Size:\s*</span>\s*([^<]+)", re.IGNORECASE),
    "seeds": re.compile(r"Seeds:\s*</span>\s*([\d,]+)", re.IGNORECASE),
    "peers": re.compile(r"Peers:\s*</span>\s*([\d,]+)", re.IGNORECASE),
    "downloads": re.compile(r"Downloads:\s*</span>\s*([\d,]+)", re.IGNORECASE),
    "uploader": re.compile(r"Uploader:\s*</span>\s*([^<]+)", re.IGNORECASE),
}


def parse_ehentai_torrents_html(html: str, gid: int) -> list[dict[str, Any]]:
    torrents: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    for block in TORRENT_TABLE_RE.findall(html):
        link_match = TORRENT_GET_URL_RE.search(block)
        if not link_match:
            continue
        url = unescape(link_match.group(1).strip())
        info_hash = (link_match.group(2) or "").lower()
        if not info_hash:
            hm = TORRENT_HASH_RE.search(url) or TORRENT_HASH_RE.search(block)
            info_hash = hm.group(1).lower() if hm else ""
        if not info_hash or info_hash in seen_hashes:
            continue
        seen_hashes.add(info_hash)
        name = unescape(link_match.group(3).strip())
        fields: dict[str, str] = {}
        for key, pattern in TORRENT_FIELD_RE.items():
            m = pattern.search(block)
            if m:
                fields[key] = unescape(m.group(1).strip())
        seeds = _safe_int(fields.get("seeds"))
        peers = _safe_int(fields.get("peers"))
        downloads = _safe_int(fields.get("downloads"))
        torrents.append(
            {
                "hash": info_hash,
                "name": name,
                "size_text": fields.get("size") or "",
                "size_bytes": _parse_size_text(fields.get("size") or ""),
                "seeds": seeds,
                "peers": peers,
                "downloads": downloads,
                "posted": fields.get("posted") or "",
                "uploader": fields.get("uploader") or "",
                "torrent_url": url,
                "magnet_url": f"magnet:?xt=urn:btih:{info_hash}&dn={urllib.parse.quote(name)}",
                "gid": gid,
            }
        )
    torrents.sort(key=lambda item: (item["seeds"], item["downloads"], item["posted"]), reverse=True)
    return torrents


def _safe_int(value: str | None) -> int:
    if not value:
        return 0
    try:
        return int(value.replace(",", "").strip())
    except ValueError:
        return 0


def _parse_size_text(text: str) -> int:
    match = re.search(r"([\d.]+)\s*(B|KiB|MiB|GiB|KB|MB|GB)", text, re.IGNORECASE)
    if not match:
        return 0
    num = float(match.group(1))
    unit = match.group(2).upper()
    scale = {
        "B": 1,
        "KB": 1000,
        "KIB": 1024,
        "MB": 1000**2,
        "MIB": 1024**2,
        "GB": 1000**3,
        "GIB": 1024**3,
    }.get(unit, 1)
    return int(num * scale)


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

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.pages: list[dict[str, Any]] = []
        self._seen_pages: set[int] = set()
        self._current_link: dict[str, Any] | None = None
        self._link_depth = 0
        self._div_stack: list[dict[str, Any] | None] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t == "div":
            style = attr_map.get("style", "")
            sprite = _parse_sprite_style(style)
            self._div_stack.append(sprite)
            if self._current_link is not None and sprite and not self._current_link.get("thumb_url"):
                self._current_link.update(sprite)
            return

        if t == "a":
            href = attr_map.get("href", "")
            match = SHOWPAGE_LINK_RE.search(href)
            if match:
                ptoken = match.group(1).lower()
                gid = int(match.group(2))
                page_index = int(match.group(3))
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
        if t == "div" and self._div_stack:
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


def parse_ehentai_gallery_html(html: str) -> dict[str, Any]:
    parser = _GalleryCatalogParser()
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
        self._cache: dict[tuple[Any, ...], tuple[float, Any]] = {}
        self._sprite_cache: OrderedDict[str, tuple[float, bytes]] = OrderedDict()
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
                if self._http is not None:
                    try:
                        self._http.close()
                    except Exception:
                        pass
                    self._http = None
                self.clear_runtime_cache()

    def clear_runtime_cache(self) -> None:
        with self._lock:
            self._cache.clear()
            self._sprite_cache.clear()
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
            if self._http is not None:
                try:
                    self._http.close()
                except Exception:
                    pass
                self._http = None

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

    def _cookies_for_host(self, url: str) -> dict[str, str]:
        cookies: dict[str, str] = {"nw": "1"}
        host = (urllib.parse.urlparse(url).hostname or "").lower()
        if host.endswith("e-hentai.org") or host.endswith("exhentai.org"):
            if self.ipb_member_id:
                cookies["ipb_member_id"] = self.ipb_member_id
            if self.ipb_pass_hash:
                cookies["ipb_pass_hash"] = self.ipb_pass_hash
            if self.igneous and host.endswith("exhentai.org"):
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

    def _request_html(self, url: str) -> str:
        self._wait_slot(is_api=False)
        client = self._client()
        try:
            response = client.get(
                url,
                cookies=self._cookies_for_host(url),
                headers={"Referer": f"{self.base_url}/"},
            )
        except httpx.HTTPError as exc:
            raise NhentaiApiError(502, "remote_unreachable", f"无法连接 E-Hentai：{exc}") from exc

        content_type = (response.headers.get("content-type") or "").lower()
        if "exhentai.org" in url and (response.status_code == 403 or "image/gif" in content_type or len(response.content) < 200):
            raise NhentaiApiError(
                401,
                "unauthorized",
                "ExHentai 返回受限页面（Sad Panda）。请检查 ipb_member_id、ipb_pass_hash 与 igneous Cookie。",
            )
        if response.status_code == 404:
            raise NhentaiApiError(404, "not_found", "E-Hentai 作品不存在或已被移除")
        if response.status_code == 429:
            self._set_cooldown(180)
            raise NhentaiApiError(429, "rate_limited", "E-Hentai 请求过于频繁，请稍后重试", 180)
        if response.status_code >= 400:
            raise NhentaiApiError(response.status_code, "remote_error", f"E-Hentai 返回 HTTP {response.status_code}")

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
            client = self._client()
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
            except httpx.HTTPError as exc:
                raise NhentaiApiError(502, "remote_unreachable", f"无法连接 E-Hentai API：{exc}") from exc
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

    def gallery_torrents(self, gid: int, token: str) -> list[dict[str, Any]]:
        clean_token = token.strip().lower()
        cache_key = ("torrents", self.base_url, gid, clean_token)
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached
        torrents: list[dict[str, Any]] = []
        try:
            url = f"{self.base_url}/gallerytorrents.php?gid={gid}&t={clean_token}"
            html = self._request_html(url)
            torrents = parse_ehentai_torrents_html(html, gid)
        except NhentaiApiError:
            torrents = []
        if not torrents:
            try:
                meta = self.gallery_metadata(gid, clean_token)
                for row in meta.get("torrents") or []:
                    if not isinstance(row, dict) or not row.get("hash"):
                        continue
                    h = str(row["hash"]).lower()
                    name = str(row.get("name") or f"{gid}.torrent")
                    size_bytes = _safe_int(str(row.get("fsize") or row.get("tsize") or "0"))
                    torrents.append(
                        {
                            "hash": h,
                            "name": name,
                            "size_text": "",
                            "size_bytes": size_bytes,
                            "seeds": 0,
                            "peers": 0,
                            "downloads": 0,
                            "posted": str(row.get("added") or ""),
                            "uploader": "",
                            "torrent_url": f"https://ehtracker.org/get/{gid}/{h}.torrent",
                            "magnet_url": f"magnet:?xt=urn:btih:{h}&dn={urllib.parse.quote(name)}",
                            "gid": gid,
                        }
                    )
            except NhentaiApiError:
                pass
        self._cache_set(cache_key, torrents, ttl=300)
        return torrents

    def download_torrent_file(self, url: str) -> bytes:
        if not _is_safe_media_url(url, allow_any_public_host=False):
            raise NhentaiApiError(400, "validation_error", "不允许的种子下载地址")
        _check_resolved_host_public(url)
        client = self._client()
        try:
            response = client.get(
                url,
                cookies=self._cookies_for_host(url),
                headers={"Referer": f"{self.base_url}/"},
            )
        except httpx.HTTPError as exc:
            raise NhentaiApiError(502, "remote_unreachable", f"无法下载种子文件：{exc}") from exc
        if response.status_code >= 400:
            raise NhentaiApiError(response.status_code, "remote_error", f"下载种子失败（HTTP {response.status_code}）")
        data = response.content
        if not data or not data.startswith(b"d"):
            raise NhentaiApiError(502, "remote_error", "远端返回的不是有效的 .torrent 文件")
        return data

    def gallery_catalog_page(self, gid: int, token: str, catalog_page: int = 0) -> dict[str, Any]:
        catalog_page = max(0, int(catalog_page))
        cache_key = ("catalog", self.base_url, gid, token, catalog_page)
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached
        url = f"{self.base_url}/g/{gid}/{token}/?p={catalog_page}" if catalog_page > 0 else f"{self.base_url}/g/{gid}/{token}/"
        html = self._request_html(url)
        parsed = parse_ehentai_gallery_html(html)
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
        return self._stream_url(img_url, referer=f"{self.base_url}/")

    def get_page_thumbnail(self, gid: int, token: str, page_index: int) -> tuple[bytes, str]:
        cache_key = ("page_thumb_bytes", gid, token, page_index)
        cached = self._cache_get(cache_key)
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
        else:
            result = (raw_bytes, media_type or "image/jpeg")
        self._cache_set(cache_key, result, ttl=1800)
        return result

    def _fetch_sprite_bytes(self, url: str) -> tuple[bytes, str]:
        with self._lock:
            cached = self._sprite_cache.get(url)
            if cached and cached[0] > time.monotonic():
                self._sprite_cache.move_to_end(url)
                return cached[1], "image/jpeg"
        _check_resolved_host_public(url)
        client = self._client()
        try:
            response = client.get(url, cookies=self._cookies_for_host(url), headers={"Referer": f"{self.base_url}/"})
        except httpx.HTTPError as exc:
            raise NhentaiApiError(502, "remote_unreachable", f"无法读取 E-Hentai 缩略图：{exc}") from exc
        if response.status_code >= 400:
            raise NhentaiApiError(response.status_code, "remote_error", f"缩略图返回 HTTP {response.status_code}")
        data = response.content
        media_type = (response.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
        with self._lock:
            self._sprite_cache[url] = (time.monotonic() + 900, data)
            self._sprite_cache.move_to_end(url)
            while len(self._sprite_cache) > 48:
                self._sprite_cache.popitem(last=False)
        return data, media_type

    def open_media(self, url: str) -> tuple[str, str | None, Any]:
        if not _is_safe_media_url(url, allow_any_public_host=False):
            raise NhentaiApiError(400, "validation_error", "不允许的 E-Hentai 媒体域名")
        _check_resolved_host_public(url)
        return self._stream_url(url, referer=f"{self.base_url}/")

    def _stream_url(self, url: str, *, referer: str) -> tuple[str, str | None, Any]:
        client = self._client()
        try:
            req = client.build_request(
                "GET",
                url,
                cookies=self._cookies_for_host(url),
                headers={"Referer": referer},
            )
            response = client.send(req, stream=True)
        except httpx.HTTPError as exc:
            raise NhentaiApiError(502, "remote_unreachable", f"无法读取 E-Hentai 图片：{exc}") from exc
        if response.status_code >= 400:
            status = response.status_code
            response.close()
            raise NhentaiApiError(status, "remote_error", f"E-Hentai 图片返回 HTTP {status}")
        media_type = (response.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
        content_length = response.headers.get("content-length")

        def iterator():
            try:
                for chunk in response.iter_bytes(256 * 1024):
                    if chunk:
                        yield chunk
            finally:
                response.close()

        return media_type, content_length, iterator()

    def verify(self) -> dict[str, Any]:
        host = urllib.parse.urlparse(self.base_url).hostname or "e-hentai.org"
        try:
            html = self._request_html(f"{self.base_url}/?inline_set=dm_l")
            parsed = parse_ehentai_list_html(html)
            count = len(parsed["galleries"])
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
                "message": str(exc),
            }
