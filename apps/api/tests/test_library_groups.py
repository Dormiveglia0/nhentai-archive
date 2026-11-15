import pytest

from app.database import Database
from app.services.library_service import LibraryService
from app.services.dictionary_service import DictionaryService


@pytest.fixture
def library(tmp_path):
    db = Database(tmp_path / 'archive.db')
    db.init_schema()
    return LibraryService(db)


def work(library, title, authors=()):
    work_id = library.db.execute("INSERT INTO works(title,source) VALUES (?,'local')", (title,)).lastrowid
    for name in authors:
        library.db.execute("INSERT INTO work_tags(work_id,tag_type,remote_name,remote_slug,source) VALUES (?,'artist',?,?,'manual')", (work_id, name, name.casefold()))
    return work_id


@pytest.mark.parametrize('mode', ['none', 'manual', 'author'])
def test_random_sort_keeps_pages_stable_complete_and_grouped(library, mode):
    ids = [work(library, f'Book {index}', ['Writer'] if index < 3 else ()) for index in range(8)]
    if mode == 'manual':
        library.groups.create('Series', ids[:3])
    revision = library.revision()
    params = {'sort': 'random', 'random_seed': 0, 'group_by': mode}
    all_rows = library.search(per_page=100, **params)['result']
    all_ids = [row['id'] for row in all_rows]
    assert [row['id'] for row in library.search(per_page=100, **params)['result']] == all_ids
    assert [library.search(per_page=1, page=page, **params)['result'][0]['id']
            for page in range(1, len(all_ids) + 1)] == all_ids
    assert len(set(all_ids)) == len(all_ids)
    assert sorted(wid for row in all_rows for wid in row.get('group', {}).get('member_ids', [row['id']])) == ids
    assert [row['id'] for row in library.search(sort='random', random_seed=42, group_by=mode)['result']] != all_ids
    assert library.revision() == revision
    assert library.search(sort='random', random_seed=0, q='not present', group_by=mode)['result'] == []


def test_random_sort_filters_preserve_relative_order_and_ordinary_sorts_ignore_seed(library):
    ids = [work(library, f'Book {index}') for index in range(6)]
    for wid in ids[::2]:
        library.set_favorite(wid, True)
    order = [row['id'] for row in library.search(sort='random', random_seed=42)['result']]
    filtered = library.search(sort='random', random_seed=42, favorite_only=True)
    assert [row['id'] for row in filtered['result']] == [wid for wid in order if wid in ids[::2]]
    assert [row['id'] for row in library.search(sort='title', random_seed=42)['result']] == ids
    library.db.execute("UPDATE works SET updated_at='2099-01-01' WHERE id=?", (ids[0],))
    assert [row['id'] for row in library.search(sort='random', random_seed=42)['result']] == order


@pytest.mark.parametrize('mode', ['manual', 'author'])
def test_random_sort_group_members_keep_all_pages(library, mode):
    ids = [work(library, f'Book {index}', ['Writer']) for index in range(4)]
    work(library, 'Outside')
    if mode == 'manual':
        library.groups.create('Series', ids)
    group = next(row['group'] for row in library.search(group_by=mode)['result'] if row.get('group'))
    params = {'sort': 'random', 'random_seed': 42, 'group_by': mode, 'group_key': group['key']}
    all_rows = library.search(**params)['result']
    assert sorted(row['id'] for row in all_rows) == ids
    assert [library.search(page=page, per_page=1, **params)['result'][0]['id']
            for page in range(1, 5)] == [row['id'] for row in all_rows]


def test_random_sort_http_validates_seed_and_passes_it_to_pagination(library, monkeypatch):
    from fastapi.testclient import TestClient
    from app import main
    monkeypatch.setattr(main.services, 'library', library)
    for index in range(4):
        work(library, f'Book {index}')
    client = TestClient(main.app)
    for seed in (0, 4294967295):
        expected = library.search(sort='random', random_seed=seed)['result']
        for page, row in enumerate(expected, 1):
            response = client.get('/api/library/search', params={'sort': 'random', 'random_seed': seed, 'page': page, 'per_page': 1})
            assert response.status_code == 200
            assert response.json()['result'][0]['id'] == row['id']
    for seed in ('-1', '4294967296', '1.5', 'bad'):
        assert client.get('/api/library/search', params={'sort': 'random', 'random_seed': seed}).status_code == 422


