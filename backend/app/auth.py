"""Authentication, password/PIN hashing, token helpers, and RBAC dependencies."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import Lock

import jwt
from fastapi import Depends, Header, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import Event, EventMember, User


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def hash_secret(plain: str) -> str:
    """Hash a password or 4-digit PIN using stdlib PBKDF2-HMAC-SHA256."""
    settings = get_settings()
    salt = os.urandom(16)
    iterations = settings.pbkdf2_iterations
    digest = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt, iterations)
    salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
    digest_b64 = base64.urlsafe_b64encode(digest).decode("ascii")
    return f"pbkdf2_sha256${iterations}${salt_b64}${digest_b64}"


def verify_secret(plain: str, encoded: str | None) -> bool:
    """Verify a password or PIN against a PBKDF2-HMAC-SHA256 encoded hash."""
    if not encoded:
        return False
    try:
        scheme, iter_str, salt_b64, digest_b64 = encoded.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
        expected = base64.urlsafe_b64decode(digest_b64.encode("ascii"))
        actual = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    """Return SHA-256 hex digest for invite or search tokens."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_invite_token() -> tuple[str, str, str]:
    """Generate (raw_invite_token, sha256_hash, last_4_hint)."""
    raw = f"ss_inv_{secrets.token_urlsafe(32)}"
    return raw, hash_token(raw), raw[-4:]


def generate_search_token() -> tuple[str, str]:
    """Generate (raw_search_token, sha256_hash)."""
    raw = f"ss_st_{secrets.token_urlsafe(32)}"
    return raw, hash_token(raw)


def generate_event_slug() -> str:
    """Generate a hard-to-guess URL-safe 12-char alphanumeric event slug."""
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(12))


def hash_client_ip(client_ip: str | None) -> str | None:
    """One-way keyed hash of client IP for privacy-preserving rate/audit logs."""
    if not client_ip:
        return None
    secret = get_settings().jwt_secret_key.encode("utf-8")
    return hmac.new(secret, client_ip.encode("utf-8"), hashlib.sha256).hexdigest()


def _derive_stream_key(key_material: str, nonce: bytes) -> tuple[bytes, bytes]:
    enc_key = hashlib.sha256(b"enc:" + key_material.encode("utf-8") + nonce).digest()
    mac_key = hashlib.sha256(b"mac:" + key_material.encode("utf-8")).digest()
    return enc_key, mac_key


def encrypt_sensitive_value(plaintext: str) -> str:
    """Encrypt an OAuth refresh token using stdlib authenticated SHA-256 stream + HMAC."""
    settings = get_settings()
    key_material = settings.google_drive_token_enc_key or settings.jwt_secret_key
    nonce = os.urandom(16)
    enc_key, mac_key = _derive_stream_key(key_material, nonce)

    data = plaintext.encode("utf-8")
    keystream = bytearray()
    counter = 0
    while len(keystream) < len(data):
        block = hashlib.sha256(enc_key + counter.to_bytes(4, "big")).digest()
        keystream.extend(block)
        counter += 1

    ciphertext = bytes(b ^ k for b, k in zip(data, keystream[: len(data)]))
    tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    return "v1.{}.{}.{}".format(
        base64.urlsafe_b64encode(nonce).decode("ascii"),
        base64.urlsafe_b64encode(ciphertext).decode("ascii"),
        base64.urlsafe_b64encode(tag).decode("ascii"),
    )


def decrypt_sensitive_value(token: str) -> str:
    """Decrypt a value produced by encrypt_sensitive_value."""
    settings = get_settings()
    key_material = settings.google_drive_token_enc_key or settings.jwt_secret_key
    version, nonce_b64, cipher_b64, tag_b64 = token.split(".", 3)
    if version != "v1":
        raise ValueError("Unsupported encrypted token version")
    nonce = base64.urlsafe_b64decode(nonce_b64.encode("ascii"))
    ciphertext = base64.urlsafe_b64decode(cipher_b64.encode("ascii"))
    tag = base64.urlsafe_b64decode(tag_b64.encode("ascii"))
    enc_key, mac_key = _derive_stream_key(key_material, nonce)
    expected_tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected_tag):
        raise ValueError("Encrypted token authentication failed")

    keystream = bytearray()
    counter = 0
    while len(keystream) < len(ciphertext):
        block = hashlib.sha256(enc_key + counter.to_bytes(4, "big")).digest()
        keystream.extend(block)
        counter += 1
    plaintext = bytes(b ^ k for b, k in zip(ciphertext, keystream[: len(ciphertext)]))
    return plaintext.decode("utf-8")


