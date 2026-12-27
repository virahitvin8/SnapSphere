"""Event-scoped revocable photographer invite management and token verification."""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    ActorContext,
    create_photographer_jwt,
    generate_invite_token,
    hash_token,
    load_authorized_event,
    require_host_or_admin,
)
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import Event, EventMember, format_utc_iso, new_uuid, utc_now
from app.schemas import (
    CreateInviteRequest,
    VerifyPhotographerTokenRequest,
    event_to_summary_dto,
    member_to_dto,
)
from app.services.event_helpers import get_event_stats, log_activity

router = APIRouter(tags=["invites"])


@router.post("/api/events/{event_id}/invites", status_code=status.HTTP_201_CREATED)
async def create_photographer_invite(
    event_id: str,
    payload: CreateInviteRequest,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Create a revocable event-scoped photographer invite token (plaintext returned once)."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    raw_token, token_hash, hint = generate_invite_token()
    now = utc_now()

    member = EventMember(
        id=new_uuid(),
        event_id=event.id,
        user_id=None,
        role="photographer",
        photographer_name=payload.photographer_name.strip(),
        photographer_email=payload.photographer_email,
        invite_token_hash=token_hash,
        invite_token_hint=hint,
        status="pending",
        invited_by_user_id=actor.user_id,
        expires_at=now + timedelta(hours=payload.expires_in_hours),
    )
    db.add(member)
    await db.flush()
    await log_activity(
        db,
        action="invite.created",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event_member",
        resource_id=member.id,
        metadata={"photographer_name": member.photographer_name, "hint": hint},
    )
    await db.commit()
    await db.refresh(member)

    origin = get_settings().frontend_origin.rstrip("/")
    return {
        "invite": member_to_dto(member),
        "invite_token": raw_token,
        "invite_url": f"{origin}/photographer?token={raw_token}",
    }


@router.get("/api/events/{event_id}/invites")
async def list_photographer_invites(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """List photographer invites for an owned event."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    members = (
        await db.execute(
            select(EventMember)
            .where(EventMember.event_id == event.id, EventMember.role == "photographer")
            .order_by(EventMember.created_at.desc())
        )
    ).scalars().all()

    now = utc_now()
    for m in members:
        if m.status in ("pending", "active") and m.expires_at is not None and m.expires_at <= now:
            m.status = "expired"
    await db.commit()

    return {"invites": [member_to_dto(m) for m in members]}


@router.delete("/api/events/{event_id}/invites/{invite_id}")
async def revoke_photographer_invite(
    event_id: str,
    invite_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Immediately revoke a photographer invite, blocking any further API requests using its JWT."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    member = (
        await db.execute(
            select(EventMember).where(
                EventMember.id == invite_id,
                EventMember.event_id == event.id,
                EventMember.role == "photographer",
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Photographer invite not found.",
        )

    now = utc_now()
    member.status = "revoked"
    member.revoked_at = now
    await log_activity(
        db,
        action="invite.revoked",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event_member",
        resource_id=member.id,
    )
    await db.commit()

    return {
        "revoked": True,
        "invite_id": member.id,
        "status": "revoked",
        "revoked_at": format_utc_iso(now),
    }


@router.post("/api/photographer/verify-token")
async def verify_photographer_token(
    payload: VerifyPhotographerTokenRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Exchange a photographer invite token for an event-scoped Bearer JWT."""
    token_hash = hash_token(payload.invite_token.strip())
    row = (
        await db.execute(
            select(EventMember, Event)
            .join(Event, Event.id == EventMember.event_id)
            .where(
                EventMember.invite_token_hash == token_hash,
                EventMember.role == "photographer",
                Event.deleted_at.is_(None),
            )
        )
    ).first()
    if row is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Photographer invite token was not found.",
        )

    member, event = row
    now = utc_now()
    if member.status == "revoked" or member.revoked_at is not None:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INVITE_REVOKED_OR_EXPIRED",
            message="Photographer invite has been revoked.",
        )
    if member.expires_at is not None and member.expires_at <= now:
        member.status = "expired"
        await db.commit()
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INVITE_REVOKED_OR_EXPIRED",
            message="Photographer invite has expired.",
        )

    if member.status == "pending":
        member.status = "active"
        member.accepted_at = now
    member.last_used_at = now

    await log_activity(
        db,
        action="invite.verified",
        actor_role="photographer",
        event_id=event.id,
        resource_type="event_member",
        resource_id=member.id,
    )
    await db.commit()
    await db.refresh(member)

    access_token, expires_in = create_photographer_jwt(member)
    stats = await get_event_stats(db, event.id)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "role": "photographer",
        "event": event_to_summary_dto(event, stats),
        "member": member_to_dto(member),
    }
