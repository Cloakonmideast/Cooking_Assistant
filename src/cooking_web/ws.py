"""The kitchen WebSocket, /api/ws.

Authenticated by the session cookie on the handshake: the account is derived
from the cookie, never from anything the client says. A cross-site page can't
open it (the Origin must be this site or an allowed origin). A signed-out or
expired session closes with code 4401. Revocation is immediate at sign-out and
the periodic check also catches expiry.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from typing import Optional
from urllib.parse import urlparse

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .appstate import AppState, ws_state
from .auth import hash_token, user_for_token
from .kitchen.runtime import Conn

log = logging.getLogger(__name__)
router = APIRouter()

CLOSE_SIGNED_OUT = 4401
CLOSE_BAD_ORIGIN = 4403
RECHECK_S = 60.0
MAX_TEXT = 64 * 1024
MAX_FRAME = 16000  # bytes of PCM per binary frame (0.5 s at 16 kHz); bigger frames are dropped
OUTBOX_LIMIT = 128
OUTBOX_AUDIO_LIMIT = 96  # reserve room for control messages when audio backs up


def origin_allowed(st: AppState, origin: Optional[str], host: Optional[str]) -> bool:
    if not origin:
        return True  # not a browser (tests, CLI tools): the cookie still has to be valid
    if origin in st.settings.allowed_origins:
        return True
    o = urlparse(origin)
    return bool(host) and o.netloc == host


@router.websocket("/api/ws")
async def kitchen_ws(ws: WebSocket) -> None:
    st = ws_state(ws)
    await ws.accept()
    if not origin_allowed(st, ws.headers.get("origin"), ws.headers.get("host")):
        await ws.close(code=CLOSE_BAD_ORIGIN)
        return
    token = ws.cookies.get(st.settings.cookie_name)
    uid = user_for_token(st, token)
    if uid is None:
        await ws.close(code=CLOSE_SIGNED_OUT, reason="signed out")
        return

    loop = asyncio.get_running_loop()
    digest = hash_token(token)
    revoked = asyncio.Event()
    overloaded = asyncio.Event()
    st.session_sockets.setdefault(digest, set()).add(revoked)
    outbox: asyncio.Queue = asyncio.Queue(maxsize=OUTBOX_LIMIT)

    def enqueue(item) -> None:
        if revoked.is_set() or overloaded.is_set():
            return
        if item[0] == "b" and outbox.qsize() >= OUTBOX_AUDIO_LIMIT:
            return
        try:
            outbox.put_nowait(item)
        except asyncio.QueueFull:
            overloaded.set()

    def put(item) -> None:
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is loop:
            enqueue(item)
        else:
            loop.call_soon_threadsafe(enqueue, item)

    conn = Conn("", send_text=lambda t: put(("t", t)), send_bytes=lambda b: put(("b", b)))
    kitchen = st.kitchens.get(uid)
    kitchen.attach(conn)

    async def writer() -> None:
        while True:
            kind, data = await outbox.get()
            if kind == "t":
                await ws.send_text(data)
            else:
                await ws.send_bytes(data)

    async def recheck() -> None:
        while True:
            try:
                await asyncio.wait_for(revoked.wait(), timeout=RECHECK_S)
                return
            except TimeoutError:
                pass
            if user_for_token(st, token) != uid:
                revoked.set()
                return

    async def reader() -> None:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect" or revoked.is_set() or overloaded.is_set():
                return
            if msg.get("bytes") is not None:
                frame = msg["bytes"]
                if len(frame) <= MAX_FRAME and len(frame) % 2 == 0:
                    kitchen.feed(conn, frame)
                continue
            text = msg.get("text")
            if not text or len(text) > MAX_TEXT:
                continue
            try:
                data = json.loads(text)
            except ValueError:
                conn.send_json({"type": "error", "message": "That message wasn't valid JSON."})
                continue
            if not isinstance(data, dict):
                continue
            await handle(kitchen, conn, data)

    tasks = [asyncio.create_task(coro) for coro in (writer(), reader(), recheck(), overloaded.wait())]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        log.exception("websocket handler failed")
    finally:
        with CancelScope(shield=True):
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            kitchen.detach(conn)
            sockets = st.session_sockets[digest]
            sockets.discard(revoked)
            if not sockets:
                del st.session_sockets[digest]
            with contextlib.suppress(WebSocketDisconnect, RuntimeError, OSError):
                if revoked.is_set():
                    await ws.close(code=CLOSE_SIGNED_OUT, reason="signed out")
                elif overloaded.is_set():
                    await ws.close(code=1013, reason="connection fell behind")


def _int(v) -> Optional[int]:
    try:
        return int(v) if v is not None else None
    except (TypeError, ValueError):
        return None


async def handle(kitchen, conn: Conn, data: dict) -> None:
    t = data.get("type")
    if t == "hello":
        conn.client_id = str(data.get("client_id") or "")[:64]
        kitchen.focus(conn, str(data.get("screen") or "other"), _int(data.get("cook_id")), _int(data.get("draft_id")))
        conn.send_json(kitchen.snapshot())
        pending = kitchen.agent.pending
        if pending is not None:
            from .kitchen.agent import LABELS, client_kind
            reading, index = pending[0], pending[1]
            conn.send_json({"type": "reading", "pending": {"kind": client_kind(reading), "index": index,
                                                           "label": LABELS.get(reading.part, "")}})
    elif t == "focus":
        kitchen.focus(conn, str(data.get("screen") or "other"), _int(data.get("cook_id")), _int(data.get("draft_id")))
        if conn.screen == "builder":
            conn.send_json({"type": "draft", "draft": kitchen.draft_api()})
    elif t == "say":
        action_id = str(data.get("action_id") or "")[:100]
        text = str(data.get("text") or "")
        ok = kitchen.say(conn, text)
        conn.send_json({"type": "action_result", "action_id": action_id, "ok": ok,
                        **({} if ok else {"error": "There was nothing to say."})})
    elif t == "action":
        action_id = str(data.get("action_id") or "")[:100]
        args = data.get("args") if isinstance(data.get("args"), dict) else {}
        out = await kitchen.run_action(conn, str(data.get("name") or ""), args, action_id,
                                       _int(data.get("expected_rev")))
        conn.send_json({"type": "action_result", "action_id": action_id, "ok": bool(out.get("ok")),
                        **({"error": out["error"]} if out.get("error") else {})})
    elif t == "voice_start":
        conn.chef_mode = data.get("chef") is True
        kitchen.audio_from = conn
        kitchen.start_voice(conn)
    elif t == "voice_stop":
        kitchen.stop_voice(conn)
    elif t == "mute":
        conn.muted = bool(data.get("muted"))
    elif t == "interrupt":
        if kitchen.audio_from is conn or kitchen.audio_from is None:
            kitchen.agent.client_interrupt(_int(data.get("heard_seq")))
    elif t == "ack_timers":
        ids = [i for i in (_int(x) for x in (data.get("ids") or [])[:50]) if i is not None]
        kitchen.timers.acknowledge(ids)
        kitchen._timers_changed()
    elif t == "ping":
        conn.send_json({"type": "pong"})
    else:
        conn.send_json({"type": "error", "message": f"Unknown message type {t!r}."})