def create_host_jwt(user: User) -> tuple[str, int]:
    """Create Host or Admin Bearer JWT."""
    settings = get_settings()
    now = int(time.time())
    expires_in = settings.host_token_expire_seconds
    payload = {
        "sub": user.id,
        "role": user.role,
        "email": user.email,
        "iat": now,
        "exp": now + expires_in,
        "jti": str(uuid.uuid4()),
    }
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, expires_in


def create_photographer_jwt(member: EventMember) -> tuple[str, int]:
    """Create event-scoped Photographer Bearer JWT."""
    settings = get_settings()
    now = int(time.time())
    expires_in = settings.photographer_token_expire_seconds
    if member.expires_at is not None:
        remaining = int((member.expires_at - utc_now()).total_seconds())
        expires_in = max(1, min(expires_in, remaining))
    payload = {
        "sub": member.id,
        "role": "photographer",
        "event_id": member.event_id,
        "member_id": member.id,
        "iat": now,
        "exp": now + expires_in,
        "jti": str(uuid.uuid4()),
    }
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, expires_in


def _pin_version_hash(pin_hash: str) -> str:
    return hashlib.sha256(pin_hash.encode("utf-8")).hexdigest()[:16]


def create_pin_token(event: Event) -> tuple[str, int]:
    """Create signed guest PIN token bound to event_id and current pin_hash."""
    if not event.pin_hash:
        raise ValueError("Cannot issue PIN token when event has no PIN")
    settings = get_settings()
    now = int(time.time())
    expires_in = settings.pin_token_expire_seconds
    payload = {
        "sub": "guest_pin",
        "role": "guest_pin",
        "event_id": event.id,
        "pin_version_hash": _pin_version_hash(event.pin_hash),
        "iat": now,
        "exp": now + expires_in,
        "jti": str(uuid.uuid4()),
    }
    encoded = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return f"ss_pin_{encoded}", expires_in


