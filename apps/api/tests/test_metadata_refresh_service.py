import zipfile
import json
import time
import pytest

from app.config import Settings
from app.database import Database
from app.services.dictionary_service import DictionaryService
from app.services.discover_service import DiscoverService
from app.services.metadata_refresh_service import MetadataRefreshService
from app.services.library_service import LibraryService
from app.services.nhentai_client import NhentaiApiError, NhentaiClient


class FakeClient(NhentaiClient):
    def __init__(self, galleries, search_results=None):
        super().__init__("https://api.example", "tests", "test")
        self.galleries = galleries
        self.search_results = search_results or []
        self.calls = []

    def gallery(self, gallery_id, include=None, fresh=False):
        self.calls.append(("gallery", gallery_id, fresh))
        return self.galleries[gallery_id]

    def search(self, query, page, per_page, sort, fresh=False):
        self.calls.append(("search", query))
        return {"result": self.search_results}


def _service(tmp_path, galleries, search_results=None):
    settings = Settings(data_dir=tmp_path / "data", database_path=tmp_path / "data/archive.db")
    db = Database(settings.database_path)
    db.init_schema()
    client = FakeClient(galleries, search_results)
    discover = DiscoverService(db, client)
    dictionary = DictionaryService(db, client)
    return db, client, MetadataRefreshService(db, client, discover, dictionary)


def _work(db, title, page_count=10):
    cursor = db.execute(
        "INSERT INTO works (title, source, page_count) VALUES (?, 'local', ?)",
        (title, page_count),
    )
    return int(cursor.lastrowid)


def _gallery(gallery_id, title, page_count=10, tags=None):
    return {
        "id": gallery_id,
        "media_id": f"media-{gallery_id}",
        "title": {"english": title, "japanese": f"{title} JP", "pretty": f"{title} Pretty"},
        "num_pages": page_count,
        "tags": tags or [],
    }


def test_preview_uses_comicinfo_web_without_writing(tmp_path):
    gallery = _gallery(200, "Remote Work")
    db, _client, service = _service(tmp_path, {200: gallery})
    work_id = _work(db, "Local Work")
    cbz = tmp_path / "linked.cbz"
    with zipfile.ZipFile(cbz, "w") as archive:
        archive.writestr("001.jpg", b"image")
        archive.writestr("ComicInfo.xml", "<ComicInfo><Web>https://nhentai.net/g/200/</Web></ComicInfo>")
    db.execute(
        "INSERT INTO work_files (work_id, kind, path) VALUES (?, 'source_cbz', ?)",
        (work_id, str(cbz)),
    )

    result = service.preview([work_id])

    assert result["result"][0]["match"]["source"] == "web"
    assert result["result"][0]["match"]["eligible"] is True
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (work_id,))["remote_gallery_id"] is None


def test_fuzzy_preview_requires_unique_high_confidence_candidate(tmp_path):
    exact = _gallery(301, "Crystal Night", 24)
    other = _gallery(302, "Summer Afternoon", 24)
    db, _client, service = _service(tmp_path, {301: exact, 302: other}, [exact, other])
    work_id = _work(db, "Crystal Night", 24)

    safe = service.preview([work_id])["result"][0]["match"]
    assert safe["gallery_id"] == 301
    assert safe["confidence"] == 100
    assert safe["eligible"] is True

    ambiguous = _gallery(303, "Crystal Night", 24)
    service.client.search_results = [exact, ambiguous]
    blocked = service.preview([work_id])["result"][0]["match"]
    assert blocked["eligible"] is False
    assert "候选" in blocked["reason"]


def test_apply_refreshes_remote_titles_and_replaces_stale_tags(tmp_path):
    gallery = _gallery(400, "Fresh Title", 10, [{"id": 2, "type": "tag", "name": "new", "slug": "new"}])
    db, client, service = _service(tmp_path, {400: gallery})
    work_id = _work(db, "Old Title", 10)
    db.execute(
        "INSERT INTO remote_tags (remote_id, type, name, slug, payload_json) VALUES (1, 'tag', 'old', 'old', '{}')"
    )
    db.execute(
        "INSERT INTO work_tags (work_id, remote_tag_id, tag_type, remote_name) VALUES (?, 1, 'tag', 'old')",
        (work_id,),
    )
    db.execute(
        "INSERT INTO work_metadata (work_id, field, value, source) VALUES (?, 'title', '人工标题', 'manual')",
        (work_id,),
    )

    result = service.apply([{"work_id": work_id, "gallery_id": 400, "source": "manual_id"}])

    assert result["summary"] == {"works": 1, "updated": 1, "skipped": 0, "errors": 0}
    work = db.fetchone("SELECT * FROM works WHERE id = ?", (work_id,))
    assert (work["source"], work["remote_gallery_id"], work["title"]) == ("local", 400, "Fresh Title")
    assert db.fetchone("SELECT value FROM work_metadata WHERE work_id = ? AND field = 'title'", (work_id,))["value"] == "人工标题"
    assert [row["remote_tag_id"] for row in db.fetchall("SELECT remote_tag_id FROM work_tags WHERE work_id = ?", (work_id,))] == [2]
    assert ("gallery", 400, True) in client.calls


