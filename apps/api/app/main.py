from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import router
from app.container import services


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Keep WAL open without a transaction; last-connection cleanup takes an exclusive lock.
    with services.db.connect() as keepalive:
        keepalive.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchall()
        services.jobs.recover_interrupted()
        services.library_index.recover_interrupted()
        services.source_renames.recover()
        services.archive.cache.recover_interrupted()
        services.archive.cache.start()
        services.export_jobs.sweep_exports()
        services.remote_replacements.start()
        services.library_scan_jobs.start()
        services.library_monitor.start()
        services.metadata_refresh.start()
        services.subscriptions.start()
        try:
            yield
        finally:
            services.remote_replacements.close()
            services.subscriptions.close()
            services.metadata_refresh.close()
            services.library_monitor.close()
            services.library_scan_jobs.close()
            services.archive.cache.close()
            services.ehentai_imports.close()
            services.ehentai_client.close()
            services.qb_client.close()


def create_app(enforce_auth: bool | None = None) -> FastAPI:
    app = FastAPI(title="NH Archive", version="0.4.6", lifespan=lifespan)
    should_enforce_auth = enforce_auth if enforce_auth is not None else os.environ.get("NH_ARCHIVE_AUTH_DISABLED", "").lower() not in {"1", "true", "yes"}
    app.state.enforce_auth = should_enforce_auth

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router, prefix="/api")
    web_dist = os.environ.get("NH_ARCHIVE_WEB_DIST")
    if web_dist:
        web_root = Path(web_dist)
        if not (web_root / "index.html").is_file():
            raise RuntimeError(f"Web build not found: {web_root}")
        for path in ("/demo", "/auth-concept"):
            app.add_api_route(
                path,
                lambda: FileResponse(web_root / "index.html"),
                include_in_schema=False,
            )
        app.mount("/", StaticFiles(directory=web_root, html=True), name="web")
    return app


app = create_app()
