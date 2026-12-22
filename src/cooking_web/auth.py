"""Email/password accounts with server-managed sessions.

* Passwords are hashed with Argon2 through ``pwdlib`` (the maintained hashing
  library FastAPI's docs recommend); nothing here implements crypto itself.
* A session is a random 256-bit token in an HttpOnly, SameSite=Lax cookie; the
  database keeps only its SHA-256, an expiry and when it was last seen. Signing
  out deletes the row, so the cookie stops working everywhere at once.
* The signed-in user is always taken from the session (``current_user``),
  never from anything the client sends.
* Unsafe requests must carry ``X-Requested-With: cooking-web`` (checked in
  middleware in app.py): a cross-site page can't add that header without a
  CORS preflight, which this server never allows.
"""

from __future__ import annotations

import hashlib
import re
import secrets
import time
from collections import defaultdict, deque
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pwdlib import PasswordHash
from pydantic import BaseModel, Field

from .appstate import AppState, get_state

router = APIRouter(prefix="/api/auth", tags=["auth"])
_hasher = PasswordHash.recommended()
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_FAILURES = 10
FAILURE_WINDOW_S = 15 * 60


class UserOut(BaseModel):
    id: int
    email: str
    display_name: str
    onboarded: bool
    community_moderator: bool = False


class SignUp(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=200)
    display_name: str = Field(default="", max_length=80)


class SignIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=200)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _hasher.verify(password, hashed)
    except Exception:
        return False


def user_out(st: AppState, user_id: int) -> UserOut:
    row = st.db.one("SELECT u.id, u.email, u.display_name, COALESCE(p.onboarded, 0) AS onboarded "
                    "FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?", (user_id,))
    if row is None:
        raise HTTPException(401, "Not signed in.")
    return UserOut(id=row["id"], email=row["email"], display_name=row["display_name"],
                   onboarded=bool(row["onboarded"]), community_moderator=user_id == st.settings.community_moderator_user_id)


def create_user(st: AppState, email: str, password: str, display_name: str = "") -> int:
    email = email.strip().lower()
    if not _EMAIL.match(email):
        raise HTTPException(422, "That doesn't look like an email address.")
    now = time.time()
    with st.db.tx() as c:
        if c.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            raise HTTPException(409, "An account with that email already exists. Sign in instead.")
        cur = c.execute("INSERT INTO users (email, password_hash, display_name, created_at) VALUES (?, ?, ?, ?) RETURNING id",
                        (email, hash_password(password), display_name.strip() or email.split("@")[0], now))
        uid = cur.fetchone()["id"]
        c.execute("INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)", (uid, now))
    return uid


def create_session(st: AppState, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = time.time()
    st.db.run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen) VALUES (?, ?, ?, ?, ?)",
              (hash_token(token), user_id, now, now + st.settings.session_days * 86400, now))
    return token


def user_for_token(st: AppState, token: Optional[str]) -> Optional[int]:
    """The user a session token belongs to, or None. Slides the expiry forward (at most hourly)."""
    if not token:
        return None
    h = hash_token(token)
    row = st.db.one("SELECT user_id, expires_at, last_seen FROM sessions WHERE token_hash = ?", (h,))
    now = time.time()
    if row is None:
        return None
    if row["expires_at"] < now:
        st.db.run("DELETE FROM sessions WHERE token_hash = ?", (h,))
        return None
    if now - row["last_seen"] > 3600:
        st.db.run("UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?",
                  (now, now + st.settings.session_days * 86400, h))
    return int(row["user_id"])


def _set_cookie(st: AppState, response: Response, token: str) -> None:
    response.set_cookie(st.settings.cookie_name, token, max_age=st.settings.session_days * 86400,
                        httponly=True, samesite="lax", secure=st.settings.cookie_secure, path="/")


def current_user(request: Request, st: AppState = Depends(get_state)) -> int:
    """FastAPI dependency: the signed-in user's id, or 401."""
    uid = user_for_token(st, request.cookies.get(st.settings.cookie_name))
    if uid is None:
        raise HTTPException(401, "Not signed in.")
    return uid


# -- sign-in throttling (in memory; single instance) ---------------------------
_failures: dict[str, deque] = defaultdict(deque)


def _throttled(key: str) -> bool:
    q = _failures[key]
    now = time.time()
    while q and now - q[0] > FAILURE_WINDOW_S:
        q.popleft()
    return len(q) >= MAX_FAILURES


# -- routes ------------------------------------------------------------------
@router.post("/signup", response_model=UserOut, status_code=201)
def signup(body: SignUp, response: Response, st: AppState = Depends(get_state)) -> UserOut:
    uid = create_user(st, body.email, body.password, body.display_name)
    _set_cookie(st, response, create_session(st, uid))
    return user_out(st, uid)


@router.post("/signin", response_model=UserOut)
def signin(body: SignIn, request: Request, response: Response, st: AppState = Depends(get_state)) -> UserOut:
    email = body.email.strip().lower()
    key = f"{email}|{request.client.host if request.client else ''}"
    if _throttled(key):
        raise HTTPException(429, "Too many attempts. Wait a few minutes and try again.")
    row = st.db.one("SELECT id, password_hash FROM users WHERE email = ?", (email,))
    if row is None or not verify_password(body.password, row["password_hash"]):
        _failures[key].append(time.time())
        raise HTTPException(401, "That email and password don't match an account.")
    _failures.pop(key, None)
    _set_cookie(st, response, create_session(st, int(row["id"])))
    return user_out(st, int(row["id"]))


@router.post("/signout", status_code=204)
async def signout(request: Request, st: AppState = Depends(get_state)) -> Response:
    token = request.cookies.get(st.settings.cookie_name)
    if token:
        digest = hash_token(token)
        st.db.run("DELETE FROM sessions WHERE token_hash = ?", (digest,))
        for socket in st.session_sockets.get(digest, ()):
            socket.set()
    response = Response(status_code=204)
    response.delete_cookie(st.settings.cookie_name, path="/")
    return response


@router.get("/me", response_model=UserOut)
def me(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> UserOut:
    return user_out(st, uid)