def test_apply_blocks_unconfirmed_fuzzy_match(tmp_path):
    gallery = _gallery(500, "Different Work", 10)
    db, _client, service = _service(tmp_path, {500: gallery})
    work_id = _work(db, "Local Original", 10)

    result = service.apply([{"work_id": work_id, "gallery_id": 500, "source": "fuzzy", "margin": 2}])

    assert result["summary"]["skipped"] == 1
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (work_id,))["remote_gallery_id"] is None


def test_apply_recomputes_fuzzy_candidate_margin(tmp_path):
    gallery = _gallery(501, "Crystal Night", 24)
    duplicate = _gallery(502, "Crystal Night", 24)
    db, _client, service = _service(tmp_path, {501: gallery}, [gallery, duplicate])
    work_id = _work(db, "Crystal Night", 24)

    result = service.apply([
        {"work_id": work_id, "gallery_id": 501, "source": "fuzzy", "confidence": 100, "margin": 100}
    ])

    assert result["summary"]["skipped"] == 1
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (work_id,))["remote_gallery_id"] is None


def test_apply_accepts_unique_fuzzy_candidate_after_server_recheck(tmp_path):
    gallery = _gallery(503, "Crystal Night", 24)
    db, _client, service = _service(tmp_path, {503: gallery}, [gallery])
    work_id = _work(db, "Crystal Night", 24)

    result = service.apply([{"work_id": work_id, "gallery_id": 503, "source": "fuzzy"}])

    assert result["summary"]["updated"] == 1
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (work_id,))["remote_gallery_id"] == 503


def _indexed_service(tmp_path, **config):
    from test_library_index import create_archive, setup_index
    settings, db, libraries, index, root, library = setup_index(tmp_path, **config)
    create_archive(root / "book.cbz", title="Crystal Night", tags="winter")
    index.scan(library["id"])
    item = db.fetchone("SELECT * FROM library_items WHERE library_id = ?", (library["id"],))
    tags = [{"id": 11, "type": "language", "name": "chinese", "slug": "chinese"},
            {"id": 12, "type": "artist", "name": "Writer", "slug": "writer"},
            {"id": 13, "type": "group", "name": "Circle", "slug": "circle"}]
    gallery = _gallery(600, "Crystal Night", 2, tags)
    client = FakeClient({600: gallery}, [gallery])
    service = MetadataRefreshService(db, client, DiscoverService(db, client), DictionaryService(db, client), libraries)
    return db, libraries, index, root, library, item, gallery, service


def test_indexed_preview_uses_snapshots_and_metadata_only_preserves_manual_fields(tmp_path, monkeypatch):
    db, _, _, _, _, item, _, service = _indexed_service(tmp_path, auto_bind=False)
    work_id = item["work_id"]
    db.execute("INSERT INTO work_metadata(work_id, field, value, source) VALUES (?, 'pretty_title', '人工标题', 'manual')", (work_id,))
    db.execute("UPDATE works SET favorite = 1 WHERE id = ?", (work_id,))
    original = db.fetchone("SELECT page_count, cover_path, source FROM works WHERE id = ?", (work_id,))
    monkeypatch.setattr("app.services.comicinfo.gallery_id_from_cbz", lambda *_: (_ for _ in ()).throw(AssertionError("source IO")))
    preview = service.preview([work_id], queries={work_id: "Crystal Night"})["result"][0]
    assert preview["match"]["eligible"] and preview["candidates"][0]["diffs"]
    assert any(row["protected"] for row in preview["match"]["diffs"])
    result = service.apply([{**preview["match"], "work_id": work_id, "version": preview["version"]}])
    assert result["summary"]["updated"] == 1
    work = db.fetchone("SELECT * FROM works WHERE id = ?", (work_id,))
    assert work["remote_gallery_id"] is None and work["metadata_gallery_id"] == 600 and work["favorite"] == 1
    assert all(work[key] == original[key] for key in original)
    assert LibraryService(db).work(work_id)["display_title"] == "人工标题"
    assert [tag["id"] for tag in LibraryService(db).work(work_id)["tags"] if tag["type"] == "artist"] == [12]
    assert db.fetchone("SELECT COUNT(*) AS n FROM work_tags WHERE work_id = ? AND source = 'comicinfo'", (work_id,))["n"] == 3
    assert db.fetchone("SELECT scrape_status FROM library_items WHERE id = ?", (item["id"],))["scrape_status"] == "completed"
    assert service.apply([{**preview["match"], "work_id": work_id, "version": preview["version"]}])["summary"]["skipped"] == 1


