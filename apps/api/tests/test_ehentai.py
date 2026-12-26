from __future__ import annotations

import io
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app.api.shared import remote
from app.config import Settings
from app.database import Database
from app.main import create_app
from app.services.ehentai_client import (
    EhentaiClient,
    _is_safe_media_url,
    build_ehentai_search_query,
    parse_ehentai_gallery_html,
    parse_ehentai_home_limits_html,
    parse_ehentai_list_html,
    parse_ehentai_showpage_html,
    parse_ehentai_tags,
    parse_ehentai_url_or_id,
)
from app.services.ehentai_discover_service import EhentaiDiscoverService
from app.services.library_service import LibraryService
from app.services.nhentai_client import NhentaiApiError, NhentaiClient
from app.services.reader_service import ReaderService
from app.services.settings_service import SettingsService


def _make_settings(tmp_path: Path) -> Settings:
    data_dir = tmp_path / "data"
    settings = Settings(
        data_dir=data_dir,
        database_path=data_dir / "app.db",
        nhentai_base_url="https://nhentai.net",
        nhentai_api_key=None,
        user_agent="nh-archive-test/1.0",
        request_timeout=10,
    )
    settings.ensure_directories()
    return settings


def _sample_gdata(gid: int = 3001234, token: str = "abcdef1234", filecount: int = 24) -> dict:
    return {
        "gid": gid,
        "token": token,
        "title": "[Circle Foo (Artist Bar)] Sample English Title [Chinese]",
        "title_jpn": "[サークルFoo (絵師Bar)] サンプル日本語タイトル [中国翻訳]",
        "category": "Doujinshi",
        "thumb": "https://ehgt.org/t/ab/cd/abcdef_250.jpg",
        "uploader": "uploader_one",
        "posted": "1730000000",
        "filecount": str(filecount),
        "filesize": 12_345_678,
        "expunged": False,
        "rating": "4.65",
        "tags": [
            "language:chinese",
            "language:translated",
            "artist:artist bar",
            "group:circle foo",
            "parody:original",
            "female:schoolgirl uniform",
            "other:full color",
        ],
    }


def test_parse_ehentai_url_and_query_builder():
    assert parse_ehentai_url_or_id("https://e-hentai.org/g/3001234/abcdef1234/") == (3001234, "abcdef1234")
    assert parse_ehentai_url_or_id("https://exhentai.org/g/999/0123456789") == (999, "0123456789")
    assert parse_ehentai_url_or_id("3001234/ABCDEF1234") == (3001234, "abcdef1234")
    assert parse_ehentai_url_or_id("not-a-gallery") is None

    expr = build_ehentai_search_query(
        query="touhou",
        language="chinese",
        tag_names=["female:schoolgirl uniform", "-male:yaoi", "artist:bar", "tag:full color"],
    )
    assert expr == 'touhou language:chinese$ female:"schoolgirl uniform$" -male:yaoi$ artist:bar$ "full color$"'


def test_parse_ehentai_list_html_extracts_ordered_unique_galleries_and_cursors():
    html = """
    <div class="searchtext"><p>Found about 12,340+ results.</p></div>
    <div class="searchnav">
      <a id="uprev" href="https://e-hentai.org/?prev=3001234&amp;f_search=touhou">&lt; Prev</a>
      <a id="unext" href="https://e-hentai.org/?next=3000900&amp;f_search=touhou">Next &gt;</a>
    </div>
    <table>
      <tr><td><a href="https://e-hentai.org/g/3001234/abcdef1234/">First</a></td></tr>
      <tr><td><a href="https://e-hentai.org/g/3001234/abcdef1234/">First Duplicate</a></td></tr>
      <tr><td><a href="https://e-hentai.org/g/3001200/0123456789/">Second</a></td></tr>
    </table>
    """
    parsed = parse_ehentai_list_html(html)
    assert parsed["galleries"] == [(3001234, "abcdef1234"), (3001200, "0123456789")]
    assert parsed["prev_cursor"] == "3001234"
    assert parsed["next_cursor"] == "3000900"
    assert parsed["total"] == 12340
    assert parsed["total_approx"] is True


def test_parse_ehentai_gallery_html_supports_sprite_and_direct_thumbs():
    html = """
    <td id="favcount">321 times</td>
    <td id="rating_label">Average: 4.78</td>
    <div id="gdt">
      <a href="https://e-hentai.org/s/1111111111/3001234-1">
        <div style="margin:1px auto 0; width:100px; height:140px; background:transparent url(https://ehgt.org/m/001/sprite.jpg) -100px 0px no-repeat"></div>
      </a>
      <div class="gdtl"><a href="https://e-hentai.org/s/2222222222/3001234-2">
        <img src="https://ehgt.org/t/ab/cd/page2_l.jpg" width="200" height="280" />
      </a></div>
    </div>
    """
    parsed = parse_ehentai_gallery_html(html)
    assert parsed["favorites"] == 321
    assert parsed["rating"] == pytest.approx(4.78)
    assert len(parsed["pages"]) == 2

    p1, p2 = parsed["pages"]
    assert p1["index"] == 1
    assert p1["ptoken"] == "1111111111"
    assert p1["is_sprite"] is True
    assert p1["thumb_url"] == "https://ehgt.org/m/001/sprite.jpg"
    assert (p1["thumb_x"], p1["thumb_y"], p1["thumb_w"], p1["thumb_h"]) == (100, 0, 100, 140)

    assert p2["index"] == 2
    assert p2["ptoken"] == "2222222222"
    assert p2["is_sprite"] is False
    assert p2["thumb_url"] == "https://ehgt.org/t/ab/cd/page2_l.jpg"
    assert (p2["thumb_w"], p2["thumb_h"]) == (200, 280)


