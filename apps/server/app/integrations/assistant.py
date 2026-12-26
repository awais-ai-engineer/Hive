"""One explicitly selected public text channel per member. No provider key is needed."""
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert

from app.apps import tokens
from app.db.models import AssistantLink, Channel, ChannelType, IntegrationGrant, MemberRole, User
from app.messages.service import readable
from app.spaces.service import member_for

from .router import ApprovalIn, CurrentUser, Session, allowed, membership, rate

router = APIRouter(prefix="/spaces/{slug}/integrations/assistant", tags=["integrations"])
PROVIDER = "personal_assistant"
PREFIX = "hive_assist_"


class LinkIn(BaseModel):
    channel_id: str = Field(min_length=1, max_length=26)
    confirm_read: bool = False


async def check_channel(session, sid, uid, cid):
    channel = await session.get(Channel, cid)
    if not channel or channel.space_id != sid or channel.type != ChannelType.text or channel.is_private or channel.encrypted:
        raise HTTPException(403, "Choose an accessible public text channel")
    await readable(session, cid, uid)
    return channel


@router.get("")
async def status(slug: str, user: CurrentUser, session: Session):
    space, _ = await membership(session, slug, user)
    link = await session.get(AssistantLink, (space.id, user.id))
    enabled = await allowed(session, space.id, PROVIDER)
    active = False
    if link and enabled and link.expires_at > datetime.now(UTC):
        try:
            await check_channel(session, space.id, user.id, link.channel_id)
            active = True
        except HTTPException:
            pass
    return {"enabled": enabled, "link": None if not link else {
        "hint": link.token_hint, "channel": link.channel_id, "expires": link.expires_at,
        "last_used": link.last_used, "active": active}}


@router.put("/policy")
async def policy(slug: str, data: ApprovalIn, user: CurrentUser, session: Session):
    space, member = await membership(session, slug, user)
    if member.role not in {MemberRole.owner, MemberRole.admin}:
        raise HTTPException(403, "Workspace administrator required")
    stmt = insert(IntegrationGrant).values(space_id=space.id, provider=PROVIDER, enabled=data.enabled)
    await session.execute(stmt.on_conflict_do_update(index_elements=["space_id", "provider"],
                                                     set_={"enabled": data.enabled}))
    if not data.enabled:
        await session.execute(delete(AssistantLink).where(AssistantLink.space_id == space.id))
    await session.commit()
    return {"enabled": data.enabled}


@router.post("", status_code=201)
async def issue(slug: str, data: LinkIn, response: Response, user: CurrentUser, session: Session):
    space, _ = await membership(session, slug, user)
    await rate(user.id)
    grant = await session.get(IntegrationGrant, (space.id, PROVIDER), with_for_update=True)
    if not grant or not grant.enabled or not data.confirm_read:
        raise HTTPException(403, "Administrator approval and read consent required")
    await check_channel(session, space.id, user.id, data.channel_id)
    key = tokens.new_token(PREFIX)
    expires = datetime.now(UTC) + timedelta(days=30)
    values = {"channel_id": data.channel_id, "token_hash": tokens.hash_token(key),
                  "token_hint": tokens.hint(key), "expires_at": expires, "last_used": None}
    stmt = insert(AssistantLink).values(space_id=space.id, user_id=user.id, **values)
    await session.execute(stmt.on_conflict_do_update(index_elements=["space_id", "user_id"], set_=values))
    await session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"token": key, "expires": expires}


@router.delete("", status_code=204)
async def revoke(slug: str, user: CurrentUser, session: Session):
    space, _ = await membership(session, slug, user)
    await session.execute(delete(AssistantLink).where(AssistantLink.space_id == space.id,
                                                       AssistantLink.user_id == user.id))
    await session.commit()
    return Response(status_code=204)


async def resolve(session, token):
    link = await tokens.find_by_token(session, AssistantLink, token)
    if not link or link.expires_at <= datetime.now(UTC):
        raise HTTPException(401, "Invalid or expired assistant key")
    member = await member_for(session, link.space_id, link.user_id)
    if not member or member.role == MemberRole.guest or not await allowed(session, link.space_id, PROVIDER):
        raise HTTPException(403, "Assistant access disabled")
    channel = await check_channel(session, link.space_id, link.user_id, link.channel_id)
    user = await session.get(User, link.user_id)
    return channel, user, link


async def mark_used(session, link):
    result = await session.execute(update(AssistantLink).where(
        AssistantLink.token_hash == link.token_hash, AssistantLink.expires_at > datetime.now(UTC)
    ).values(last_used=datetime.now(UTC)).execution_options(synchronize_session=False))
    if not result.rowcount:
        raise HTTPException(401, "Assistant link changed")
    await session.commit()
