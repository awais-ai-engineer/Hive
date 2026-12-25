from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.auth.optional import get_optional_user
from app.db.models import Channel, MemberRole, Space, SpaceMember, SpaceRule, SpaceType, User
from app.db.session import get_session
from app.realtime.socket import evict_from_space, evict_public_chat_visitors, sio
from app.spaces import management
from app.spaces.permissions import require_below, require_role
from app.spaces.schemas import JoinIn, MemberRoleIn, RulesIn, SpaceCreate, SpaceOut, SpacePatch
from app.spaces.service import (
    create_space,
    discover,
    drop_private_access,
    get_member,
    list_members,
    load_space,
    member_for,
    space_out,
    update_space,
)
from app.workflows import engine

router = APIRouter(prefix="/spaces", tags=["spaces"])
Session = Annotated[AsyncSession, Depends(get_session)]
CurrentUser = Annotated[User, Depends(get_current_user)]
OptionalUser = Annotated[User | None, Depends(get_optional_user)]


@router.post("", response_model=SpaceOut, status_code=201)
async def post_space(data: SpaceCreate, session: Session, user: CurrentUser):
    space = await create_space(session, user, data)
    await sio.emit("spaces:updated", {}, room=f"user:{user.id}")
    return space


@router.get("")
async def get_spaces(
    session: Session,
    viewer: OptionalUser,
    q: str | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    return await discover(session, q, cursor, limit, viewer)


@router.get("/{slug}", response_model=SpaceOut)
async def get_space(slug: str, session: Session, viewer: OptionalUser):
    space, member = await load_space(session, slug, viewer)
    return await space_out(session, space, member)


@router.patch("/{slug}", response_model=SpaceOut)
async def patch_space(slug: str, data: SpacePatch, session: Session, user: CurrentUser):
    space, member = await load_space(session, slug, user)
    require_role(member.role if member else None, MemberRole.admin)
    if "public_chat" in data.model_fields_set and space.type == SpaceType.community:
        space = await session.get(Space, space.id, with_for_update=True, populate_existing=True)
        if space.public_chat and data.public_chat is False:
            await evict_public_chat_visitors(session, space.id)
    await update_space(session, space, data)
    updated_member = await member_for(session, space.id, user.id)
    return await space_out(session, space, updated_member)


@router.delete("/{slug}", status_code=204)
async def delete_space(slug: str, session: Session, user: CurrentUser):
    space, member = await load_space(session, slug, user)
    require_role(member.role if member else None, MemberRole.owner)
    channels = list(await session.scalars(select(Channel.id).where(Channel.space_id == space.id)))
    await session.delete(space)
    await session.commit()
    # Closing the rooms removes every connected socket, including those on other instances.
    for channel_id in channels:
        await sio.close_room(f"channel:{channel_id}")
    await sio.close_room(f"space:{space.id}")
    await sio.close_room(f"member-space:{space.id}")


@router.post("/{slug}/join", response_model=SpaceOut)
async def join_space(slug: str, session: Session, user: CurrentUser, data: Annotated[JoinIn | None, Body()] = None):
    space = await session.scalar(select(Space).where(Space.slug == slug).with_for_update())
    if space is None:
        raise HTTPException(404, "Space not found")
    existing = await session.get(SpaceMember, (space.id, user.id))
    if existing and existing.banned_until and existing.banned_until > datetime.now(UTC):
        raise HTTPException(403, "Banned from space")
    if existing:
        return await space_out(session, space, existing)
    if space.type == SpaceType.workspace:
        # Password signup does not verify email ownership. A claimed suffix
        # is not proof of employment; invitation is the current safe join path.
        raise HTTPException(403, "Invite required until email ownership is verified")
    has_rules = await session.scalar(select(SpaceRule.id).where(SpaceRule.space_id == space.id).limit(1))
    if space.type == SpaceType.community and has_rules and not (data and data.agreedToRules):
        raise HTTPException(409, {"code": "rules_not_agreed", "message": "Please agree to the community rules"})
    member = SpaceMember(space_id=space.id, user_id=user.id, role=MemberRole.member,
        rules_agreed_at=datetime.now(UTC) if space.type == SpaceType.community and has_rules else None)
    session.add(member)
    await session.commit()
    await session.refresh(member)
    out = await space_out(session, space, member)
    await engine.on_member_joined(space.id, user.id)
    return out


@router.get("/{slug}/rules")
async def get_rules(slug: str, session: Session, viewer: OptionalUser):
    space, _ = await load_space(session, slug, viewer)
    return await management.rules(session, space.id)


@router.put("/{slug}/rules")
async def put_rules(slug: str, data: RulesIn, session: Session, user: CurrentUser):
    space, member = await load_space(session, slug, user)
    require_role(member.role if member else None, MemberRole.admin)
    return await management.replace_rules(session, space, data.rules)


@router.delete("/{slug}/members/me", status_code=204)
async def leave_space(slug: str, session: Session, user: CurrentUser):
    space, _ = await load_space(session, slug, user)
    member = await session.get(SpaceMember, (space.id, user.id))
    if member is None:
        raise HTTPException(404, "Member not found")
    if member.role == MemberRole.owner:
        raise HTTPException(409, "Owner cannot leave")
    await session.delete(member)
    await drop_private_access(session, space.id, user.id)
    await session.commit()
    await evict_from_space(user.id, space.id)


@router.get("/{slug}/members")
async def get_members(
    slug: str,
    session: Session,
    viewer: OptionalUser,
    cursor: str | None = None,
):
    space, _ = await load_space(session, slug, viewer)
    return await list_members(session, space, cursor)


@router.patch("/{slug}/members/{user_id}")
async def change_member_role(
    slug: str, user_id: str, data: MemberRoleIn, session: Session, user: CurrentUser
):
    space, actor_member = await load_space(session, slug, user)
    require_role(actor_member.role if actor_member else None, MemberRole.admin)
    target = await get_member(session, space.id, user_id)
    actor_role = actor_member.role
    require_below(actor_role, target.role)
    require_below(actor_role, data.role)
    target.role = data.role
    await session.commit()
    return {"user_id": user_id, "role": target.role}


@router.delete("/{slug}/members/{user_id}", status_code=204)
async def kick_member(slug: str, user_id: str, session: Session, user: CurrentUser):
    space, actor_member = await load_space(session, slug, user)
    require_role(actor_member.role if actor_member else None, MemberRole.moderator)
    target = await get_member(session, space.id, user_id)
    require_below(actor_member.role, target.role)
    await session.delete(target)
    await drop_private_access(session, space.id, user_id)
    await session.commit()
    await evict_from_space(user_id, space.id)
