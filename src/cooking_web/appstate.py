"""Process-wide state shared by routes, the WebSocket and the kitchen runtimes."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Optional

from fastapi import Request, WebSocket

from .db import Database
from .settings import WebSettings

if TYPE_CHECKING:  # pragma: no cover
    from .kitchen.runtime import KitchenRegistry
    from .providers import ProviderSet


@dataclass
class AppState:
    settings: WebSettings
    db: Database
    providers: "ProviderSet"
    kitchens: "KitchenRegistry" = None  # type: ignore[assignment]
    extra: dict[str, Any] = field(default_factory=dict)
    session_sockets: dict[str, set[asyncio.Event]] = field(default_factory=dict)


def get_state(request: Request) -> AppState:
    return request.app.state.cooking


def ws_state(ws: WebSocket) -> AppState:
    return ws.app.state.cooking


_current: Optional[AppState] = None