def test_parse_ehentai_showpage_and_509_and_limits():
    ok_html = """
    <div id="i3">
      <a onclick="return load_image(2, 'next')">
        <img id="img" src="https://abc.hath.network:12345/h/xyz/keystamp=1/001.jpg" style="height:1280px;width:905px" />
      </a>
    </div>
    <a id="loadfail" href="#" onclick="return nl('54321-98765')">Reload</a>
    """
    resolved = parse_ehentai_showpage_html(ok_html)
    assert resolved["url"] == "https://abc.hath.network:12345/h/xyz/keystamp=1/001.jpg"
    assert resolved["width"] == 905
    assert resolved["height"] == 1280
    assert resolved["nl"] == "54321-98765"

    quota_html = '<img id="img" src="https://ehgt.org/g/509.gif" />'
    with pytest.raises(NhentaiApiError) as exc_info:
        parse_ehentai_showpage_html(quota_html)
    assert exc_info.value.status_code == 429
    assert exc_info.value.code == "quota_exceeded"

    limits_html = "You are currently at <strong>125</strong> towards a limit of <strong>5,000</strong>."
    assert parse_ehentai_home_limits_html(limits_html) == {"used": 125, "limit": 5000}


def test_media_url_safety_blocks_private_and_arbitrary_hosts():
    assert _is_safe_media_url("https://ehgt.org/t/a/b/c.jpg") is True
    assert _is_safe_media_url("https://s.exhentai.org/t/a/b/c.jpg") is True
    assert _is_safe_media_url("http://127.0.0.1/secret.jpg", allow_any_public_host=True) is False
    assert _is_safe_media_url("http://192.168.1.5/secret.jpg", allow_any_public_host=True) is False
    assert _is_safe_media_url("https://evil.example.com/a.jpg", allow_any_public_host=False) is False
    assert _is_safe_media_url("https://node.hath.network/h/1/001.jpg", allow_any_public_host=True) is True


def test_sprite_sheet_thumbnail_cropping():
    sheet = Image.new("RGB", (200, 140), color=(20, 30, 40))
    for x in range(100, 200):
        for y in range(140):
            sheet.putpixel((x, y), (220, 40, 40))
    buf = io.BytesIO()
    sheet.save(buf, format="PNG")
    sheet_bytes = buf.getvalue()

    client = EhentaiClient("test-ua")
    with patch.object(
        client,
        "get_page_entry",
        return_value={
            "index": 2,
            "ptoken": "2222222222",
            "thumb_url": "https://ehgt.org/m/001/sprite.jpg",
            "thumb_x": 100,
            "thumb_y": 0,
            "thumb_w": 100,
            "thumb_h": 140,
            "is_sprite": True,
        },
    ), patch.object(client, "_fetch_sprite_bytes", return_value=(sheet_bytes, "image/png")):
        cropped_bytes, media_type = client.get_page_thumbnail(3001234, "abcdef1234", 2)

    assert media_type == "image/jpeg"
    with Image.open(io.BytesIO(cropped_bytes)) as tile:
        assert tile.size == (100, 140)
        r, g, b = tile.getpixel((50, 70))
        assert r > 180 and g < 80 and b < 80


