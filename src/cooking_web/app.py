"""The web app: FastAPI over the cooking agent.

    cooking-web serve [--host 127.0.0.1] [--port 8000]   run it (WEB_MODE=scripted|live)
    cooking-web migrate                                   apply database migrations and exit

Provider credentials stay on the server (``.env``, as for the CLI): the
browser only ever talks to this app.
"""

from __future__ import annotations

import argparse
import asyncio
import collections
import contextlib
import logging
import os
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import auth, community, cooks, drafts, imports, pantry, profiles, rag, recipes, shopping, ws
from .appstate import AppState, get_state
from .db import Database
from .kitchen.runtime import KitchenRegistry
from .providers import ProviderSet, build_providers, new_stt
from .settings import WebSettings

log = logging.getLogger(__name__)

CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "cooking-web"
UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


class VoiceScript(BaseModel):
    phrases: list[str] = Field(max_length=50)


def database_for(settings: WebSettings) -> Database:
    if settings.database_url:
        from .postgres import PostgresDatabase

        return PostgresDatabase(settings.database_url)
    return Database(settings.db_path)


def open_database(settings: WebSettings) -> Database:
    db = database_for(settings)
    applied = db.migrate()
    if applied:
        log.info("applied migrations: %s", ", ".join(applied))
    return db


def create_app(settings: Optional[WebSettings] = None, providers: Optional[ProviderSet] = None,
               db: Optional[Database] = None) -> FastAPI:
    settings = settings or WebSettings.from_env()
    owns_db = db is None
    db = db or open_database(settings)
    providers = providers or build_providers(settings)
    state = AppState(settings=settings, db=db, providers=providers)

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        state.kitchens.loop = asyncio.get_running_loop()
        if providers.mode == "live":  # load the speech model now, not on the first "mic on"
            try:
                await asyncio.to_thread(new_stt, providers, 0)
            except Exception as e:
                log.warning("speech recognition isn't available: %s: %s", type(e).__name__, e)
        try:
            yield
        finally:
            await state.kitchens.close()
            if owns_db:
                db.close()

    app = FastAPI(title="Cooking Assistant", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.cooking = state
    state.kitchens = KitchenRegistry(db, providers, idle_s=settings.kitchen_idle_s)

    @app.middleware("http")
    async def csrf_and_headers(request: Request, call_next):
        if request.method in UNSAFE and request.url.path.startswith("/api/"):
            # A cross-site form can't set this header; a cross-site fetch that does is stopped by CORS preflight.
            if request.headers.get(CSRF_HEADER, "").lower() != CSRF_VALUE:
                return JSONResponse({"detail": "Missing the X-Requested-With header."}, status_code=403)
            origin = request.headers.get("origin")
            if origin and not ws.origin_allowed(state, origin, request.headers.get("host")):
                return JSONResponse({"detail": "Requests from other sites aren't allowed."}, status_code=403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    for r in (auth.router, profiles.router, recipes.router, imports.router, imports.cli_router, drafts.router,
              cooks.router, pantry.router, shopping.router, rag.router, community.router, ws.router):
        app.include_router(r)

    @app.get("/api/config")
    def config(request: Request, st: AppState = Depends(get_state)) -> dict:
        uid = auth.user_for_token(st, request.cookies.get(st.settings.cookie_name))
        cli_ok = False
        if uid is not None and imports.cli_import_allowed(st, uid):
            cli_ok = Path(st.settings.cli_db_path).expanduser().is_file()
        return st.providers.config() | {"cli_import_available": cli_ok}

    if providers.mode == "scripted":
        @app.post("/api/dev/voice-script")
        def voice_script(body: VoiceScript, uid: int = Depends(auth.current_user),
                         st: AppState = Depends(get_state)) -> dict:
            """Scripted mode only: what the next bursts of microphone sound are heard as."""
            q = st.providers.voice_scripts.setdefault(uid, collections.deque())
            q.extend(p.strip() for p in body.phrases if p.strip())
            return {"queued": len(q)}

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "mode": providers.mode}

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(rest: str):
        raise HTTPException(404, "No such API route.")

    static = settings.static_dir
    if static and Path(static).is_dir():
        root = Path(static).resolve()
        if (root / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=root / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            target = (root / path).resolve()
            if path and target.is_file() and root in target.parents:
                return FileResponse(target)
            return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    return app


def main(argv: Optional[list[str]] = None) -> None:
    from dotenv import load_dotenv

    load_dotenv()
    p = argparse.ArgumentParser(prog="cooking-web", description="The Cooking Assistant web app.")
    sub = p.add_subparsers(dest="cmd", required=True)
    sp = sub.add_parser("serve", help="run the web app")
    sp.add_argument("--host", default=os.environ.get("WEB_HOST", "127.0.0.1"))
    sp.add_argument("--port", type=int, default=int(os.environ.get("WEB_PORT", "8000")))
    sp.add_argument("--mode", choices=["scripted", "live"], help="override WEB_MODE")
    sub.add_parser("migrate", help="apply database migrations and exit")
    copy = sub.add_parser("copy-sqlite-to-postgres", help="copy the SQLite web database to an empty Postgres schema")
    copy.add_argument("--source", type=Path, help="SQLite source file (defaults to WEB_DB)")
    args = p.parse_args(argv)
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    settings = WebSettings.from_env()
    if args.cmd == "migrate":
        with contextlib.closing(database_for(settings)) as db:
            done = db.migrate()
            name = "Postgres" if db.postgres else settings.db_path
            print(f"{name}: applied {', '.join(done) if done else 'nothing (up to date)'}; "
                  f"at {max(db.applied_migrations(), default=0)}")
        return
    if args.cmd == "copy-sqlite-to-postgres":
        if not settings.database_url:
            p.error("Set WEB_DATABASE_URL to the Postgres connection string before copying.")
        from .migrate_postgres import copy_sqlite
        from .postgres import PostgresDatabase

        source = args.source or Path(settings.db_path)
        with contextlib.closing(PostgresDatabase(settings.database_url)) as db:
            db.migrate()
            counts = copy_sqlite(source, db)
        print(f"Copied and verified {sum(counts.values())} rows across {len(counts)} tables.")
        for table, count in counts.items():
            print(f"  {table}: {count}")
        return
    if args.mode:
        settings.mode = args.mode
    import uvicorn

    print(f"Cooking Assistant web app ({settings.mode} mode) on http://{args.host}:{args.port}")
    if not settings.static_dir:
        print("  No built frontend found: run `npm run build` in web/, or use `npm run dev` there (port 5173).")
    uvicorn.run(create_app(settings), host=args.host, port=args.port, ws_max_size=1 << 20, log_level="info")


if __name__ == "__main__":  # pragma: no cover
    main()