def test_strict_language_blocks_explicit_id_and_preferred_language_breaks_translation_tie(tmp_path):
    db, libraries, _, _, library, item, gallery, service = _indexed_service(tmp_path, language_mode="strict")
    japanese = {**gallery, "id": 601, "tags": [{"id": 14, "type": "language", "name": "japanese", "slug": "japanese"}]}
    service.client.galleries[601] = japanese
    preview = service.preview([item["work_id"]], gallery_ids={item["work_id"]: 601})["result"][0]
    assert not preview["match"]["eligible"] and "语言" in preview["reason"]
    assert service.apply([{"work_id": item["work_id"], "gallery_id": 601, "source": "manual_id"}])["summary"]["skipped"] == 1
    libraries.update(library["id"], {"config": {"language_mode": "prefer"}})
    service.client.search_results = [japanese, gallery]
    ranked = service.preview([item["work_id"]])["result"][0]["candidates"]
    assert ranked[0]["gallery_id"] == 600 and ranked[0]["eligible"]
    assert ranked[1]["gallery_id"] == 601 and not ranked[1]["automatic_eligible"]
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (item["work_id"],))["remote_gallery_id"] is None


def test_automatic_scrape_persists_review_requeues_setting_changes_and_applies_once(tmp_path):
    db, libraries, _, _, library, item, gallery, service = _indexed_service(tmp_path, auto_scrape=True, auto_bind=False)
    service.client.search_results = [gallery, {**gallery, "id": 602}]
    service.tick()
    assert db.fetchone("SELECT scrape_status FROM library_items WHERE id = ?", (item["id"],))["scrape_status"] == "review"
    calls = len(service.client.calls)
    service.tick()
    assert len(service.client.calls) == calls
    libraries.update(library["id"], {"config": {"auto_bind": True}})
    service.client.search_results = [gallery]
    service.tick()
    assert db.fetchone("SELECT remote_gallery_id FROM works WHERE id = ?", (item["work_id"],))["remote_gallery_id"] == 600
    assert db.fetchone("SELECT scrape_status FROM library_items WHERE id = ?", (item["id"],))["scrape_status"] == "completed"
    service.tick()
    assert db.fetchone("SELECT COUNT(*) AS n FROM jobs")["n"] == 0


def test_automatic_remote_failure_backoff_survives_service_restart(tmp_path, monkeypatch):
    db, _, _, _, _, item, _, service = _indexed_service(tmp_path, auto_scrape=True)
    def failed(*args, **kwargs):
        raise NhentaiApiError(429, "rate_limited", "wait", retry_after=120)
    monkeypatch.setattr(service.client, "search", failed)
    started = time.time()
    service.tick()
    row = db.fetchone("SELECT * FROM library_items WHERE id = ?", (item["id"],))
    assert row["scrape_status"] == "error" and started + 120 <= row["scrape_retry_at"] <= time.time() + 120
    restarted = MetadataRefreshService(db, service.client, service.discover, service.dictionary, service.libraries)
    restarted.tick()
    assert db.fetchone("SELECT scrape_attempts FROM library_items WHERE id = ?", (item["id"],))["scrape_attempts"] == 1
    monkeypatch.undo()
    db.execute("UPDATE library_items SET scrape_retry_at = 0 WHERE id = ?", (item["id"],))
    restarted.tick()
    assert db.fetchone("SELECT scrape_status FROM library_items WHERE id = ?", (item["id"],))["scrape_status"] == "completed"


