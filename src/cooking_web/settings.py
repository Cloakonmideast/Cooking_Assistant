"""Web app settings, from the environment (and `.env`), on top of the CLI's
provider settings (``cooking_agent.config.Settings``), which are reused as-is.

WEB_MODE=scripted   development: scripted LLM/STT/TTS, no credentials needed
WEB_MODE=live       the providers configured for the CLI (Cloudflare/Gemini, Deepgram, pyttsx3)
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from cooking_agent.config import DEFAULT_RECIPE_DB, Settings

DEFAULT_WEB_DB = "~/.cooking-agent/web.db"


@dataclass
class WebSettings:
    mode: str = "scripted"  # scripted | live
    db_path: str = DEFAULT_WEB_DB
    database_url: Optional[str] = field(default=None, repr=False)
    cookie_name: str = "ca_session"
    cookie_secure: bool = False  # set COOKIE_SECURE=1 behind HTTPS
    session_days: int = 30
    allowed_origins: list[str] = field(default_factory=list)  # extra origins for the WebSocket/unsafe requests
    static_dir: Optional[str] = None  # built frontend (web/dist); None = don't serve
    cli_db_path: str = DEFAULT_RECIPE_DB  # the CLI's recipe book, for the explicit import
    cli_import_owner: Optional[str] = None  # email allowed to import CLI data; default: the first account
    community_moderator_user_id: Optional[int] = None
    kitchen_idle_s: float = 600.0  # unload a user's kitchen this long after their last connection closes
    agent: Settings = field(default_factory=Settings)

    @classmethod
    def from_env(cls) -> "WebSettings":
        e = os.environ.get
        repo_dist = Path(__file__).resolve().parents[2] / "web" / "dist"
        return cls(
            mode=(e("WEB_MODE") or "scripted").lower(),
            db_path=e("WEB_DB") or DEFAULT_WEB_DB,
            database_url=e("WEB_DATABASE_URL") or None,
            cookie_secure=(e("COOKIE_SECURE") or "").lower() in {"1", "true", "yes"},
            allowed_origins=[o.strip() for o in (e("WEB_ALLOWED_ORIGINS") or "").split(",") if o.strip()],
            static_dir=e("WEB_STATIC_DIR") or (str(repo_dist) if repo_dist.is_dir() else None),
            cli_db_path=e("CLI_RECIPE_DB") or e("RECIPE_DB") or DEFAULT_RECIPE_DB,
            cli_import_owner=(e("CLI_IMPORT_OWNER") or None),
            community_moderator_user_id=int(e("COMMUNITY_MODERATOR_USER_ID") or 0) or None,
            kitchen_idle_s=float(e("KITCHEN_IDLE_S") or 600),
            agent=Settings.from_env(),
        )