def test_manual_groups_merge_across_pages_and_keep_selection_scoped_to_filters(library):
    a, b, c = [work(library, title) for title in ('Alpha', 'Middle', 'Zulu')]
    group = library.groups.create('Series', [a, c])
    first = library.search(sort='title', per_page=1, group_by='manual')
    second = library.search(sort='title', page=2, per_page=1, group_by='manual')
    assert first['total'] == 2 and first['work_total'] == 3 and first['num_pages'] == 2
    assert first['result'][0]['group']['member_ids'] == [a, c]
    assert second['result'][0]['id'] == b and 'group' not in second['result'][0]
    assert library.search()['total'] == 3
    assert {row['id'] for row in library.search(group_key=group['key'])['result']} == {a, c}
    library.set_favorite(c, True)
    filtered = library.search(favorite_only=True, group_by='manual')
    assert filtered['total'] == filtered['work_total'] == 1
    assert filtered['result'][0]['group']['member_ids'] == [c]
    assert filtered['result'][0]['group']['total_count'] == 2


@pytest.mark.parametrize('mode', ['manual', 'author'])
def test_group_tags_count_works_deduplicate_sources_and_respect_filters(library, mode):
    a, b, outside = [work(library, title, ['Writer']) for title in ('A', 'B', 'Outside')]
    if mode == 'manual':
        library.groups.create('Chosen', [a, b])
    dictionary = DictionaryService(library.db, None)
    term = dictionary.apply({'original_text': 'shared', 'tag_type': 'tag', 'zh_name': '共同标签'})['dictionary']['id']
    for work_id, name, dictionary_id in [(a, 'shared', term), (a, 'shared', None), (a, 'alias', term), (a, '共同标签', None),
                                           (b, 'shared', term), (b, '共同标签', None), (b, 'second', None), (outside, 'outside', None)]:
        library.db.execute("INSERT INTO work_tags(work_id,tag_type,remote_name,dictionary_id) VALUES (?,'tag',?,?)", (work_id, name, dictionary_id))
    library.set_favorite(a, True)
    library.set_favorite(b, True)
    group = library.search(group_by=mode, favorite_only=True)['result'][0]['group']
    assert group['count'] == 2
    assert [(tag['display'], tag['count']) for tag in group['tags']] == [('共同标签', 2), ('second', 1)]
    library.set_favorite(b, False)
    filtered = library.search(group_by=mode, favorite_only=True)['result'][0]
    if mode == 'manual':
        assert filtered['group']['tags'] == [{'key': f'dictionary:{term}', 'display': '共同标签', 'count': 1}]
    else:
        assert 'group' not in filtered


def test_membership_conflicts_are_atomic_and_stale_edits_are_rejected(library):
    a, b, c, d = [work(library, title) for title in ('A', 'B', 'C', 'D')]
    first = library.groups.create('First', [a, b])
    second = library.groups.create('Second', [c, d])
    revision = library.revision()
    with pytest.raises(ValueError, match='其他分组'):
        library.groups.update(first['id'], first['version'], name='Lost change', add_ids=[c])
    assert library.groups.get(first['id'])['name'] == 'First'
    assert library.revision() == revision
    updated = library.groups.update(first['id'], first['version'], name='Renamed', remove_ids=[b])
    assert updated['member_ids'] == [a]
    with pytest.raises(ValueError, match='已变化'):
        library.groups.update(first['id'], first['version'], name='Stale')
    with pytest.raises(ValueError, match='已变化'):
        library.groups.dissolve(first['id'], first['version'])
    updated = library.groups.update(first['id'], updated['version'], add_ids=[b])
    assert updated['member_ids'] == [a, b]
    library.groups.dissolve(first['id'], updated['version'])
    assert library.search()['total'] == 4
    assert library.groups.get(second['id'])['member_ids'] == [c, d]


def test_work_deletion_updates_membership_version_and_cleans_empty_group(library):
    a, b = work(library, 'A'), work(library, 'B')
    group = library.groups.create('Group', [a, b])
    library.db.execute('DELETE FROM works WHERE id=?', (a,))
    current = library.groups.get(group['id'])
    assert current['member_ids'] == [b] and current['version'] > group['version']
    library.db.execute('DELETE FROM works WHERE id=?', (b,))
    assert not library.db.fetchone('SELECT 1 FROM work_groups')
    assert not library.db.fetchone('SELECT 1 FROM work_group_members')