def test_metadata_apply_rejects_concurrent_manual_change_and_keeps_tags_atomic(tmp_path, monkeypatch):
    db, _, _, _, _, item, _, service = _indexed_service(tmp_path)
    original = service.client.gallery
    def changed(*args, **kwargs):
        result = original(*args, **kwargs)
        db.execute("INSERT OR REPLACE INTO work_metadata(work_id, field, value, source) VALUES (?, 'title', 'changed', 'manual')", (item["work_id"],))
        return result
    monkeypatch.setattr(service.client, "gallery", changed)
    result = service.apply([{"work_id": item["work_id"], "gallery_id": 600, "source": "manual_id"}])
    assert result["summary"]["skipped"] == 1
    assert db.fetchone("SELECT metadata_gallery_id FROM works WHERE id = ?", (item["work_id"],))["metadata_gallery_id"] is None
    assert not db.fetchone("SELECT 1 FROM work_tags WHERE source = 'remote'")


def test_source_change_during_auto_review_keeps_new_attempt_pending(tmp_path, monkeypatch):
    from test_library_index import create_archive
    db, _, index, root, library, item, _, service = _indexed_service(tmp_path, auto_scrape=True)
    def search(*args, **kwargs):
        create_archive(root / "book.cbz", title="Changed Title")
        index.scan(library["id"])
        return {"result": []}
    monkeypatch.setattr(service.client, "search", search)
    service.tick()
    row = db.fetchone("SELECT * FROM library_items WHERE id = ?", (item["id"],))
    assert row["scrape_status"] == "pending" and row["scrape_result_json"] is None
    assert json.loads(row["metadata_json"])["Title"] == "Changed Title"


def test_upload_binding_choice_overrides_library_default_in_preview_and_apply(tmp_path):
    db, _, _, _, _, item, _, service = _indexed_service(tmp_path, auto_bind=True)
    owner = _work(db, "Already linked")
    db.execute("UPDATE works SET remote_gallery_id=600 WHERE id=?", (owner,))
    work_id = item["work_id"]
    linked = service.preview([work_id], queries={work_id: "600"}, bind=True)["result"][0]
    assert not linked["match"]["selectable"]
    preview = service.preview([work_id], queries={work_id: "600"}, bind=False)["result"][0]
    assert not preview["config"]["auto_bind"] and preview["match"]["selectable"]
    assert db.fetchone("SELECT metadata_gallery_id FROM works WHERE id=?", (work_id,))["metadata_gallery_id"] is None
    result = service.apply([{**preview["match"], "work_id": work_id, "version": preview["version"], "source": "manual_id", "bind": False}])
    assert result["summary"]["updated"] == 1
    work = db.fetchone("SELECT * FROM works WHERE id=?", (work_id,))
    assert work["remote_gallery_id"] is None and work["metadata_gallery_id"] == 600


def test_scrape_queue_reads_saved_candidates_without_remote_requests(tmp_path):
    db, _, _, _, library, item, gallery, service = _indexed_service(tmp_path, auto_scrape=True)
    service.client.search_results = [gallery, {**gallery, 'id': 602}]
    service.tick()
    before = len(service.client.calls)
    payload = service.queue(library_id=library['id'], status='review', q='Crystal')
    assert payload['total'] == 1 and payload['counts']['review'] == 1
    assert payload['result'][0]['result']['candidates']
    assert payload['result'][0]['version'] == service.queue_context(item['id'])['version']
    assert len(service.client.calls) == before
    assert service.queue(library_id=library['id'] + 100)['total'] == 0


@pytest.mark.parametrize('status', ['pending', 'review', 'error', 'running', 'completed', 'done', 'ignored'])
def test_bound_works_are_excluded_from_scrape_queue_and_automatic_requests(tmp_path, status):
    db, libraries, _, _, library, item, _, service = _indexed_service(tmp_path, auto_scrape=True)
    db.execute('UPDATE works SET remote_gallery_id=600 WHERE id=?', (item['work_id'],))
    db.execute('UPDATE library_items SET scrape_status=? WHERE id=?', (status, item['id']))
    queue = service.queue(status='all')
    assert queue['total'] == 0 and queue['counts'] == {}
    service.tick()
    assert service.client.calls == []
    stats = next(row for row in libraries.list()['result'] if row['id'] == library['id'])
    assert all(stats[key] == 0 for key in ('scrape_pending_count', 'scrape_review_count', 'scrape_running_count', 'scrape_error_count'))


