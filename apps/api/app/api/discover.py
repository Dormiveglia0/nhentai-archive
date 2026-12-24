from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import StreamingResponse

from app.api.schemas import EhentaiImportRequest, ReadingSessionPatch, ReadingSessionStart
from app.api.shared import remote
from app.container import services


router = APIRouter(prefix="/discover")


def _stream_media(source):
    try:
        while chunk := source.read(256 * 1024):
            yield chunk
    finally:
        source.close()


@router.get("/latest")
def latest(page: int = 1, per_page: int = 25):
    return remote(lambda: services.discover.latest(page, per_page))


@router.get("/feed")
def feed(
    page: int = 1,
    per_page: int = 25,
    q: str = "",
    sort: str = "date",
    language: str = "all",
    type: str = "all",
    tag_id: int | None = None,
    tag_names: str = "",
    unimported_only: bool = False,
):
    return remote(
        lambda: services.discover.feed(
            page, per_page, q, sort, language, type, tag_id, tag_names, unimported_only
        )
    )


@router.get("/popular")
def popular():
    return remote(services.discover.popular)


@router.get("/tagged")
def tagged(
    tag_id: int,
    page: int = 1,
    per_page: int = 25,
    sort: str = "date",
    unimported_only: bool = False,
):
    return remote(
        lambda: services.discover.tagged(tag_id, page, per_page, sort, unimported_only)
    )


@router.get("/random")
def random():
    return remote(services.discover.random)


@router.get("/media")
def media(path: str, thumbnail: bool = False):
    source = remote(lambda: services.discover.open_media(path, thumbnail))
    headers = {"Cache-Control": "private, max-age=86400"}
    if content_length := source.headers.get("Content-Length"):
        headers["Content-Length"] = content_length
    return StreamingResponse(
        _stream_media(source),
        media_type=source.headers.get_content_type(),
        headers=headers,
    )


@router.get("/search")
def search(
    q: str = "",
    page: int = 1,
    per_page: int = 25,
    sort: str = "date",
    language: str = "all",
    type: str = "all",
    unimported_only: bool = False,
):
    return remote(
        lambda: services.discover.search(
            q, page, per_page, sort, language, type, unimported_only
        )
    )


@router.get("/galleries/{gallery_id}")
def gallery(gallery_id: int):
    return remote(lambda: services.discover.gallery(gallery_id))


@router.post("/galleries/{gallery_id}/import")
def import_gallery(gallery_id: int):
    return services.imports.enqueue_remote_import(gallery_id)


@router.get("/galleries/{gallery_id}/reader-state")
def remote_reader_state(gallery_id: int):
    return services.reader.get_remote_state(gallery_id)


@router.post("/galleries/{gallery_id}/reading-sessions")
def start_remote_reading_session(gallery_id: int, payload: ReadingSessionStart):
    try:
        return services.reader.start_remote_session(gallery_id, payload.session_key, payload.page_index)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.patch("/galleries/{gallery_id}/reading-sessions/{session_id}")
def patch_remote_reading_session(gallery_id: int, session_id: int, patch: ReadingSessionPatch):
    try:
        return services.reader.update_remote_session(
            gallery_id,
            session_id,
            patch.duration_seconds,
            patch.page_index,
            patch.finished,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/tags/autocomplete")
def tag_autocomplete(q: str, limit: int = 20):
    return remote(lambda: services.discover.tag_autocomplete(q, limit))


@router.get("/tags/cached")
def cached_tags(limit: int = 60):
    return services.discover.cached_tags(limit)


@router.get("/ehentai/feed")
def ehentai_feed(
    q: str = "",
    category: str = "all",
    language: str = "all",
    min_rating: int | None = None,
    tag_names: str = "",
    next: str | None = None,
    prev: str | None = None,
):
    return remote(
        lambda: services.ehentai_discover.feed(
            query=q,
            category=category,
            language=language,
            min_rating=min_rating,
            tag_names=tag_names,
            next_cursor=next,
            prev_cursor=prev,
        )
    )


@router.get("/ehentai/popular")
def ehentai_popular():
    return remote(services.ehentai_discover.popular)


@router.get("/ehentai/random")
def ehentai_random():
    return remote(services.ehentai_discover.random)


@router.get("/ehentai/media")
def ehentai_media(url: str):
    media_type, content_length, iterator = remote(lambda: services.ehentai_discover.open_media(url))
    headers = {"Cache-Control": "private, max-age=86400"}
    if content_length:
        headers["Content-Length"] = content_length
    return StreamingResponse(iterator, media_type=media_type, headers=headers)


@router.get("/ehentai/galleries/{gid}/reader-state")
def ehentai_reader_state(gid: int):
    return services.reader.get_ehentai_state(gid)


@router.post("/ehentai/galleries/{gid}/{token}/reading-sessions")
def start_ehentai_reading_session(gid: int, token: str, payload: ReadingSessionStart):
    try:
        return services.reader.start_ehentai_session(gid, token, payload.session_key, payload.page_index)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.patch("/ehentai/galleries/{gid}/reading-sessions/{session_id}")
def patch_ehentai_reading_session(gid: int, session_id: int, patch: ReadingSessionPatch):
    try:
        return services.reader.update_ehentai_session(
            gid,
            session_id,
            patch.duration_seconds,
            patch.page_index,
            patch.finished,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/ehentai/galleries/{gid}/{token}/pages/{page}/thumb")
def ehentai_gallery_page_thumb(gid: int, token: str, page: int):
    data, media_type = remote(lambda: services.ehentai_discover.get_page_thumbnail(gid, token, page))
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/ehentai/galleries/{gid}/{token}/pages/{page}")
def ehentai_gallery_page(gid: int, token: str, page: int, reader_retry: int = 0):
    media_type, content_length, iterator = remote(
        lambda: services.ehentai_discover.open_page_image(gid, token, page, retry=reader_retry)
    )
    headers = {"Cache-Control": "private, max-age=3600"}
    if content_length:
        headers["Content-Length"] = content_length
    return StreamingResponse(iterator, media_type=media_type, headers=headers)


@router.get("/ehentai/galleries/{gid}/{token}/torrents")
def ehentai_gallery_torrents(gid: int, token: str):
    torrents = remote(lambda: services.ehentai_client.gallery_torrents(gid, token))
    return {
        "gid": gid,
        "token": token.strip().lower(),
        "qbittorrent_ready": services.ehentai_imports._qb_ready_for_download(),
        "default_library_id": services.qb_client.save_library_id,
        "result": torrents,
    }


@router.post("/ehentai/galleries/{gid}/{token}/import")
def ehentai_gallery_import(gid: int, token: str, payload: EhentaiImportRequest | None = None):
    req = payload or EhentaiImportRequest()
    try:
        return services.ehentai_imports.enqueue(
            gid,
            token,
            mode=req.mode,
            torrent_hash=req.torrent_hash,
            library_id=req.library_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/ehentai/galleries/{gid}/{token}")
def ehentai_gallery(gid: int, token: str):
    return remote(lambda: services.ehentai_discover.gallery(gid, token))
