"""Authentication, registration, login, demo-session, and current actor routes."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    ActorContext,
    create_host_jwt,
    get_current_actor,
    hash_secret,
    verify_secret,
)
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import User, new_uuid
from app.schemas import (
    DemoSessionRequest,
    LoginRequest,
    RegisterRequest,
    user_to_dto,
)
from app.services.event_helpers import get_or_create_demo_host_and_seed, log_activity
from app.services.worker_service import process_media_batch

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Register a new host account and issue a Bearer JWT."""
    existing = (
        await db.execute(select(User).where(User.email == payload.email))
    ).scalar_one_or_none()
    if existing is not None:
        raise SnapSphereError(
            status_code=status.HTTP_409_CONFLICT,
            code="CONFLICT",
            message="An account with this email already exists.",
        )

    settings = get_settings()
    user = User(
        id=new_uuid(),
        email=payload.email,
        full_name=payload.full_name,
        password_hash=hash_secret(payload.password),
        role="host",
        is_demo=False,
        storage_quota_bytes=settings.default_storage_quota_bytes,
        storage_used_bytes=0,
    )
    db.add(user)
    await db.flush()
    await log_activity(
        db,
        action="user.registered",
        actor_role="host",
        actor_user_id=user.id,
        resource_type="user",
        resource_id=user.id,
    )
    await db.commit()
    await db.refresh(user)

    token, expires_in = create_host_jwt(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": user_to_dto(user),
    }


@router.post("/login")
async def login(
    payload: LoginRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Authenticate an existing host or admin account via email and password."""
    user = (
        await db.execute(select(User).where(User.email == payload.email))
    ).scalar_one_or_none()
    if user is None or not verify_secret(payload.password, user.password_hash):
        raise SnapSphereError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Invalid email or password.",
        )

    token, expires_in = create_host_jwt(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": user_to_dto(user),
    }


@router.post("/demo-session")
async def create_demo_session(
    background_tasks: BackgroundTasks,
    _payload: DemoSessionRequest | None = None,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Create or resume a non-privileged demo host session with seeded live & archive events."""
    if get_settings().production:
        raise SnapSphereError(404, "RESOURCE_NOT_FOUND", "Demo sessions are disabled.")
    demo_user, demo_event, pending_jobs = await get_or_create_demo_host_and_seed(db)
    for ev_id, media_ids in pending_jobs:
        if media_ids:
            background_tasks.add_task(process_media_batch, media_ids, ev_id)

    token, expires_in = create_host_jwt(demo_user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": user_to_dto(demo_user),
        "demo_event_id": demo_event.id,
        "demo_event_slug": demo_event.slug,
    }


@router.get("/me")
async def get_me(actor: ActorContext = Depends(get_current_actor)) -> dict[str, object]:
    """Return current authenticated host, admin, or event-scoped photographer identity."""
    return {
        "user": user_to_dto(actor.user) if actor.user is not None else None,
        "role": actor.role,
        "scoped_event_id": actor.scoped_event_id,
        "member_id": actor.member.id if actor.member is not None else None,
    }