def test_bound_items_stay_completed_after_settings_changes_and_legacy_restart(tmp_path):
    db, libraries, _, _, library, item, _, service = _indexed_service(tmp_path, auto_scrape=True)
    db.execute('UPDATE works SET remote_gallery_id=600 WHERE id=?', (item['work_id'],))
    libraries.update(library['id'], {'config': {'auto_bind': False}})
    assert db.fetchone('SELECT scrape_status FROM library_items')['scrape_status'] == 'completed'
    with pytest.raises(ValueError, match='已有远端绑定'):
        service.decide(item['id'], 'retry', service.queue_context(item['id'])['version'])
    db.execute("UPDATE library_items SET scrape_status='done'")
    try:
        service.start()
    finally:
        service.close()
    assert db.fetchone('SELECT scrape_status FROM library_items')['scrape_status'] == 'completed'
    assert service.client.calls == []


def test_scrape_decisions_guard_versions_and_never_bind_a_work(tmp_path):
    import pytest
    db, _, _, _, library, item, gallery, service = _indexed_service(tmp_path, auto_scrape=True)
    version = service.queue_context(item['id'])['version']
    db.execute("UPDATE works SET title='Manually changed' WHERE id=?", (item['work_id'],))
    with pytest.raises(ValueError, match='变化'):
        service.decide(item['id'], 'dismiss', version)
    version = service.queue_context(item['id'])['version']
    assert service.decide(item['id'], 'dismiss', version)['status'] == 'ignored'
    assert service.decide(item['id'], 'retry', version)['status'] == 'pending'
    assert service.decide(item['id'], 'complete', version)['status'] == 'completed'
    assert db.fetchone('SELECT remote_gallery_id FROM works')['remote_gallery_id'] is None
    db.execute("UPDATE library_items SET scrape_status='running' WHERE id=?", (item['id'],))
    with pytest.raises(ValueError, match='正在刮削'):
        service.decide(item['id'], 'dismiss', version)


def test_review_apply_targets_the_selected_library_item(tmp_path):
    import pytest
    from app.services.media_library_service import MediaLibraryService
    db, libraries, index, root, library, item, gallery, service = _indexed_service(tmp_path, auto_scrape=True, auto_bind=False)
    second_root = root.parent / 'second'
    second_root.mkdir()
    second = libraries.create({'name': '第二来源', 'root_path': str(second_root)})
    with db.connect() as conn:
        cursor = conn.execute("INSERT INTO library_items(library_id,relative_path,work_id,status,scrape_status) VALUES (?,'another.cbz',?,'ready','review')", (second['id'], item['work_id']))
        other_id = cursor.lastrowid
        conn.execute("INSERT INTO work_files(work_id,kind,path,library_item_id) VALUES (?,'source_cbz',?,?)", (item['work_id'], str(second_root / 'another.cbz'), other_id))
        conn.execute("UPDATE library_items SET scrape_status='review' WHERE id=?", (item['id'],))
    preview = service.preview([item['work_id']], item_ids={item['work_id']: item['id']})['result'][0]
    result = service.apply([{**preview['match'], 'source': 'manual_id', 'work_id': item['work_id'], 'item_id': item['id'], 'version': preview['version']}])
    assert result['summary']['updated'] == 1
    assert db.fetchone('SELECT scrape_status FROM library_items WHERE id=?', (item['id'],))['scrape_status'] == 'completed'
    assert db.fetchone('SELECT scrape_status FROM library_items WHERE id=?', (other_id,))['scrape_status'] == 'review'
    with pytest.raises(ValueError, match='不匹配'):
        service.preview([item['work_id']], item_ids={item['work_id']: 999999})


def test_manual_review_saves_metadata_and_status_together_and_rejects_stale_version(tmp_path):
    import pytest
    from app.services.governance_service import GovernanceService
    db, libraries, index, root, library, item, gallery, service = _indexed_service(tmp_path, auto_scrape=True)
    governance = GovernanceService(db, service.dictionary, libraries.settings, metadata_refresh=service)
    payload = {'review_item_id': item['id'], 'review_version': service.queue_context(item['id'])['version'],
               'metadata': [{'field': 'summary', 'value': 'Manually reviewed', 'source': 'manual'}]}
    governance.apply(item['work_id'], payload)
    assert db.fetchone("SELECT value FROM work_metadata WHERE field='summary'")['value'] == 'Manually reviewed'
    assert db.fetchone('SELECT scrape_status FROM library_items')['scrape_status'] == 'completed'
    with pytest.raises(ValueError, match='变化'):
        governance.apply(item['work_id'], {**payload, 'metadata': [{'field': 'summary', 'value': 'Stale overwrite'}]})
    assert db.fetchone("SELECT value FROM work_metadata WHERE field='summary'")['value'] == 'Manually reviewed'
    assert db.fetchone('SELECT remote_gallery_id FROM works')['remote_gallery_id'] is None