def test_ehentai_discover_dictionary_translation_and_reading_history(tmp_path: Path):
    settings = _make_settings(tmp_path)
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    db = Database(settings.database_path)
    db.init_schema()
    db.execute(
        """
        INSERT INTO local_tag_dictionary (original_text, normalized_key, zh_name, tag_type, status)
        VALUES ('schoolgirl uniform', 'schoolgirl uniform', '水手服', 'tag', 'configured')
        """
    )

    client = EhentaiClient("test-ua")
    service = EhentaiDiscoverService(db, client)
    meta = _sample_gdata(gid=3001234, token="abcdef1234", filecount=18)

    with patch.object(
        client,
        "list_feed",
        return_value={
            "items": [meta],
            "next_cursor": "3001200",
            "prev_cursor": None,
            "total": 42,
            "total_approx": False,
            "query": "language:chinese$",
            "host": "e-hentai.org",
        },
    ):
        feed = service.feed(language="chinese")

    assert feed["remote"] == "ehentai"
    assert feed["next_cursor"] == "3001200"
    assert len(feed["result"]) == 1
    item = feed["result"][0]
    assert item["gallery_id"] == 3001234
    assert item["remote_token"] == "abcdef1234"
    assert item["category_display"] == "同人志"
    tag_displays = {t["name"]: t["display"] for t in item["tags"]}
    assert tag_displays["schoolgirl uniform"] == "水手服"
    assert tag_displays["chinese"] == "中文"

    with patch.object(client, "gallery_metadata", return_value=meta), patch.object(
        client,
        "gallery_catalog_page",
        return_value={"pages": [{"index": 1, "ptoken": "1111111111", "thumb_w": 100, "thumb_h": 140}], "favorites": 88, "rating": 4.7},
    ):
        detail = service.gallery(3001234, "abcdef1234")

    assert detail["remote"] == "ehentai"
    assert detail["page_count"] == 18
    assert len(detail["pages"]) == 18
    assert detail["pages"][0]["url"] == "/api/discover/ehentai/galleries/3001234/abcdef1234/pages/1"
    assert detail["pages"][0]["thumb_url"] == "/api/discover/ehentai/galleries/3001234/abcdef1234/pages/1/thumb"
    assert detail["favorites"] == 88

    reader = ReaderService(db)
    session = reader.start_ehentai_session(3001234, "abcdef1234", "eh-session-key-12345", 1)
    updated = reader.update_ehentai_session(3001234, session["id"], 45, 9, finished=False)
    assert updated["last_page_index"] == 9
    assert reader.get_ehentai_state(3001234) == {"page_index": 9, "page_count": 18}

    library = LibraryService(db)
    history = library.reading_history()
    assert history["total"] == 1
    entry = history["result"][0]
    assert entry["reader_kind"] == "ehentai"
    assert entry["id"] == 3001234
    assert entry["remote_token"] == "abcdef1234"
    assert entry["last_page_index"] == 9
    assert entry["progress_percent"] == 50
    assert entry["thumbnail_url"].startswith("/api/discover/ehentai/media?url=")


def test_ehentai_settings_never_expose_secret_cookies_and_mask_proxy(tmp_path: Path):
    settings = _make_settings(tmp_path)
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    db = Database(settings.database_path)
    db.init_schema()
    nh_client = NhentaiClient("https://nhentai.net", "test-ua")
    eh_client = EhentaiClient("test-ua")
    svc = SettingsService(db, settings, nh_client, ehentai_client=eh_client)

    updated = svc.patch(
        {
            "ehentai": {
                "use_exhentai": True,
                "ipb_member_id": "123456",
                "ipb_pass_hash": "supersecretpasshash",
                "igneous": "secretigneous",
                "proxy_url": "http://user:topsecret@127.0.0.1:7890",
            }
        }
    )
    eh_cfg = updated["ehentai"]
    assert eh_cfg["use_exhentai"] is True
    assert eh_cfg["host"] == "exhentai.org"
    assert eh_cfg["cookies_configured"] is True
    assert eh_cfg["igneous_configured"] is True
    assert "supersecretpasshash" not in str(updated)
    assert "secretigneous" not in str(updated)
    assert "topsecret" not in eh_cfg["proxy_url"]
    assert eh_cfg["proxy_url"] == "http://***@127.0.0.1:7890"
    for proxy in ("https://secret@localhost:7890", "http://localhost:7890/secret?key=secret"):
        result = svc.patch({"ehentai": {"proxy_url": proxy}})
        assert "secret" not in result["ehentai"]["proxy_url"]
        assert "***" in result["ehentai"]["proxy_url"]
    assert eh_client.base_url == "https://exhentai.org"

    with pytest.raises(ValueError):
        svc.patch({"ehentai": {"proxy_url": "ftp://invalid.proxy"}})

    cleared = svc.patch({"ehentai": {"clear_cookies": True, "clear_proxy": True}})
    assert cleared["ehentai"]["cookies_configured"] is False
    assert cleared["ehentai"]["proxy_configured"] is False
    assert eh_client.base_url == "https://e-hentai.org"