def verify_pin_token(raw_token: str | None, event: Event) -> bool:
    """Validate a guest PIN token against the target event and current pin_hash."""
    if not raw_token or not event.pin_hash:
        return False
    jwt_str = raw_token[7:] if raw_token.startswith("ss_pin_") else raw_token
    settings = get_settings()
    try:
        claims = jwt.decode(
            jwt_str,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.PyJWTError:
        return False
    return (
        claims.get("role") == "guest_pin"
        and claims.get("event_id") == event.id
        and claims.get("pin_version_hash") == _pin_version_hash(event.pin_hash)
    )


def create_oauth_state_token(user_id: str) -> str:
    """Create short-lived signed CSRF state token for Google Drive OAuth."""
    settings = get_settings()
    now = int(time.time())
    payload = {
        "sub": user_id,
        "role": "drive_oauth_state",
        "iat": now,
        "exp": now + 900,
        "jti": str(uuid.uuid4()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def verify_oauth_state_token(state: str, user_id: str) -> bool:
    """Validate signed CSRF state token for Google Drive OAuth."""
    settings = get_settings()
    try:
        claims = jwt.decode(state, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    except jwt.PyJWTError:
        return False
    return claims.get("role") == "drive_oauth_state" and claims.get("sub") == user_id


def decode_bearer_jwt(token: str) -> dict[str, object]:
    """Decode and validate signature/expiry of a Bearer JWT."""
    settings = get_settings()
    try:
        return jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.PyJWTError as exc:
        raise SnapSphereError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Invalid or expired authentication token.",
        ) from exc


@dataclass
class ActorContext:
    """Resolved request actor from Authorization Bearer JWT."""

    role: str
    user: User | None = None
    user_id: str | None = None
    member: EventMember | None = None
    scoped_event_id: str | None = None


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise SnapSphereError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing Authorization bearer token.",
        )
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise SnapSphereError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Invalid Authorization header format.",
        )
    return parts[1].strip()


async def get_current_actor(
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> ActorContext:
    """Authenticate Host, Admin, or Event-Scoped Photographer JWT on every request."""
    raw_token = _extract_bearer_token(authorization)
    claims = decode_bearer_jwt(raw_token)
    role = claims.get("role")

    if role == "photographer":
        member_id = str(claims.get("member_id") or claims.get("sub") or "")
        event_id = str(claims.get("event_id") or "")
        if not member_id or not event_id:
            raise SnapSphereError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                code="UNAUTHORIZED",
                message="Malformed photographer token.",
            )

        stmt = (
            select(EventMember)
            .join(Event, Event.id == EventMember.event_id)
            .where(
                EventMember.id == member_id,
                EventMember.event_id == event_id,
                EventMember.role == "photographer",
                Event.deleted_at.is_(None),
            )
        )
        member = (await db.execute(stmt)).scalar_one_or_none()
        if member is None:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="INVITE_REVOKED_OR_EXPIRED",
                message="Photographer invite is no longer valid.",
            )

        now = utc_now()
        if member.status != "active" or member.revoked_at is not None:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="INVITE_REVOKED_OR_EXPIRED",
                message="Photographer invite has been revoked.",
            )
        if member.expires_at is not None and member.expires_at <= now:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="INVITE_REVOKED_OR_EXPIRED",
                message="Photographer invite has expired.",
            )

        return ActorContext(
            role="photographer",
            user=None,
            user_id=member.user_id,
            member=member,
            scoped_event_id=member.event_id,
        )

    if role in ("host", "admin"):
        user_id = str(claims.get("sub") or "")
        if not user_id:
            raise SnapSphereError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                code="UNAUTHORIZED",
                message="Malformed authentication token.",
            )
        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
        if user is None:
            raise SnapSphereError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                code="UNAUTHORIZED",
                message="User account no longer exists.",
            )
        return ActorContext(
            role=user.role,
            user=user,
            user_id=user.id,
            member=None,
            scoped_event_id=None,
        )

    raise SnapSphereError(
        status_code=status.HTTP_401_UNAUTHORIZED,
        code="UNAUTHORIZED",
        message="Unsupported token role.",
    )


async def require_host_or_admin(actor: ActorContext = Depends(get_current_actor)) -> ActorContext:
    """Restrict endpoint to host or admin roles."""
    if actor.role not in ("host", "admin") or actor.user is None:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FORBIDDEN",
            message="Host or admin role is required for this operation.",
        )
    return actor


async def load_authorized_event(
    event_id: str,
    actor: ActorContext,
    db: AsyncSession,
    *,
    allow_photographer: bool = True,
) -> Event:
    """Load non-deleted event and enforce ownership / event-scoped photographer access."""
    event = (
        await db.execute(
            select(Event).where(Event.id == event_id, Event.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if event is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="EVENT_NOT_FOUND",
            message="Event not found.",
        )

    if actor.role == "admin":
        return event

    if actor.role == "host":
        if event.owner_user_id != actor.user_id:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="FORBIDDEN",
                message="You do not have permission to access this event.",
            )
        return event

    if actor.role == "photographer":
        if not allow_photographer or actor.scoped_event_id != event.id:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="FORBIDDEN",
                message="Photographer access is restricted to the assigned event.",
            )
        return event

    raise SnapSphereError(
        status_code=status.HTTP_403_FORBIDDEN,
        code="FORBIDDEN",
        message="Access denied.",
    )


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter for PIN & search endpoints."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, max_attempts: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._events[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_attempts:
                raise SnapSphereError(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    code="RATE_LIMITED",
                    message="Too many requests. Please wait a moment and try again.",
                    details={"retry_after_seconds": window_seconds},
                )
            bucket.append(now)

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


rate_limiter = SlidingWindowRateLimiter()
