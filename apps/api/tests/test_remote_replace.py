from pathlib import Path

import pytest

from app.services.remote_replace_service import RemoteReplaceService
from test_import_service import _service
from test_library_index import create_archive


def setup_replacement(tmp_path):
    settings, db, jobs, imports = _service(tmp_path)
    original = tmp_path / 'old.cbz'
    create_archive(original, title='Original')
    work_id = imports.archive.ingest_cbz(original, 'local', 'Original', 42, {})
    db.execute('UPDATE works SET favorite=1 WHERE id=?', (work_id,))
    service = RemoteReplaceService(imports.archive)
    target = service.snapshot(work_id)
    downloaded = tmp_path / 'new.cbz'
    create_archive(downloaded, title='Replacement')
    return db, imports, service, target, downloaded


def test_replacement_preserves_identity_favorite_and_backup(tmp_path):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    original = Path(target['path']).read_bytes()
    old_cover = Path(db.fetchone('SELECT cover_path FROM works WHERE id=?', (target['work_id'],))['cover_path'])
    count = imports.archive._image_entries(downloaded)
    result = service.apply(downloaded, target, len(count), lambda: None)
    assert not old_cover.exists()
    assert Path(target['path']).read_bytes() == downloaded.read_bytes()
    assert Path(result['backup_path']).read_bytes() == original
    assert db.fetchone('SELECT favorite FROM works WHERE id=?', (target['work_id'],))['favorite'] == 1
    assert len(imports.archive.list_pages(target['work_id'])) == len(count)
    imports.archive.read_page(target['work_id'], 1)


@pytest.mark.parametrize('failure', ['count', 'binding', 'corrupt'])
def test_replacement_failure_preserves_original(tmp_path, failure):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    original = Path(target['path']).read_bytes()
    count = len(imports.archive._image_entries(downloaded))
    if failure == 'count':
        count += 1
    elif failure == 'binding':
        db.execute('UPDATE works SET remote_gallery_id=43 WHERE id=?', (target['work_id'],))
    else:
        downloaded.write_bytes(b'broken zip')
    with pytest.raises(Exception):
        service.apply(downloaded, target, count, lambda: None)
    assert Path(target['path']).read_bytes() == original


def test_replacement_rolls_back_file_when_database_update_fails(tmp_path):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    original = Path(target['path']).read_bytes()
    db.execute("CREATE TRIGGER reject_replacement BEFORE UPDATE OF page_count ON works BEGIN SELECT RAISE(ABORT, 'test failure'); END")
    with pytest.raises(Exception, match='test failure'):
        service.apply(downloaded, target, len(imports.archive._image_entries(downloaded)), lambda: None)
    assert Path(target['path']).read_bytes() == original


def test_replacement_queue_uses_import_job_and_rejects_duplicate(tmp_path, monkeypatch):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    monkeypatch.setattr(imports, '_start_remote_import', lambda *_: None)
    job = imports.enqueue_remote_replace(target['work_id'])
    assert job['target']['replacement'] == target
    with pytest.raises(ValueError, match='已有导入任务'):
        imports.enqueue_remote_replace(target['work_id'])


def test_replacement_updates_indexed_source_and_survives_rescan(tmp_path):
    from app.services.library_index_service import LibraryIndexService
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    library = imports.archive.libraries.list()['result'][0]
    imports.archive.libraries.update(library['id'], {'config': {'stable_seconds': 0}})
    index = LibraryIndexService(imports.settings, db, imports.archive.libraries)
    index.scan(library['id'])
    target = service.snapshot(target['work_id'])
    service.apply(downloaded, target, len(imports.archive._image_entries(downloaded)), lambda: None)
    source = imports.archive.source_file(target['work_id'])
    assert source['library_item_id'] is not None
    index.scan(library['id'])
    assert db.fetchone('SELECT COUNT(*) AS n FROM works')['n'] == 1
    imports.archive.read_page(target['work_id'], 1)