def test_ehentai_http_routes_roundtrip():
    app = create_app(enforce_auth=False)
    http = TestClient(app)
    from app.container import services

    meta = _sample_gdata(gid=3005555, token="deadbeef01", filecount=5)
    with patch.object(
        services.ehentai_client,
        "list_feed",
        return_value={
            "items": [meta],
            "next_cursor": "3005500",
            "prev_cursor": None,
            "total": 100,
            "total_approx": True,
            "query": "test",
            "host": "e-hentai.org",
        },
    ):
        resp = http.get("/api/discover/ehentai/feed?q=test")
        assert resp.status_code == 200
        data = resp.json()
        assert data["remote"] == "ehentai"
        assert data["result"][0]["gallery_id"] == 3005555
        assert data["next_cursor"] == "3005500"

    with patch.object(services.ehentai_client, "gallery_metadata", return_value=meta), patch.object(
        services.ehentai_client,
        "gallery_catalog_page",
        return_value={"pages": [{"index": 1, "ptoken": "1111111111", "thumb_w": 100, "thumb_h": 140}], "favorites": 12, "rating": 4.5},
    ):
        resp = http.get("/api/discover/ehentai/galleries/3005555/deadbeef01")
        assert resp.status_code == 200
        assert resp.json()["page_count"] == 5

    start = http.post(
        "/api/discover/ehentai/galleries/3005555/deadbeef01/reading-sessions",
        json={"session_key": "http-eh-session-001", "page_index": 2},
    )
    assert start.status_code == 200
    sid = start.json()["id"]

    patch_resp = http.patch(
        f"/api/discover/ehentai/galleries/3005555/reading-sessions/{sid}",
        json={"duration_seconds": 30, "page_index": 4, "finished": False},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["last_page_index"] == 4

    state_resp = http.get("/api/discover/ehentai/galleries/3005555/reader-state")
    assert state_resp.status_code == 200
    assert state_resp.json() == {"page_index": 4, "page_count": 5}

    runtime_resp = http.get("/api/settings/ehentai/runtime")
    assert runtime_resp.status_code == 200
    assert runtime_resp.json()["host"] in {"e-hentai.org", "exhentai.org"}


def test_parse_ehentai_tags_deterministic_ids():
    tags_a = parse_ehentai_tags(["female:glasses", "artist:foo", "language:chinese"])
    tags_b = parse_ehentai_tags(["female:glasses", "artist:foo", "language:chinese"])
    assert [t["id"] for t in tags_a] == [t["id"] for t in tags_b]
    assert tags_a[0]["type"] == "tag"
    assert tags_a[0]["namespace"] == "female"
    assert tags_a[1]["type"] == "artist"
    assert tags_a[2]["type"] == "language"


def test_gallery_catalog_page_url_omits_nw_query_param():
    client = EhentaiClient("test-ua")
    seen_urls: list[str] = []

    def fake_request(url: str) -> str:
        seen_urls.append(url)
        return '<div id="gdt"></div>'

    with patch.object(client, "_request_html", side_effect=fake_request):
        client.gallery_catalog_page(4427756, "106ea3d160", 0)
        client.gallery_catalog_page(4427756, "106ea3d160", 1)

    assert seen_urls == [
        "https://e-hentai.org/g/4427756/106ea3d160/",
        "https://e-hentai.org/g/4427756/106ea3d160/?p=1",
    ]


def _make_sample_png_bytes(color=(180, 60, 60)) -> bytes:
    img = Image.new("RGB", (64, 96), color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_manual_ehentai_metadata_scrape_and_bind_excludes_auto_scrape(tmp_path: Path):
    import zipfile
    from app.services.archive_service import ArchiveService
    from app.services.dictionary_service import DictionaryService
    from app.services.discover_service import DiscoverService
    from app.services.metadata_refresh_service import MetadataRefreshService

    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    db.execute(
        """
        INSERT INTO local_tag_dictionary (original_text, normalized_key, zh_name, tag_type, status)
        VALUES ('schoolgirl uniform', 'schoolgirl uniform', '水手服', 'tag', 'configured')
        """
    )

    sample_cbz = tmp_path / "local.cbz"
    with zipfile.ZipFile(sample_cbz, "w") as zf:
        zf.writestr("001.png", _make_sample_png_bytes((120, 140, 160)))
        zf.writestr("002.png", _make_sample_png_bytes((160, 140, 120)))

    nh_client = NhentaiClient("https://nhentai.net", "test-ua")
    eh_client = EhentaiClient("test-ua")
    archive = ArchiveService(db, settings)
    discover = DiscoverService(db, nh_client)
    eh_discover = EhentaiDiscoverService(db, eh_client)
    dictionary = DictionaryService(db, nh_client)
    refresh = MetadataRefreshService(db, nh_client, discover, dictionary, archive.libraries, archive, eh_client, eh_discover)

    work_id = archive.ingest_cbz(sample_cbz, "local", "Unbound Local Work", None, {})
    meta = _sample_gdata(gid=3001234, token="abcdef1234", filecount=2)

    with patch.object(eh_client, "gallery_metadata", return_value=meta), patch.object(
        refresh, "_ehentai_cover", return_value={"status": "unavailable", "score": None, "reason": "test"}
    ):
        preview = refresh.preview(
            [work_id],
            queries={work_id: "https://e-hentai.org/g/3001234/abcdef1234/"},
            bind=True,
            provider="ehentai",
        )
        row = preview["result"][0]
        assert row["provider"] == "ehentai"
        assert len(row["candidates"]) == 1
        cand = row["candidates"][0]
        assert cand["remote"] == "ehentai"
        assert cand["remote_token"] == "abcdef1234"
        assert cand["automatic_eligible"] is False
        assert cand["eligible"] is True

        # Automatic binding for E-Hentai must always be rejected.
        with pytest.raises(ValueError):
            refresh._apply_one({**cand, "work_id": work_id, "version": row["version"], "bind": True}, automatic=True)

        applied = refresh.apply([{**cand, "work_id": work_id, "version": row["version"], "bind": True}])
        assert applied["result"][0]["status"] == "updated"
        assert applied["result"][0]["bound"] is True

    work = db.fetchone("SELECT * FROM works WHERE id = ?", (work_id,))
    assert work["ehentai_gid"] == 3001234
    assert work["ehentai_token"] == "abcdef1234"
    assert work["remote"] == "ehentai"
    tags = db.fetchall("SELECT * FROM work_tags WHERE work_id = ? AND source = 'ehentai'", (work_id,))
    assert any(t["remote_name"] == "schoolgirl uniform" and t["dictionary_id"] is not None for t in tags)

    # E-Hentai feed now recognizes this work as imported!
    with patch.object(
        eh_client,
        "list_feed",
        return_value={"items": [meta], "next_cursor": None, "prev_cursor": None, "total": 1, "total_approx": False, "query": "", "host": "e-hentai.org"},
    ):
        feed = eh_discover.feed()
        assert feed["result"][0]["imported"] is True
        assert feed["result"][0]["work_id"] == work_id


def test_ehentai_direct_download_packs_cbz_migrates_and_cleans_tmp(tmp_path: Path):
    import zipfile
    from app.services.archive_service import ArchiveService
    from app.services.dictionary_service import DictionaryService
    from app.services.ehentai_import_service import EhentaiImportService
    from app.services.job_service import JobService

    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    nh_client = NhentaiClient("https://nhentai.net", "test-ua")
    eh_client = EhentaiClient("test-ua")
    archive = ArchiveService(db, settings)
    jobs = JobService(db)
    dictionary = DictionaryService(db, nh_client)
    eh_discover = EhentaiDiscoverService(db, eh_client)
    importer = EhentaiImportService(settings, eh_client, eh_discover, jobs, archive, dictionary)

    meta = _sample_gdata(gid=3008888, token="fedcba9876", filecount=2)
    job = jobs.create(
        "ehentai_import",
        {"remote": "ehentai", "gallery_id": 3008888, "remote_token": "fedcba9876"},
    )

    attempts = []

    def interrupted_stream():
        yield b"partial"
        raise httpx.ReadError("connection dropped")

    def fake_open_page(_gid, _tok, page_idx, retry=0):
        attempts.append((page_idx, retry))
        if page_idx == 1 and retry == 0:
            return "image/jpeg", None, interrupted_stream()
        if page_idx == 1 and retry == 1:
            return "image/jpeg", None, iter([b"<html>error</html>"])
        body = _make_sample_png_bytes((page_idx * 80, 90, 120))
        return "image/jpeg", str(len(body)), iter([body])

    with patch.object(eh_client, "gallery_metadata", return_value=meta), patch.object(
        eh_client, "open_page_image", side_effect=fake_open_page
    ), patch("app.services.ehentai_import_service.time.sleep"):
        importer._run_direct_import(job["id"])

    assert attempts == [(1, 0), (1, 1), (1, 2), (2, 0)]
    finished = jobs.get(job["id"])
    assert finished["status"] == "completed", finished["error"]
    work = db.fetchone("SELECT * FROM works WHERE ehentai_gid = 3008888")
    assert work is not None
    assert work["page_count"] == 2
    cbz_files = [p for p in settings.library_dir.glob("*.cbz") if "[eh-3008888].cbz" in p.name]
    assert len(cbz_files) == 1
    with zipfile.ZipFile(cbz_files[0]) as zf:
        assert {"ComicInfo.xml", "0001.png", "0002.png"} <= set(zf.namelist())
    assert list(settings.tmp_dir.glob("eh-direct-*")) == []


@pytest.mark.parametrize("code,status", [("unauthorized", 403), ("remote_unauthorized", 403), ("remote_error", 502)])
def test_remote_401_does_not_request_local_login(code, status):
    def fail():
        raise NhentaiApiError(401, code, "remote")

    with pytest.raises(HTTPException) as error:
        remote(fail)
    assert error.value.status_code == status
    assert not error.value.headers


@pytest.mark.parametrize("status,body,expected,code", [
    (200, "Sad Panda", 403, "remote_unauthorized"),
    (404, "missing", 404, "not_found"),
    (429, "slow down", 429, "rate_limited"),
    (403, "Your IP address has been temporarily banned", 429, "rate_limited"),
])
def test_exhentai_short_response_classification(status, body, expected, code):
    client = EhentaiClient("test-ua")
    with patch.object(client, "_client") as transport:
        transport.return_value.get.return_value = httpx.Response(status, text=body)
        with pytest.raises(NhentaiApiError) as error:
            client._request_html("https://exhentai.org/")
    assert (error.value.status_code, error.value.code) == (expected, code)


@pytest.mark.parametrize("html,ok", [("", False), ("<html>blocked</html>", False), ('<table class="itg gltc"></table>', True)])
def test_verify_requires_recognizable_index(html, ok):
    client = EhentaiClient("test-ua")
    with patch.object(client, "_request_html", return_value=html):
        assert client.verify()["ok"] is ok


def test_rejected_settings_patch_is_atomic_and_cookie_change_invalidates_verify(tmp_path):
    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    svc = SettingsService(db, settings, NhentaiClient(settings.nhentai_base_url, "test-ua"))
    svc.patch({"ehentai": {"igneous": "old"}})
    db.execute("INSERT INTO settings(key, value) VALUES ('ehentai.last_verify', ?)", ('{"ok":true}',))
    before = db.fetchall("SELECT * FROM settings ORDER BY key")
    payload = {"nhentai_api_key": "new", "ehentai": {"igneous": "new"}}
    with pytest.raises(ValueError):
        svc.patch({**payload, "ehentai": {"igneous": "new", "proxy_url": "ftp://invalid"}})
    with pytest.raises(ValueError):
        svc.patch({**payload, "downloads": {"default_library_id": -1}})
    with patch("importlib.util.find_spec", return_value=None), pytest.raises(ValueError, match="SOCKS"):
        svc.patch({"ehentai": {"proxy_url": "socks5://localhost:1080"}})
    assert db.fetchall("SELECT * FROM settings ORDER BY key") == before

    db.execute("""CREATE TRIGGER reject_credential BEFORE UPDATE ON settings
                  WHEN NEW.key = 'ehentai.igneous' BEGIN SELECT RAISE(ABORT, 'failed'); END""")
    with pytest.raises(sqlite3.IntegrityError):
        svc.patch(payload)
    assert db.fetchall("SELECT * FROM settings ORDER BY key") == before
    db.execute("DROP TRIGGER reject_credential")
    assert svc.patch(payload)["ehentai"]["last_verify"] is None


def test_ehentai_statistics_distinguish_sources_and_follow_library_binding(tmp_path):
    db = Database(_make_settings(tmp_path).database_path)
    db.init_schema()
    meta = _sample_gdata()
    EhentaiDiscoverService(db, EhentaiClient("test-ua")).cache_gallery(meta)
    db.execute("""INSERT INTO ehentai_reading_sessions(client_key, gid, token, title, duration_seconds)
                  VALUES ('eh', ?, ?, '', 45)""", (meta["gid"], meta["token"]))
    db.execute("""INSERT INTO remote_reading_sessions(client_key, gallery_id, title, duration_seconds)
                  VALUES ('nh', ?, 'Other', 10)""", (meta["gid"],))
    db.init_schema()
    library = LibraryService(db)
    stats = library.statistics()
    assert stats["overview"]["works_read"] == 2
    assert stats["overview"]["total_seconds"] == 55
    assert [(r["source"], r["title"]) for r in stats["top_by_time"]] == [
        ("ehentai", meta["title"]), ("remote", "Other")
    ]
    assert db.fetchone("SELECT page_count FROM reading_session_events WHERE source = 'ehentai'")["page_count"] == 24

    work_id = db.execute("""INSERT INTO works(title, source, ehentai_gid, ehentai_token)
                            VALUES ('Bound', 'local', ?, ?)""", (meta["gid"], meta["token"])).lastrowid
    for work in (library.work(work_id), library.search()["result"][0]):
        assert (work["ehentai_gid"], work["ehentai_token"]) == (meta["gid"], meta["token"])
    assert library.statistics()["top_by_time"][0]["work_id"] == work_id


def test_ehentai_verify_sanitizes_malformed_cookie_transport_error():
    """Malformed cookies must never leak plaintext credentials into verify messages."""
    client = EhentaiClient("test-ua")
    secret_cookie = "super_secret_hash_value\nmalformed"
    client.configure(
        use_exhentai=False,
        ipb_member_id="123456",
        ipb_pass_hash=secret_cookie,
        igneous=None,
        proxy_url=None,
    )
    result = client.verify()
    assert result["ok"] is False
    assert secret_cookie not in result["message"]
    assert "super_secret_hash_value" not in result["message"]


def test_settings_patch_rejects_malformed_cookie_values(tmp_path):
    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    service = SettingsService(
        db,
        settings,
        NhentaiClient(settings.nhentai_base_url, "test-ua"),
        ehentai_client=EhentaiClient("test-ua"),
    )

    with pytest.raises(ValueError, match="非法字符"):
        service.patch({"ehentai": {"ipb_pass_hash": "bad value\nwith newline"}})
    assert db.fetchone("SELECT value FROM settings WHERE key = 'ehentai.ipb_pass_hash'") is None


def test_verify_ehentai_does_not_overwrite_newer_config_revision(tmp_path):
    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    eh_client = EhentaiClient("test-ua")
    service = SettingsService(
        db,
        settings,
        NhentaiClient(settings.nhentai_base_url, "test-ua"),
        ehentai_client=eh_client,
    )

    def racing_verify():
        # Simulate user saving new ExHentai config while verify() is in-flight
        service.patch({"ehentai": {"use_exhentai": True}})
        return {
            "ok": True,
            "status_code": 200,
            "host": "e-hentai.org",
            "gallery_count": 25,
            "image_limits": None,
            "message": "stale ok",
        }

    eh_client.verify = racing_verify  # type: ignore[method-assign]
    service.verify_ehentai()
    assert service.get()["ehentai"]["last_verify"] is None


def test_ehentai_import_retry_rejects_when_active_job_or_bound_work_exists(tmp_path):
    from app.services.archive_service import ArchiveService
    from app.services.dictionary_service import DictionaryService
    from app.services.ehentai_import_service import EhentaiImportService
    from app.services.job_service import JobService

    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    nh_client = NhentaiClient("https://nhentai.net", "test-ua")
    eh_client = EhentaiClient("test-ua")
    archive = ArchiveService(db, settings)
    jobs = JobService(db)
    dictionary = DictionaryService(db, nh_client)
    eh_discover = EhentaiDiscoverService(db, eh_client)
    importer = EhentaiImportService(settings, eh_client, eh_discover, jobs, archive, dictionary)

    failed = jobs.create(
        "ehentai_import",
        {"remote": "ehentai", "gallery_id": 555001, "remote_token": "abcdef1234", "library_id": 1},
    )
    jobs.fail(failed["id"], "network error")

    active = jobs.create(
        "ehentai_import",
        {"remote": "ehentai", "gallery_id": 555001, "remote_token": "abcdef1234", "library_id": 1},
    )
    with pytest.raises(ValueError, match="进行中"):
        importer.retry_job(failed["id"])

    jobs.fail(active["id"], "cancelled")
    db.execute(
        "INSERT INTO works (title, source, page_count, ehentai_gid, ehentai_token) VALUES (?, 'ehentai_import', 10, ?, ?)",
        ("Existing EH Work", 555001, "abcdef1234"),
    )
    with pytest.raises(ValueError, match="已在本地库"):
        importer.retry_job(failed["id"])


def test_reading_statistics_exposes_ehentai_remote_token(tmp_path):
    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    library = LibraryService(db)

    db.execute(
        """
        INSERT INTO ehentai_reading_sessions (client_key, gid, token, title, page_count, duration_seconds, last_page_index)
        VALUES ('eh-stat-1', 777888, 'a1b2c3d4e5', 'Unbound EH Work', 24, 180, 12)
        """
    )
    stats = library.statistics(days=30)
    assert stats["top_by_time"][0]["source"] == "ehentai"
    assert stats["top_by_time"][0]["remote_gallery_id"] == 777888
    assert stats["top_by_time"][0]["remote_token"] == "a1b2c3d4e5"
    assert stats["recent_sessions"][0]["source"] == "ehentai"
    assert stats["recent_sessions"][0]["remote_token"] == "a1b2c3d4e5"


def test_ehentai_cookies_do_not_leak_to_spoofed_domain_suffix():
    client = EhentaiClient("test-ua")
    client.configure(
        use_exhentai=True,
        ipb_member_id="12345",
        ipb_pass_hash="secret-hash",
        igneous="secret-ig",
    )
    spoofed = client._cookies_for_host("https://evil-exhentai.org/img.jpg")
    assert spoofed == {"nw": "1"}
    spoofed_eh = client._cookies_for_host("https://not-e-hentai.org/img.jpg")
    assert spoofed_eh == {"nw": "1"}
    ex = client._cookies_for_host("https://exhentai.org/g/1/abc/")
    assert ex["ipb_member_id"] == "12345"
    assert ex["igneous"] == "secret-ig"
    eh = client._cookies_for_host("https://s.e-hentai.org/t/1.jpg")
    assert eh["ipb_member_id"] == "12345"
    assert "igneous" not in eh


def test_ehentai_media_redirect_blocks_private_target():
    client = EhentaiClient("test-ua")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"Location": "http://127.0.0.1:8080/internal"})

    client._http = httpx.Client(transport=httpx.MockTransport(handler))
    with patch("app.services.ehentai_client._check_resolved_host_public"):
        with pytest.raises(NhentaiApiError) as exc_info:
            client._stream_url(
                "https://public.example/img.jpg",
                referer="https://e-hentai.org/",
                allow_any_public_host=True,
            )
    assert exc_info.value.status_code == 400


