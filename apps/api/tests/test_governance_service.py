import json
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import main
from app.config import Settings
from app.database import Database
from app.services.archive_service import ArchiveService
from app.services.governance_service import GovernanceService


def _png() -> bytes:
    return (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00"
        b"\x00\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
    )


def _make_cbz(path: Path, comic_info: str | None = None, metadata: dict | None = None) -> None:
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("001.png", _png())
        archive.writestr("002.png", _png())
        if comic_info is not None:
            archive.writestr("ComicInfo.xml", comic_info)
        if metadata is not None:
            archive.writestr("metadata.json", json.dumps(metadata, ensure_ascii=False))


def _setup(tmp_path):
    settings = Settings(data_dir=tmp_path / "data", database_path=tmp_path / "data" / "archive.db")
    db = Database(settings.database_path)
    db.init_schema()
    archive = ArchiveService(db, settings)
    service = GovernanceService(db)
    return db, archive, service


def test_queue_search_and_pagination_keep_counts_across_all_matching_works(tmp_path):
    db, archive, service = _setup(tmp_path)
    ids = [_import_work(db, archive, tmp_path, title, gallery_id=None) for title in ('Alpha', 'Beta', 'Gamma')]
    page = service.queue(per_page=2)
    assert len(page['result']) == 2 and page['total'] == page['counts']['all'] == 3
    following = service.queue(page=2, per_page=2)
    assert len(following['result']) == 1 and following['summary'] == page['summary']
    assert service.queue(per_page=1000)['per_page'] == 100
    assert {row['work']['id'] for row in page['result'] + following['result']} == set(ids)
    assert service.queue(q=' alpha ')['result'][0]['work']['id'] == ids[0]
    filename = Path(service.libraries.files(ids[1])[0]['path']).name
    assert [row['work']['id'] for row in service.queue(q=filename)['result']] == [ids[1]]
    db.execute("INSERT INTO work_metadata(work_id,field,value,source) VALUES (?,'artist','中文作者','manual')", (ids[2],))
    assert service.queue(q='中文作者')['result'][0]['work']['id'] == ids[2]
    assert service.queue(q='100%_missing')['total'] == 0
    assert service.queue(status='approved')['total'] == 0
    assert service.queue(status='dictionary')['counts']['dictionary'] == 3


def test_queue_api_rejects_unbounded_pages_and_unknown_status(tmp_path, monkeypatch):
    _db, _archive, service = _setup(tmp_path)
    monkeypatch.setattr(main.services, 'governance', service)
    client = TestClient(main.app)
    assert client.get('/api/governance/queue?per_page=2').json()['per_page'] == 2
    assert client.get('/api/governance/queue?per_page=101').status_code == 422
    assert client.get('/api/governance/queue?status=unknown').status_code == 422


def _import_work(
    db: Database,
    archive: ArchiveService,
    tmp_path: Path,
    title: str = "Rain Classroom",
    gallery_id: int | None = 1234,
    comic_info: str | None = None,
) -> int:
    cbz = tmp_path / f"{title.replace(' ', '_')}.cbz"
    _make_cbz(cbz, comic_info=comic_info)
    work_id = archive.ingest_cbz(
        cbz,
        "remote" if gallery_id else "local",
        title,
        gallery_id,
        {
            "remote": "nhentai" if gallery_id else None,
            "media_id": "media-1234" if gallery_id else None,
            "title_japanese": "雨后の教室",
            "pretty_title": "Rain Classroom Pretty",
        },
    )
    if gallery_id:
        db.execute(
            """
            INSERT INTO remote_galleries (gallery_id, media_id, payload_json)
            VALUES (?, 'media-1234', ?)
            """,
            (
                gallery_id,
                json.dumps(
                    {
                        "id": gallery_id,
                        "media_id": "media-1234",
                        "title": {"english": title, "japanese": "雨后の教室", "pretty": "Rain Classroom Pretty"},
                        "num_pages": 2,
                        "upload_date": 1714177920,
                        "tags": [
                            {"id": 10, "type": "artist", "name": "tonari", "slug": "tonari"},
                            {"id": 20, "type": "language", "name": "japanese", "slug": "japanese"},
                        ],
                    },
                    ensure_ascii=False,
                ),
            ),
        )
    return work_id