def test_author_grouping_uses_complete_author_sets_dictionary_aliases_and_manual_priority(library):
    dictionary = DictionaryService(library.db, None)
    dictionary.apply({'original_text': 'Writer', 'tag_type': 'artist', 'zh_name': '作者', 'aliases': ['Alias'], 'status': 'configured'})
    a, b, c = work(library, 'A', ['Writer']), work(library, 'B', ['Alias']), work(library, 'C', ['作者'])
    collab = work(library, 'Collaboration', ['Writer', 'Other'])
    other_collab = work(library, 'Other collaboration', ['Other', 'Alias'])
    unknown, unknown2 = work(library, 'Unknown'), work(library, 'Unknown two', ['unknown'])
    result = library.search(group_by='author', sort='title')
    groups = [row['group'] for row in result['result'] if row.get('group')]
    assert {frozenset(group['member_ids']) for group in groups} == {frozenset([a, b, c]), frozenset([collab, other_collab])}
    assert {row['id'] for row in result['result'] if not row.get('group')} == {unknown, unknown2}
    author_key = next(group['key'] for group in groups if a in group['member_ids'])
    members = library.search(group_by='author', group_key=author_key, per_page=1, page=2, sort='title')
    assert members['total'] == 3 and members['result'][0]['id'] == b
    manual = library.groups.create('Chosen', [a, collab])
    result = library.search(group_by='author')
    occurrences = [work_id for row in result['result'] for work_id in (row.get('group', {}).get('member_ids') or [row['id']])]
    assert sorted(occurrences) == sorted([a,b,c,collab,other_collab,unknown,unknown2])
    assert next(row['group'] for row in result['result'] if row.get('group', {}).get('id') == manual['id'])['member_ids'] == [collab, a]


def test_manual_author_overrides_old_tags_when_grouping(library):
    a, b, c = work(library, 'A', ['Old']), work(library, 'B', ['New']), work(library, 'C', ['Old'])
    library.db.execute("INSERT INTO work_metadata(work_id,field,value,source) VALUES (?,'artist','New','manual')", (a,))
    result = library.search(group_by='author')
    assert next(row['group'] for row in result['result'] if row.get('group'))['member_ids'] == [b, a]
    assert any(row['id'] == c and not row.get('group') for row in result['result'])


def test_author_identity_unifies_comicinfo_and_remote_tags_without_duplicate_names(library):
    a, b, c = work(library, 'A', ['Writer']), work(library, 'B'), work(library, 'C', ['Writer'])
    library.db.execute("INSERT INTO remote_tags(remote_id,type,name,slug,payload_json) VALUES (501,'artist','Writer','writer','{}')")
    for work_id in (a, b):
        library.db.execute("INSERT INTO work_tags(work_id,remote_tag_id,tag_type,remote_name,source) VALUES (?,501,'artist','Writer','remote')", (work_id,))
    result = library.search(group_by='author')['result']
    assert len(result) == 1 and set(result[0]['group']['member_ids']) == {a,b,c}
    assert result[0]['group']['name'] == 'Writer'


@pytest.mark.parametrize('ids', [[1], [1, 999999], [1, -1], [1, 2**64]])
def test_invalid_group_members_do_not_leave_partial_records(library, ids):
    work(library, 'A')
    with pytest.raises(ValueError):
        library.groups.create('Invalid', ids)
    assert not library.db.fetchone('SELECT 1 FROM work_groups')


def test_group_http_lifecycle_uses_real_members_and_version_guards(library, monkeypatch):
    from fastapi.testclient import TestClient
    from app import main
    monkeypatch.setattr(main.services, 'library', library)
    a, b, c = [work(library, title) for title in ('A', 'B', 'C')]
    client = TestClient(main.app)
    created = client.post('/api/library/groups', json={'name': 'Reading set', 'work_ids': [a, b]})
    assert created.status_code == 201
    group = created.json()
    detail = client.get(f"/api/library/groups/{group['id']}").json()
    assert {row['id'] for row in detail['result']} == {a, b}
    assert client.get('/api/library/search?group_by=manual').json()['total'] == 2
    updated = client.patch(f"/api/library/groups/{group['id']}", json={'version': group['version'], 'add_ids': [c]}).json()
    assert updated['count'] == 3
    assert client.delete(f"/api/library/groups/{group['id']}?version={group['version']}").status_code == 409
    assert client.delete(f"/api/library/groups/{group['id']}?version={updated['version']}").status_code == 200
    assert client.get('/api/library/search').json()['total'] == 3
    assert client.post('/api/library/groups', json={'name': 'No', 'work_ids': [a, 2**64]}).status_code == 409
    assert client.get('/api/library/groups/18446744073709551616').status_code == 404