def test_ehentai_configure_defers_close_while_stream_is_active():
    import gzip

    client = EhentaiClient("test-ua")
    compressed = gzip.compress(b"hello-world")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={
                "Content-Type": "image/jpeg",
                "Content-Encoding": "gzip",
                "Content-Length": str(len(compressed)),
            },
            content=compressed,
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(handler))
    client._http = mock_http
    with patch("app.services.ehentai_client._check_resolved_host_public"):
        media_type, content_length, iterator = client._stream_url(
            "https://s.ehgt.org/t/a.jpg",
            referer="https://e-hentai.org/",
            allow_any_public_host=False,
        )
    assert media_type == "image/jpeg"
    assert content_length is None
    # Reconfiguring while the stream is still open must NOT close the borrowed client yet.
    client.configure(use_exhentai=True)
    assert not mock_http.is_closed
    assert b"".join(iterator) == b"hello-world"
    assert mock_http.is_closed


def test_ehentai_catalog_singleflight_and_ignores_foreign_comment_links():
    import concurrent.futures
    import time

    client = EhentaiClient("test-ua")
    calls = 0

    def fake_request_html(_url: str) -> str:
        nonlocal calls
        calls += 1
        time.sleep(0.05)
        return """
        <div id="gdt">
          <a href="https://e-hentai.org/s/aaaaaaaaaa/1001-1"><img src="https://s.ehgt.org/t/1.jpg" /></a>
          <a href="https://e-hentai.org/s/bbbbbbbbbb/9999-2"><img src="https://s.ehgt.org/t/2.jpg" /></a>
        </div>
        <div id="cdiv">
          <a href="https://e-hentai.org/s/cccccccccc/1001-3">comment link</a>
        </div>
        """

    client._request_html = fake_request_html  # type: ignore[method-assign]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: client.gallery_catalog_page(1001, "0123456789", 0), range(6)))

    assert calls == 1
    assert [p["index"] for p in results[0]["pages"]] == [1]