def _link_tag(
    db: Database,
    work_id: int,
    remote_id: int = 10,
    tag_type: str = "artist",
    name: str = "tonari",
    dictionary_status: str | None = None,
) -> int | None:
    db.execute(
        """
        INSERT INTO remote_tags (remote_id, type, name, slug, payload_json)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(remote_id) DO NOTHING
        """,
        (remote_id, tag_type, name, name, json.dumps({"id": remote_id, "type": tag_type, "name": name, "slug": name})),
    )
    dictionary_id = None
    if dictionary_status:
        db.execute(
            """
            INSERT INTO local_tag_dictionary (original_text, normalized_key, zh_name, tag_type, remote_tag_id, status)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (name, name, "邻里", tag_type, remote_id, dictionary_status),
        )
        dictionary_id = db.fetchone("SELECT id FROM local_tag_dictionary WHERE remote_tag_id = ?", (remote_id,))["id"]
    db.execute(
        """
        INSERT INTO work_tags (work_id, remote_tag_id, dictionary_id, tag_type, remote_name, remote_slug)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(work_id, remote_tag_id) DO UPDATE SET dictionary_id = excluded.dictionary_id
        """,
        (work_id, remote_id, dictionary_id, tag_type, name, name),
    )
    return dictionary_id


def test_queue_is_empty_for_empty_library(tmp_path):
    _db, _archive, service = _setup(tmp_path)

    queue = service.queue()

    assert queue["result"] == []
    assert queue["summary"]["total"] == 0


def test_queue_reports_real_reasons_for_work_without_comicinfo_or_tags(tmp_path):
    _db, archive, service = _setup(tmp_path)
    work_id = _import_work(_db, archive, tmp_path, comic_info=None)

    queue = service.queue()

    item = queue["result"][0]
    assert item["work"]["id"] == work_id
    reason_codes = {reason["code"] for reason in item["reasons"]}
    assert {"missing_comicinfo", "untagged"}.issubset(reason_codes)
    assert item["completeness_percent"] < 100


def test_aggregate_parses_real_comicinfo_fields(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(
        db,
        archive,
        tmp_path,
        comic_info="""
        <ComicInfo>
          <Title>Rain Classroom ComicInfo</Title>
          <Writer>tonari</Writer>
          <Publisher>Tonari Teas</Publisher>
          <LanguageISO>ja</LanguageISO>
          <PageCount>2</PageCount>
          <Summary>Quiet after-school rain.</Summary>
        </ComicInfo>
        """,
    )
    _link_tag(db, work_id, remote_id=10, tag_type="artist", name="tonari")

    aggregate = service.work_governance(work_id)

    fields = {field["field"]: field for field in aggregate["metadata"]["fields"]}
    assert fields["title"]["source_value"] == "Rain Classroom ComicInfo"
    assert fields["artist"]["source_value"] == "tonari"
    assert fields["group"]["source_value"] == "Tonari Teas"
    assert fields["language"]["source_value"] == "ja"
    assert aggregate["tags"]["summary"]["confirmed"] == 1
    assert aggregate["tags"]["summary"]["preserved"] == 1
    assert aggregate["tags"]["summary"]["unmapped"] == 0


def test_apply_persists_local_metadata_decisions(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)

    result = service.apply(
        work_id,
        {
            "metadata": [
                {"field": "title", "value": "雨后的教室", "source": "manual"},
                {"field": "language", "value": "日语", "source": "remote"},
            ]
        },
    )
    reloaded = service.work_governance(work_id)
    fields = {field["field"]: field for field in reloaded["metadata"]["fields"]}

    assert result["saved"] == 2
    assert fields["title"]["working_value"] == "雨后的教室"
    assert fields["title"]["working_source"] == "manual"
    assert fields["language"]["working_value"] == "日语"


def test_remote_summary_keeps_cached_values_separate_from_local_edits(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, comic_info="<ComicInfo><Title>Local title</Title></ComicInfo>")
    service.apply(work_id, {"metadata": [{"field": "title", "value": "Edited title", "source": "manual"}]})

    aggregate = service.work_governance(work_id)
    remote = aggregate["remote"]
    values = {field["field"]: field["value"] for field in remote["fields"]}
    assert remote["gallery_id"] == 1234
    assert values["title"] == "Rain Classroom"
    assert values["artist"] == "tonari"
    assert values["pages"] == "2"
    assert next(field for field in aggregate["metadata"]["fields"] if field["field"] == "title")["working_value"] == "Edited title"

    db.execute("DELETE FROM remote_galleries WHERE gallery_id = 1234")
    remote = service.work_governance(work_id)["remote"]
    assert remote["gallery_id"] == 1234
    assert all(field["value"] is None for field in remote["fields"])

    db.execute("UPDATE works SET metadata_gallery_id = 1234, remote_gallery_id = NULL WHERE id = ?", (work_id,))
    assert service.work_governance(work_id)["remote"] is None


def test_queue_uses_saved_metadata_when_checking_missing_fields(tmp_path):
    db, archive, service = _setup(tmp_path)
    _import_work(db, archive, tmp_path)

    assert service.queue()["summary"]["missing_metadata"] == 1

    service.apply(
        1,
        {"metadata": [{"field": "language", "value": "日语", "source": "manual"}]},
    )

    assert service.queue()["summary"]["missing_metadata"] == 0


def test_queue_accepts_language_tag_and_counts_only_real_work(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(
        db,
        archive,
        tmp_path,
        comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>",
    )
    _link_tag(db, work_id, remote_id=20, tag_type="language", name="japanese")

    queue = service.queue()

    reason_codes = {reason["code"] for reason in queue["result"][0]["reasons"]}
    assert "missing_metadata" not in reason_codes
    assert "dictionary_unmapped" in reason_codes
    assert queue["summary"]["missing_metadata"] == 0
    assert queue["summary"]["total"] == 1

    service.apply(work_id, {"metadata": [{"field": "language", "value": None, "source": "manual"}]})

    assert service.queue()["summary"]["missing_metadata"] == 1


def test_dictionary_review_tags_surface_pending_and_conflict_summary(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    _link_tag(db, work_id, remote_id=10, tag_type="artist", name="tonari", dictionary_status="review")
    _link_tag(db, work_id, remote_id=11, tag_type="tag", name="rain", dictionary_status="conflict")

    aggregate = service.work_governance(work_id)

    assert aggregate["dictionary"] == {
        "matched": 0,
        "preserved": 0,
        "unmapped": 0,
        "review": 1,
        "pending": 1,
        "conflicts": 1,
    }
    assert aggregate["tags"]["summary"]["pending"] == 1
    assert aggregate["tags"]["summary"]["conflicts"] == 1


def test_duplicate_tag_sources_do_not_repeat_fields_or_create_unmapped_warnings(tmp_path):
    from app.services.dictionary_service import DictionaryService

    db, archive, _ = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    dictionary = DictionaryService(db, None)
    dictionary.cache_remote_tag({"id": 40, "type": "tag", "name": "winter", "slug": "winter"})
    dictionary.apply({"original_text": "winter", "zh_name": "冬季", "tag_type": "tag", "remote_tag_id": 40})
    dictionary.link_work_tags(work_id, [{"id": 40, "type": "tag", "name": "winter", "slug": "winter"}])
    for name in ("winter", "冬季"):
        db.execute("INSERT INTO work_tags(work_id,tag_type,remote_name,remote_slug,source) VALUES (?,'tag',?,?,'comicinfo')", (work_id, name, name))
    service = GovernanceService(db, dictionary)
    before = db.fetchall("SELECT * FROM work_tags WHERE work_id=? ORDER BY id", (work_id,))

    aggregate = service.work_governance(work_id)
    assert [tag["display"] for group in aggregate["tags"]["groups"] for tag in group["tags"]] == ["冬季"]
    assert aggregate["tags"]["summary"]["unmapped"] == 0
    assert next(field for field in aggregate["metadata"]["fields"] if field["field"] == "tags")["current_value"] == "冬季"
    assert "dictionary_unmapped" not in {reason["code"] for reason in aggregate["automatic_issues"]}
    assert "dictionary_unmapped" not in {reason["code"] for reason in service.queue()["result"][0]["reasons"]}
    assert db.fetchall("SELECT * FROM work_tags WHERE work_id=? ORDER BY id", (work_id,)) == before


def test_dictionary_check_preserves_proper_names_but_flags_content_tags(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>")
    _link_tag(db, work_id, remote_id=10, tag_type="artist", name="tonari")

    artist_codes = {reason["code"] for reason in service.queue()["result"][0]["reasons"]}
    assert "dictionary_unmapped" not in artist_codes

    _link_tag(db, work_id, remote_id=12, tag_type="tag", name="rain")

    tag_codes = {reason["code"] for reason in service.queue()["result"][0]["reasons"]}
    assert "dictionary_unmapped" in tag_codes


def test_human_review_is_explicit_and_becomes_stale_after_metadata_change(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>")

    initial = service.work_governance(work_id)
    assert initial["review"]["state"] == "unreviewed"
    assert service.queue()["summary"]["total"] == 1

    reviewed = service.review(work_id, "approve", "已检查来源差异")
    assert reviewed["review"]["state"] == "approved"
    assert reviewed["review"]["note"] == "已检查来源差异"
    assert service.queue()["summary"]["total"] == 0
    assert service.queue()["summary"]["approved"] == 1

    service.apply(work_id, {"metadata": [{"field": "title", "value": "雨后的教室", "source": "manual"}]})

    stale = service.work_governance(work_id)
    assert stale["review"]["state"] == "stale"
    assert service.queue()["summary"]["stale"] == 1
    assert service.queue()["summary"]["total"] == 1


def test_review_can_be_reopened_and_keeps_audit_history(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)

    service.review(work_id, "approve", "first pass")
    reopened = service.review(work_id, "reopen", "需要再次检查词典")

    assert reopened["review"]["state"] == "unreviewed"
    assert [event["action"] for event in reopened["review"]["history"][:2]] == ["reopen", "approve"]
    assert reopened["review"]["history"][0]["note"] == "需要再次检查词典"


def test_review_with_open_system_issues_requires_a_note(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)

    with pytest.raises(ValueError, match="系统提示"):
        service.review(work_id, "approve")


def test_clean_work_can_be_reviewed_without_a_note(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(
        db,
        archive,
        tmp_path,
        comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>",
    )
    _link_tag(db, work_id, remote_id=20, tag_type="language", name="japanese", dictionary_status="configured")

    result = service.review(work_id, "approve")

    assert result["review"]["state"] == "approved"
    assert result["review"]["note"] is None


def test_review_becomes_stale_when_cover_file_changes(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>")
    _link_tag(db, work_id, remote_id=20, tag_type="language", name="japanese", dictionary_status="configured")
    service.review(work_id, "approve")

    cover = Path(db.fetchone("SELECT cover_path FROM works WHERE id = ?", (work_id,))["cover_path"])
    cover.unlink()

    assert service.work_governance(work_id)["review"]["state"] == "stale"


def test_review_becomes_stale_when_cached_remote_metadata_changes(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, comic_info="<ComicInfo><Title>Rain Classroom</Title></ComicInfo>")
    _link_tag(db, work_id, remote_id=20, tag_type="language", name="japanese", dictionary_status="configured")
    service.review(work_id, "approve")

    payload = json.loads(db.fetchone("SELECT payload_json FROM remote_galleries WHERE gallery_id = 1234")["payload_json"])
    payload["title"]["english"] = "Changed remote title"
    db.execute("UPDATE remote_galleries SET payload_json = ? WHERE gallery_id = 1234", (json.dumps(payload),))

    assert service.work_governance(work_id)["review"]["state"] == "stale"


def test_file_check_distinguishes_missing_source_from_missing_comicinfo(tmp_path):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    source = db.fetchone("SELECT path FROM work_files WHERE work_id = ? AND kind = 'source_cbz'", (work_id,))
    Path(source["path"]).unlink()

    reason_codes = {reason["code"] for reason in service.queue()["result"][0]["reasons"]}

    assert "missing_source" in reason_codes
    assert "missing_comicinfo" not in reason_codes


def test_review_api_records_explicit_approval(tmp_path, monkeypatch):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    monkeypatch.setattr(main.services, "governance", service)

    response = TestClient(main.app).post(
        f"/api/works/{work_id}/governance/review",
        json={"action": "approve", "note": "已知晓当前系统提示"},
    )

    assert response.status_code == 200
    assert response.json()["review"]["state"] == "approved"


def test_manual_language_multiselect_updates_library_filters_and_export(tmp_path):
    from app.services.library_service import LibraryService
    from app.services.comicinfo import build_fields
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    service.apply(work_id, {'metadata': [{'field': 'language', 'value': 'chinese / japanese', 'source': 'manual'}]})
    tags = db.fetchall("SELECT remote_name FROM work_tags WHERE work_id=? AND tag_type='language' ORDER BY remote_name", (work_id,))
    assert [row['remote_name'] for row in tags] == ['chinese', 'japanese']
    library = LibraryService(db)
    assert library.search(language='chinese')['total'] == 1
    assert library.search(language='japanese')['total'] == 1
    assert library.search(language='english')['total'] == 0
    assert {row['value'] for row in library.summary()['languages']} == {'chinese', 'japanese'}
    exported = build_fields(service.work_governance(work_id))
    assert 'chinese' in exported['LanguageISO'] and 'japanese' in exported['LanguageISO']


def test_manual_dictionary_choices_are_reflected_in_library_tags(tmp_path):
    from app.services.library_service import LibraryService
    from app.services.dictionary_service import DictionaryService
    from app.services.nhentai_client import NhentaiClient
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path)
    dictionary = DictionaryService(db, NhentaiClient('https://api.example', 'tests'))
    dictionary.apply({'original_text': 'Writer', 'zh_name': '作者译名', 'tag_type': 'artist'})
    service.apply(work_id, {'metadata': [{'field': 'artist', 'value': '作者译名', 'source': 'manual'}]})
    artist = next(tag for tag in LibraryService(db).work(work_id)['tags'] if tag['type'] == 'artist')
    assert artist['name'] == 'Writer' and artist['display'] == '作者译名'
    dictionary.sync_work_tags(work_id, [{'id': 555, 'type': 'artist', 'name': 'Other writer'}])
    assert [tag['name'] for tag in LibraryService(db).work(work_id)['tags'] if tag['type'] == 'artist'] == ['Writer']


@pytest.mark.parametrize('ending', [' / ', ' /', ',', '；'])
def test_manual_tag_fields_ignore_empty_final_separator_and_keep_embedded_slash(tmp_path, ending):
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, gallery_id=None)
    service.apply(work_id, {'metadata': [
        {'field': field, 'value': f'Fate/stay night / 第二项{ending}', 'source': 'manual'}
        for field in ('artist', 'group', 'parody', 'character', 'tags')
    ]})
    for field in ('artist', 'group', 'parody', 'character', 'tags'):
        kind = 'tag' if field == 'tags' else field
        tags = db.fetchall('SELECT remote_name FROM work_tags WHERE work_id=? AND tag_type=? ORDER BY id', (work_id, kind))
        assert [row['remote_name'] for row in tags] == ['Fate/stay night', '第二项']
        assert db.fetchone('SELECT value FROM work_metadata WHERE work_id=? AND field=?', (work_id, field))['value'] == 'Fate/stay night / 第二项'


def test_parody_character_fields_survive_remote_refresh_and_clear_in_comicinfo(tmp_path):
    from app.services import comicinfo
    from app.services.dictionary_service import DictionaryService
    db, archive, service = _setup(tmp_path)
    work_id = _import_work(db, archive, tmp_path, gallery_id=None,
                           comic_info='<ComicInfo><Series>旧原作</Series><Characters>旧角色</Characters></ComicInfo>')
    fields = {row['field']: row for row in service.work_governance(work_id)['metadata']['fields']}
    assert fields['parody']['source_value'] == '旧原作'
    assert fields['character']['source_value'] == '旧角色'
    service.apply(work_id, {'metadata': [
        {'field': 'parody', 'value': '人工原作 / ', 'source': 'manual'},
        {'field': 'character', 'value': '人工角色 / ', 'source': 'manual'},
    ]})
    DictionaryService(db, None).sync_work_tags(work_id, [
        {'id': 41, 'type': 'parody', 'name': '远端原作', 'slug': 'remote-original'},
        {'id': 42, 'type': 'character', 'name': '远端角色', 'slug': 'remote-character'},
    ])
    assert {row['remote_name'] for row in db.fetchall('SELECT remote_name FROM work_tags WHERE work_id=?', (work_id,))} == {'人工原作', '人工角色'}
    output = comicinfo.build_fields(service.work_governance(work_id))
    assert output['Series'] == '人工原作' and output['Characters'] == '人工角色'
    service.apply(work_id, {'metadata': [{'field': field, 'value': '', 'source': 'manual'} for field in ('parody', 'character')]})
    cleared = comicinfo.build_fields(service.work_governance(work_id))
    assert 'Series' not in cleared and 'Characters' not in cleared
    assert not db.fetchall('SELECT remote_name FROM work_tags WHERE work_id=?', (work_id,))