def test_readonly_replacement_rejected_before_queue(tmp_path, monkeypatch):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    db.execute("UPDATE media_libraries SET read_only=1 WHERE kind='managed'")
    with pytest.raises(ValueError, match='只读'):
        imports.enqueue_remote_replace(target['work_id'])
    assert db.fetchone('SELECT COUNT(*) AS n FROM jobs')['n'] == 0


def test_queued_replacement_downloads_and_records_backup(tmp_path, monkeypatch):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    from types import SimpleNamespace
    import shutil
    imports.client = SimpleNamespace(
        gallery=lambda *_args, **_kwargs: {'num_pages': len(imports.archive._image_entries(downloaded))},
        download_url=lambda *_args: {'url': 'unused'},
        download_file=lambda _url, destination, **_kwargs: shutil.copyfile(downloaded, destination),
    )
    imports.discover = SimpleNamespace(cache_gallery=lambda _: None, cache_tags=lambda _: None)
    monkeypatch.setattr(imports, '_start_remote_import', lambda *_: None)
    job = imports.enqueue_remote_replace(target['work_id'])
    imports.run_remote_import(job['id'], target['gallery_id'])
    result = imports.jobs.get(job['id'])
    assert result['status'] == 'completed'
    assert result['target']['replaced'] is True
    assert Path(result['target']['backup_path']).exists()
    assert Path(target['path']).read_bytes() == downloaded.read_bytes()


@pytest.mark.parametrize('action', ['pause', 'cancel'])
def test_late_job_control_does_not_overwrite_completed_replacement(tmp_path, monkeypatch, action):
    _, _, jobs, _ = _service(tmp_path)
    job = jobs.create('remote_import', {'gallery_id': 42})
    original_get = jobs.get
    def completed_during_request(job_id):
        stale = original_get(job_id)
        jobs.db.execute("UPDATE jobs SET status='completed', target_json=? WHERE id=?", ('{"backup_path":"original.bak"}', job_id))
        monkeypatch.setattr(jobs, 'get', original_get)
        return stale
    monkeypatch.setattr(jobs, 'get', completed_during_request)
    result = getattr(jobs, action)(job['id'])
    assert result['status'] == 'completed'
    assert result['target']['backup_path'] == 'original.bak'


def test_backup_expires_after_one_day_even_if_job_is_deleted(tmp_path, monkeypatch):
    from app.services import remote_replace_service
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    job = imports.jobs.create('remote_import', {'gallery_id': target['gallery_id']})
    result = service.apply(downloaded, target, len(imports.archive._image_entries(downloaded)), lambda: None, job['id'])
    imports.jobs.delete(job['id'])
    backup = Path(result['backup_path'])
    expiry = db.fetchone('SELECT expires_at FROM remote_replacement_backups')['expires_at']
    monkeypatch.setattr(remote_replace_service.time, 'time', lambda: expiry - 1)
    assert RemoteReplaceService(imports.archive).sweep_backups() == 0
    assert backup.exists()
    monkeypatch.setattr(remote_replace_service.time, 'time', lambda: expiry)
    assert RemoteReplaceService(imports.archive).sweep_backups() == 1
    assert not backup.exists()
    assert Path(target['path']).read_bytes() == downloaded.read_bytes()
    assert db.fetchone('SELECT COUNT(*) AS n FROM remote_replacement_backups')['n'] == 0


def test_cleanup_preserves_changed_or_referenced_backup(tmp_path):
    db, imports, service, target, downloaded = setup_replacement(tmp_path)
    result = service.apply(downloaded, target, len(imports.archive._image_entries(downloaded)), lambda: None)
    backup = Path(result['backup_path'])
    original = backup.read_bytes()
    db.execute('UPDATE remote_replacement_backups SET expires_at=0')
    backup.write_bytes(b'changed')
    assert service.sweep_backups() == 0
    assert backup.exists()
    backup.write_bytes(original)
    db.execute("INSERT INTO work_files(work_id,kind,path) VALUES (?,'source_cbz',?)", (target['work_id'], str(backup)))
    assert service.sweep_backups() == 0
    assert backup.exists()