def test_ehentai_corrupt_sprite_raises_api_error_and_evicts_cache():
    import time

    client = EhentaiClient("test-ua")
    sprite_url = "https://s.ehgt.org/m/corrupt.jpg"
    client.get_page_entry = lambda _gid, _tok, _idx: {  # type: ignore[method-assign]
        "index": 1,
        "thumb_url": sprite_url,
        "thumb_x": 0,
        "thumb_y": 0,
        "thumb_w": 100,
        "thumb_h": 140,
        "is_sprite": True,
    }
    client._sprite_cache[sprite_url] = (time.monotonic() + 600, b"not-a-valid-image", "image/jpeg")

    with pytest.raises(NhentaiApiError) as exc_info:
        client.get_page_thumbnail(1001, "0123456789", 1)
    assert exc_info.value.status_code == 502
    assert sprite_url not in client._sprite_cache


def test_job_service_list_batches_ehentai_gallery_meta(tmp_path):
    import json
    from app.services.job_service import JobService

    settings = _make_settings(tmp_path)
    db = Database(settings.database_path)
    db.init_schema()
    jobs = JobService(db)

    for gid in (41001, 41002):
        db.execute(
            "INSERT INTO ehentai_galleries (gid, token, payload_json) VALUES (?, ?, ?)",
            (gid, "abcdef1234", json.dumps({"gid": gid, "title": f"EH {gid}", "filecount": "12", "thumb": "https://s.ehgt.org/t/1.jpg"})),
        )
        jobs.create("ehentai_import", {"remote": "ehentai", "gallery_id": gid, "remote_token": "abcdef1234"})

    with patch.object(db, "fetchone", side_effect=AssertionError("JobService.list() must not run N+1 fetchone")):
        listed = jobs.list()
    assert len(listed) == 2
    assert {item["meta"]["title"] for item in listed} == {"EH 41001", "EH 41002"}


