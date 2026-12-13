import zipfile
from pathlib import Path

from app.config import Settings
from app.database import Database
from app.services.archive_service import ArchiveService
from app.services.library_service import LibraryService
from app.services.reader_service import ReaderService


def _png() -> bytes:
    return (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00"
        b"\x00\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
    )


def _make_cbz(path: Path, pages: int) -> None:
    with zipfile.ZipFile(path, "w") as archive:
        for index in range(1, pages + 1):
            archive.writestr(f"{index:03d}.png", _png())


def _setup(tmp_path):
    settings = Settings(data_dir=tmp_path / "data", database_path=tmp_path / "data" / "archive.db")
    db = Database(settings.database_path)
    db.init_schema()
    archive = ArchiveService(db, settings)
    return settings, db, archive


def _import(archive, tmp_path, name, pages=10) -> int:
    cbz = tmp_path / f"{name}.cbz"
    _make_cbz(cbz, pages)
    return archive.ingest_cbz(cbz, "remote", name.title(), None, {"remote": "nhentai"})


def test_reading_history_empty(tmp_path):
    _settings, db, _archive = _setup(tmp_path)
    library = LibraryService(db)
    out = library.reading_history()
    assert out == {"result": [], "total": 0, "page": 1, "per_page": 30, "num_pages": 1}


def test_reading_history_aggregates_same_work_same_day(tmp_path):
    _settings, db, archive = _setup(tmp_path)
    library = LibraryService(db)
    reader = ReaderService(db)
    work_id = _import(archive, tmp_path, "alpha", pages=10)
    reader.start_session(work_id, "history-session-one", page_index=2)
    reader.update_state(work_id, page_index=2)
    reader.start_session(work_id, "history-session-two", page_index=5)
    reader.update_state(work_id, page_index=5)

    out = library.reading_history()
    assert out["total"] == 1
    assert len(out["result"]) == 1
    entry = out["result"][0]
    assert entry["id"] == work_id
    assert entry["read_events"] == 2
    assert entry["furthest_page"] == 5
    assert entry["progress_percent"] == 50
    assert entry["completed"] is False
    assert entry["page_count"] == 10


def test_reading_history_splits_across_days_desc(tmp_path):
    _settings, db, archive = _setup(tmp_path)
    library = LibraryService(db)
    work_id = _import(archive, tmp_path, "beta", pages=10)
    db.execute(
        "INSERT INTO reading_history (work_id, page_index, opened_at) VALUES (?, 3, '2026-06-20 08:00:00')",
        (work_id,),
    )
    db.execute(
        "INSERT INTO reading_history (work_id, page_index, opened_at) VALUES (?, 7, '2026-06-21 09:00:00')",
        (work_id,),
    )
    out = library.reading_history()
    assert out["total"] == 2
    assert [e["date"] for e in out["result"]] == ["2026-06-21", "2026-06-20"]
    assert out["result"][0]["furthest_page"] == 7


def test_reading_history_paginates(tmp_path):
    _settings, db, archive = _setup(tmp_path)
    library = LibraryService(db)
    work_id = _import(archive, tmp_path, "gamma", pages=10)
    for day in range(1, 6):
        db.execute(
            "INSERT INTO reading_history (work_id, page_index, opened_at) VALUES (?, 1, ?)",
            (work_id, f"2026-06-0{day} 08:00:00"),
        )
    out = library.reading_history(page=1, per_page=2)
    assert out["total"] == 5
    assert out["num_pages"] == 3
    assert len(out["result"]) == 2


def test_reading_history_groups_and_paginates_by_local_day(tmp_path):
    _settings, db, archive = _setup(tmp_path)
    library = LibraryService(db)
    work_id = _import(archive, tmp_path, "local-day")
    for timestamp in ["2026-06-20 15:00:00", "2026-06-20 17:00:00", "2026-06-21 01:00:00"]:
        db.execute("INSERT INTO reading_history (work_id, page_index, opened_at) VALUES (?, 1, ?)", (work_id, timestamp))
    out = library.reading_history(per_page=1, timezone_offset_minutes=480)
    assert (out["total"], out["num_pages"]) == (2, 2)
    assert (out["result"][0]["date"], out["result"][0]["read_events"]) == ("2026-06-21", 2)
    previous = library.reading_history(page=2, per_page=1, timezone_offset_minutes=480)
    assert (previous["result"][0]["date"], previous["result"][0]["read_events"]) == ("2026-06-20", 1)


