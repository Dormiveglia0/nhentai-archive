from __future__ import annotations

import json
import os
import shutil
import hashlib
import logging
import stat
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import uuid4

from app.services.archive_manifest import inspect_archive, open_archive, unpack_manifest
from app.services.archive_service import clear_direct_thumbnails, clear_unused_covers
from app.services.file_identity import sqlite_file_id
from app.services.governance_service import GovernanceService


class RemoteReplaceService:
    def __init__(self, archive):
        self._closing = threading.Event()
        self._thread = None
        self.archive = archive
        self.db = archive.db
        self.governance = GovernanceService(self.db, settings=archive.settings, cache=archive.cache)

    def snapshot(self, work_id):
        allowed, blockers = self.governance._write_back_readiness(work_id)
        if not allowed:
            raise ValueError('；'.join(blockers))
        files = [row for row in self.archive.libraries.files(work_id) if row['kind'] == 'source_cbz']
        if len(files) != 1:
            raise ValueError('作品有多个本地来源，请先在文件页保留需要替换的来源')
        source = files[0]
        path = self.archive.libraries.resolve_file(source, for_write=True)
        info = path.stat()
        work = self.db.fetchone('SELECT remote_gallery_id FROM works WHERE id=?', (work_id,))
        if not work or not work['remote_gallery_id']:
            raise ValueError('请先绑定远端作品')
        return {'work_id': work_id, 'gallery_id': work['remote_gallery_id'], 'file_id': source['id'],
                'path': str(path), 'stamp': [info.st_size, info.st_mtime_ns, info.st_ctime_ns, info.st_dev, info.st_ino]}

    def apply(self, downloaded: Path, target, page_count, checkpoint, job_id=None):
        data = inspect_archive(downloaded)
        if not page_count or data['page_count'] != page_count:
            raise ValueError('下载归档页数与远端不一致，未替换本地文件')
        with open_archive(downloaded) as archive:
            for page in unpack_manifest(data['manifest']):
                checkpoint()
                with archive.open(page['archive_member']) as member:
                    while member.read(1024 * 1024):
                        checkpoint()
        digest = self.archive._sha256(downloaded)
        work_id = target['work_id']
        source_path = Path(target['path'])
        backup = source_path.with_name(f'.{source_path.name}.{uuid4().hex}.bak')
        cover = self.archive.settings.covers_dir / f'{work_id}-replacement-{uuid4().hex}.jpg'
        result = {'work_id': work_id, 'backup_path': str(backup), 'replaced': True}
        staged = None
        replaced = False
        committed = False
        while not self.archive.libraries._source_lock.acquire(timeout=.2):
            checkpoint()
        self.archive.cache._lock.acquire()
        try:
            with NamedTemporaryFile(dir=source_path.parent, prefix='.remote-replace-', suffix='.tmp', delete=False) as handle:
                staged = Path(handle.name)
            shutil.copyfile(downloaded, staged)
            if self.archive._sha256(staged) != digest:
                raise ValueError("暂存文件校验失败，未替换本地文件")
            if self.snapshot(work_id) != target:
                raise ValueError('本地来源或远端绑定已变化，请重新提交替换')
            checkpoint()
            shutil.copymode(source_path, staged)
            shutil.copy2(source_path, backup)
            backup_digest = self.archive._sha256(backup)
            if self.archive._sha256(source_path) != backup_digest:
                raise ValueError("原文件备份校验失败，未替换本地文件")
            with backup.open("rb") as handle:
                os.fsync(handle.fileno())
            with staged.open('rb') as handle:
                os.fsync(handle.fileno())
            if data['cover']:
                cover.write_bytes(data['cover'])
            clear_direct_thumbnails(self.archive.settings, work_id)
            with self.db.connect() as conn:
                while True:
                    checkpoint()
                    conn.execute('BEGIN IMMEDIATE')
                    job = conn.execute('SELECT status,target_json FROM jobs WHERE id=?', (job_id,)).fetchone() if job_id else None
                    if job is None or job['status'] in {'queued', 'running'}:
                        break
                    conn.rollback()
                    if job['status'] not in {'paused', 'cancelling', 'cancelled'}:
                        raise ValueError('替换任务状态已变化')
                if self.snapshot(work_id) != target:
                    raise ValueError('本地来源或远端绑定已变化，请重新提交替换')
                os.replace(staged, source_path)
                replaced = True
                info = source_path.stat()
                source = conn.execute('SELECT * FROM work_files WHERE id=?', (target['file_id'],)).fetchone()
                conn.execute('UPDATE work_files SET size_bytes=?, sha256=? WHERE id=?',
                             (info.st_size, digest, source['id']))
                if source['library_item_id']:
                    conn.execute('''UPDATE library_items SET size_bytes=?, mtime_ns=?, device=?, inode=?,
                        fingerprint=?, manifest=?, metadata_json=?, archive_info_json=?, status='ready', last_error=NULL
                        WHERE id=?''', (info.st_size, info.st_mtime_ns, sqlite_file_id(info.st_dev), sqlite_file_id(info.st_ino),
                        data['fingerprint'], data['manifest'], json.dumps(data['metadata']), json.dumps(data['archive_info']), source['library_item_id']))
                conn.execute('DELETE FROM work_pages WHERE work_id=?', (work_id,))
                conn.executemany('INSERT INTO work_pages(work_id,page_index,archive_member,media_type,size_bytes) VALUES (?,?,?,?,?)',
                    [(work_id, p['page_index'], p['archive_member'], p['media_type'], p['size_bytes']) for p in unpack_manifest(data['manifest'])])
                conn.execute('UPDATE works SET page_count=?,cover_path=?,updated_at=CURRENT_TIMESTAMP WHERE id=?',
                             (page_count, self.db.managed_path(cover) if data['cover'] else None, work_id))
                conn.execute('DELETE FROM reader_progress WHERE work_id=?', (work_id,))
                conn.execute('DELETE FROM reader_bridges WHERE work_id=?', (work_id,))
                expires_at = time.time() + 24 * 3600
                conn.execute("INSERT INTO remote_replacement_backups(path,sha256,expires_at,job_id) VALUES (?,?,?,?)",
                             (str(backup), backup_digest, expires_at, job_id))
                result['backup_expires_at'] = datetime.fromtimestamp(expires_at, timezone.utc).isoformat()
                if job_id:
                    conn.execute("""UPDATE jobs SET status='completed',stage='completed',progress_current=1,
                        progress_total=1,progress_percent=100,target_json=?,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?""",
                        (json.dumps(json.loads(job['target_json']) | result), job_id))
                    conn.execute("INSERT INTO job_logs(job_id,level,message) VALUES (?,'info','远端替代完成，原文件已备份')", (job_id,))
            committed = True
            clear_unused_covers(self.archive.settings, self.db, work_id)
            return result
        except Exception:
            if replaced and not committed:
                os.replace(backup, source_path)
                info = source_path.stat()
                self.db.execute("""UPDATE library_items SET size_bytes=?,mtime_ns=?,device=?,inode=?
                    WHERE id=(SELECT library_item_id FROM work_files WHERE id=?)""",
                    (info.st_size, info.st_mtime_ns, sqlite_file_id(info.st_dev), sqlite_file_id(info.st_ino), target['file_id']))
            if not committed:
                cover.unlink(missing_ok=True)
            raise
        finally:
            self.archive.cache._lock.release()
            self.archive.libraries._source_lock.release()
            if not replaced:
                backup.unlink(missing_ok=True)
            if staged:
                staged.unlink(missing_ok=True)

    def sweep_backups(self):
        removed = 0
        for row in self.db.fetchall("SELECT * FROM remote_replacement_backups WHERE expires_at<=?", (time.time(),)):
            path = Path(row['path'])
            try:
                if not path.parent.is_dir():
                    raise OSError('备份目录不可用，稍后重试')
                if path.is_symlink() or path.resolve() != path:
                    raise ValueError('备份路径已变化，保留文件')
                if path.exists():
                    descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
                    with os.fdopen(descriptor, 'rb') as handle:
                        before = os.fstat(handle.fileno())
                        if not stat.S_ISREG(before.st_mode) or hashlib.file_digest(handle, 'sha256').hexdigest() != row['sha256']:
                            raise ValueError('备份内容已变化，保留文件')
                    current = path.lstat()
                    if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns) != (current.st_dev, current.st_ino, current.st_size, current.st_mtime_ns):
                        raise ValueError('备份在清理期间变化，保留文件')
                    if self.db.fetchone("SELECT 1 FROM work_files WHERE path IN (?,?)", (str(path), self.db.managed_path(path))):
                        raise ValueError('备份已被作品引用，保留文件')
                    path.unlink()
                with self.db.connect() as conn:
                    conn.execute("DELETE FROM remote_replacement_backups WHERE path=?", (str(path),))
                    conn.execute("UPDATE jobs SET target_json=json_set(target_json,'$.backup_deleted',json('true')) WHERE id=?", (row['job_id'],))
                removed += 1
            except (OSError, ValueError) as exc:
                self.db.execute("UPDATE remote_replacement_backups SET last_error=? WHERE path=?", (str(exc)[:500], str(path)))
        return removed

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._closing.clear()
        def maintain():
            while not self._closing.is_set():
                try:
                    self.sweep_backups()
                except Exception:
                    logging.getLogger(__name__).exception('远端替代备份清理失败')
                self._closing.wait(60)
        self._thread = threading.Thread(target=maintain, daemon=True)
        self._thread.start()

    def close(self):
        self._closing.set()
        if self._thread:
            self._thread.join(1)