@pytest.mark.parametrize("content_type", ["text/html", "image/svg+xml", "application/javascript"])
def test_ehentai_media_rejects_active_content_and_releases_stream(content_type):
    client = EhentaiClient("test-ua")
    response = httpx.Response(200, headers={"Content-Type": content_type}, stream=httpx.ByteStream(b""))
    client._http = httpx.Client(transport=httpx.MockTransport(lambda request: response))
    with patch("app.services.ehentai_client._check_resolved_host_public"):
        with pytest.raises(NhentaiApiError, match="图片格式"):
            client.open_media("https://s.ehgt.org/t/a.jpg")
    assert response.is_closed and not client._http_refs
    client.close()


def test_ehentai_http_media_omits_account_cookies():
    client = EhentaiClient("test-ua")
    client.configure(use_exhentai=True, ipb_member_id="1", ipb_pass_hash="test", igneous="test")
    assert client._cookies_for_host("http://exhentai.org/t/a.jpg") == {"nw": "1"}
    assert not _is_safe_media_url("https://user@s.ehgt.org/t/a.jpg")
    assert not _is_safe_media_url("https://s.ehgt.org:invalid/t/a.jpg")


def test_ehentai_download_stops_and_closes_oversized_stream():
    from unittest.mock import Mock
    from app.services.ehentai_import_service import EhentaiImportService

    def chunks():
        yield b"abc"
        yield b"def"
        pytest.fail("oversized page should stop being read")

    stream = chunks()
    service = Mock()
    service.ehentai_client.open_page_image.return_value = ("image/jpeg", None, stream)
    with patch("app.services.ehentai_import_service.MAX_PAGE_BYTES", 5):
        with pytest.raises(ValueError, match="单页大小限制"):
            EhentaiImportService._download_single_page_with_retry(service, 1, "abc", 1)
    assert stream.gi_frame is None
    service.ehentai_client.open_page_image.assert_called_once()