@pytest.mark.parametrize('mode,page', [('cover', None), ('page', 4)])
@pytest.mark.parametrize('rejected', [False, True])
def test_image_preview_keeps_the_actual_search_source_without_candidates(tmp_path, monkeypatch, mode, page, rejected):
    import base64
    from app.services.image_search_service import ImageSearchError, ImageSearchService
    db, _client, service = _service(tmp_path, {})
    work_id = _work(db, 'Search source')
    service.images = ImageSearchService(None, tmp_path)
    body = b'actual-compressed-search-body'
    monkeypatch.setattr(service.images, 'sample', lambda *args: (body, page))
    def search(*args):
        if rejected:
            raise ImageSearchError('搜图暂不可用')
        return []
    monkeypatch.setattr(service.images, 'search', search)
    result = service.preview([work_id], image_search=mode)['result'][0]
    assert result['candidates'] == []
    assert result['image_source'] == {'mode': mode, 'page_index': page or 1,
                                      'url': 'data:image/jpeg;base64,' + base64.b64encode(body).decode('ascii')}
    if rejected:
        assert result['reason'] == '搜图暂不可用'


@pytest.mark.parametrize('value', ['本地自定义', ''])
def test_refresh_preserves_manual_parody_and_character_decisions(tmp_path, value):
    from app.services.governance_service import GovernanceService
    gallery = _gallery(400, 'Book', tags=[
        {'id': 41, 'type': 'parody', 'name': 'remote-original', 'slug': 'remote-original'},
        {'id': 42, 'type': 'character', 'name': 'remote-character', 'slug': 'remote-character'},
    ])
    db, _client, service = _service(tmp_path, {400: gallery})
    work_id = _work(db, 'Book')
    GovernanceService(db).apply(work_id, {'metadata': [
        {'field': field, 'value': value, 'source': 'manual'} for field in ('parody', 'character')
    ]})
    preview = service.preview([work_id], gallery_ids={work_id: 400})['result'][0]
    diffs = {row['field']: row for row in preview['match']['diffs']}
    assert all(diffs[field]['protected'] and diffs[field]['local'] == value for field in ('parody', 'character'))
    assert service.apply([{'work_id': work_id, 'gallery_id': 400, 'source': 'manual_id'}])['summary']['updated'] == 1
    for field in ('parody', 'character'):
        assert db.fetchone('SELECT value FROM work_metadata WHERE work_id=? AND field=?', (work_id, field))['value'] == value
        tags = db.fetchall('SELECT remote_name FROM work_tags WHERE work_id=? AND tag_type=?', (work_id, field))
        assert [row['remote_name'] for row in tags] == ([value] if value else [])


def test_saved_image_source_rejects_stale_version_and_never_uploads_again(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app, services
    from app.services.image_search_service import ImageSearchService
    from test_governance_service import _png
    db, _client, service = _service(tmp_path, {})
    work_id = _work(db, 'Source preview')
    cover = tmp_path / 'covers' / 'source.png'
    cover.parent.mkdir()
    cover.write_bytes(_png())
    db.execute('UPDATE works SET cover_path=? WHERE id=?', (str(cover), work_id))
    service.images = ImageSearchService(None, cover.parent)
    monkeypatch.setattr(service.images, 'search', lambda *args: pytest.fail('Preview must not upload to the provider'))
    monkeypatch.setattr(services, 'metadata_refresh', service)
    version = service._snapshot(work_id)['version']
    url = f'/api/works/{work_id}/image-search-source?version={version}'
    client = TestClient(app)
    response = client.get(url)
    assert response.status_code == 200 and response.content.startswith(b'\xff\xd8')
    assert response.headers['content-type'] == 'image/jpeg'
    db.execute('UPDATE works SET title=? WHERE id=?', ('Changed source', work_id))
    assert client.get(url).status_code == 409
    assert client.get(url.replace(version, 'invalid')).status_code == 422