def test_history_keeps_remote_and_imported_work_ids_separate(tmp_path):
    _, db, archive = _setup(tmp_path)
    work_id = _import(archive, tmp_path, "history", pages=10)
    reader = ReaderService(db)
    library = LibraryService(db)
    reader.start_session(work_id, "local-history-session", 3)
    db.execute(
        "INSERT INTO remote_galleries (gallery_id, payload_json) VALUES (?, ?)",
        (work_id, '{"num_pages":10,"thumbnail":{"path":"thumb.jpg"}}'),
    )
    assert reader.get_remote_state(work_id)["page_index"] == 1
    for index, page in enumerate([9, 4]):
        session = reader.start_remote_session(work_id, f"remote-history-{index}", 1)
        reader.update_remote_session(work_id, session["id"], 10, page, True)

    out = library.reading_history()
    assert out["total"] == 2
    entries = {entry["reader_kind"]: entry for entry in out["result"]}
    assert entries["local"]["id"] == entries["remote"]["id"] == work_id
    assert entries["local"]["source"] == "remote"
    assert entries["remote"]["thumbnail_url"].startswith("/api/discover/media?")
    assert entries["remote"]["read_events"] == 2
    assert entries["remote"]["progress_percent"] == 40
    assert entries["remote"]["completed"] is False
    assert reader.get_remote_state(work_id) == {"page_index": 4, "page_count": 10}
    assert len(db.fetchall("SELECT * FROM works")) == 1


def test_remote_history_survives_cache_clear_and_paginates_by_local_day(tmp_path):
    _, db, _ = _setup(tmp_path)
    reader = ReaderService(db)
    library = LibraryService(db)
    db.execute("INSERT INTO remote_galleries (gallery_id, payload_json) VALUES (73, ?)", ('{"num_pages":8}',))
    for index, hour in enumerate([15, 16, 17]):
        session = reader.start_remote_session(73, f"remote-day-{index}", 8)
        db.execute("UPDATE remote_reading_sessions SET started_at = ? WHERE id = ?",
                   (f"2026-06-20 {hour}:00:00", session["id"]))
    db.execute("DELETE FROM remote_galleries")
    out = library.reading_history(per_page=1, timezone_offset_minutes=480)
    assert out["num_pages"] == out["total"] == 2
    entry = out["result"][0]
    assert entry["date"] == "2026-06-21" and entry["read_events"] == 2
    assert entry["completed"] is True and entry["thumbnail_url"] is None
    assert library.reading_history(page=2, per_page=1, timezone_offset_minutes=480)["result"][0]["date"] == "2026-06-20"
    assert library.reading_history()["total"] == 1
    assert not db.fetchall("SELECT * FROM works")


def test_history_uses_latest_start_even_when_sessions_arrive_out_of_order(tmp_path):
    _, db, _ = _setup(tmp_path)
    library = LibraryService(db)
    reader = ReaderService(db)
    db.execute("INSERT INTO remote_galleries (gallery_id, payload_json) VALUES (41, ?)", ('{"num_pages":10}',))
    for hour, page in [(15, 4), (13, 8)]:
        session = reader.start_remote_session(41, f"remote-start-{hour}", page)
        db.execute("UPDATE remote_reading_sessions SET started_at = ? WHERE id = ?",
                   (f"2026-06-20 {hour}:00:00", session["id"]))
    entry = library.reading_history()["result"][0]
    assert entry["last_page_index"] == reader.get_remote_state(41)["page_index"] == 4
    assert entry["furthest_page"] == 8
    empty = library.reading_history(page=2, per_page=1)
    assert empty["total"] == 1 and empty["result"] == []


def test_remote_late_heartbeat_does_not_overwrite_exit_page(tmp_path):
    _, db, _ = _setup(tmp_path)
    reader = ReaderService(db)
    db.execute("INSERT INTO remote_galleries (gallery_id, payload_json) VALUES (42, ?)", ('{"num_pages":10}',))
    session_id = reader.start_remote_session(42, "remote-late-heartbeat", 1)["id"]
    reader.update_remote_session(42, session_id, 30, 7)
    reader.update_remote_session(42, session_id, 31, 3, True)
    for seconds in [30, 31]:
        reader.update_remote_session(42, session_id, seconds, 7)
    assert reader.get_remote_state(42)["page_index"] == 3
