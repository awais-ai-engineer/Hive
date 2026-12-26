"""Personal OAuth connections within a workspace's admin-approved capabilities.

The state cookie is first-party via the existing auth proxy. A one-time Redis state
binds a consent callback to the originating space and member. All API data is
returned only to that member on explicit request, never auto-posted to a channel.
"""
import base64
import hashlib
import json
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated
from urllib.parse import urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import delete, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.apps import delivery
from app.auth.deps import get_current_user
from app.core.config import settings
from app.db.models import (
    IntegrationConnection,
    IntegrationGrant,
    IntegrationRegistration,
    MemberRole,
    User,
)
from app.db.session import get_session, redis
from app.integrations import providers
from app.spaces.service import load_space, member_for

router = APIRouter(prefix="/spaces/{slug}/integrations", tags=["integrations"])
oauth_router = APIRouter(prefix="/auth/integrations", tags=["integrations"])
Session = Annotated[AsyncSession, Depends(get_session)]
CurrentUser = Annotated[User, Depends(get_current_user)]
STATE_COOKIE = "hive_integration_state"
COOKIE_PATH = "/api/auth/integrations"


def cipher() -> Fernet | None:
    try:
        key = settings.integration_token_key
        if not key or len(key) < 32:
            return None
        # Render can generate a high-entropy secret rather than a preformatted Fernet key.
        material = hashlib.sha256(b"Hive integrations encryption v1:" + key.encode()).digest()
        return Fernet(base64.urlsafe_b64encode(material))
    except (ValueError, TypeError):
        return None


def credentials(provider_id: str) -> tuple[str, str] | None:
    provider = providers.PROVIDERS.get(provider_id)
    if not provider or not cipher() or provider_id not in settings.integration_public_providers:
        return None
    try:
        config = json.loads(settings.integration_oauth_clients)
        # A single Google or Microsoft app registration may be reused with
        # intentionally separate per-service authorization scopes.
        row = config.get(provider_id) or config.get(provider.family)
        client_id, secret = row["client_id"], row["client_secret"]
        if isinstance(client_id, str) and client_id and isinstance(secret, str) and secret:
            return client_id, secret
    except (ValueError, TypeError, AttributeError, KeyError):
        pass
    return None


def registered_credentials(registration, provider_id: str) -> tuple[str, str] | None:
    if registration:
        encryptor = cipher()
        if not encryptor:
            return None
        try:
            val = json.loads(encryptor.decrypt(registration.credentials_ciphertext.encode()))
            return val["client_id"], val["client_secret"]
        except (InvalidToken, ValueError, TypeError, KeyError):
            return None
    return credentials(provider_id)


async def resolve_credentials(session, space_id: str, provider_id: str) -> tuple[str, str] | None:
    return registered_credentials(await session.get(IntegrationRegistration, (space_id, provider_id)), provider_id)


class RegistrationIn(BaseModel):
    client_id: str = Field(min_length=1, max_length=1024)
    client_secret: SecretStr = Field(min_length=1, max_length=4096)


@router.put("/{provider_id}/registration")
async def save_registration(slug: str, provider_id: str, data: RegistrationIn, session: Session, user: CurrentUser):
    if provider_for(provider_id).mode != "oauth":
        raise HTTPException(422, "This provider uses an API key")
    space, member = await membership(session, slug, user)
    if member.role not in {MemberRole.owner, MemberRole.admin}:
        raise HTTPException(403, "Only workspace admins can configure providers")
    if not settings.integration_workspace_registrations_enabled:
        raise HTTPException(403, "HIVE manages public OAuth setup; workspace registration is disabled")
    if not data.client_id.strip() or not data.client_secret.get_secret_value().strip():
        raise HTTPException(422,"Client ID and secret are required")
    await rate(user.id)
    encryptor = cipher()
    if not encryptor:
        raise HTTPException(503, "Server integration encryption is not configured")
    await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"),{"key":f"integration:{space.id}:{provider_id}"})
    if await session.scalar(select(IntegrationConnection.provider).where(
        IntegrationConnection.space_id == space.id, IntegrationConnection.provider == provider_id).limit(1)):
        raise HTTPException(409, "Disconnect existing accounts before changing the OAuth registration")
    # Reject changing credentials while a consent flow is pending by binding its registration digest.
    value = encryptor.encrypt(json.dumps({"client_id":data.client_id.strip(),"client_secret":data.client_secret.get_secret_value().strip()}).encode()).decode()
    stmt = insert(IntegrationRegistration).values(space_id=space.id, provider=provider_id, credentials_ciphertext=value)
    await session.execute(stmt.on_conflict_do_update(index_elements=["space_id","provider"],
                                                       set_={"credentials_ciphertext": value}))
    await session.commit()
    return {"configured": True}


def registration_digest(pair:tuple[str,str]) -> str:
    # Used only in server-side temporary state to detect registration changes.
    return hashlib.sha256(json.dumps(pair).encode()).hexdigest()

def callback_uri() -> str:
    return settings.web_origin.rstrip("/") + COOKIE_PATH + "/callback"


def state_key(state: str) -> str:
    return "hive:integration:state:" + hashlib.sha256(state.encode()).hexdigest()


def state_redirect(slug: str | None, result: str) -> RedirectResponse:
    params = {"view": "tools", "integrationResult": result}
    if slug:
        params["s"] = slug
    response = RedirectResponse(f"{settings.web_origin.rstrip('/')}/home?{urlencode(params)}", status_code=303)
    response.delete_cookie(STATE_COOKIE, path=COOKIE_PATH, secure=settings.cookie_secure, samesite="lax")
    response.headers["Cache-Control"] = "no-store"
    return response


async def membership(session: AsyncSession, slug: str, user: User):
    space, member = await load_space(session, slug, user)
    if member is None or member.role == MemberRole.guest:
        raise HTTPException(403, "Workspace membership required")
    return space, member


async def allowed(session: AsyncSession, space_id: str, provider: str) -> bool:
    grant = await session.get(IntegrationGrant, (space_id, provider))
    return bool(grant and grant.enabled)


async def rate(user_id: str) -> None:
    key = f"rl:integration:{user_id}"
    count = await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",
        1, key)
    if count > 20:
        raise HTTPException(429, "Too many integration requests. Try again shortly.")


def provider_for(key: str) -> providers.Provider:
    provider = providers.PROVIDERS.get(key)
    if not provider:
        raise HTTPException(404, "Unknown integration")
    return provider


def pack_tokens(provider_id: str, value: dict, previous_refresh: str | None = None,
                previous_scopes: list[str] | None = None) -> tuple[str, datetime | None, list[str]]:
    provider = provider_for(provider_id)
    access = value.get("access_token")
    if not isinstance(access, str) or not access or len(access) > 32000:
        raise ValueError("Invalid token response")
    refresh = value.get("refresh_token") or previous_refresh
    if refresh is not None and (not isinstance(refresh, str) or len(refresh) > 32000):
        raise ValueError("Invalid refresh token")
    raw_scope = value.get("scope")
    if raw_scope is None and isinstance(value.get("scopes"),list):
        raw_scope=" ".join(s for s in value["scopes"] if isinstance(s,str))
    if raw_scope is not None and not isinstance(raw_scope, str):
        raise ValueError("Invalid granted scope")
    # Some providers omit scope when the full requested set was granted.
    scopes = raw_scope.replace(",", " ").split() if raw_scope is not None else previous_scopes or list(provider.scopes)
    required = set(provider.scopes) - {"offline_access"}
    normalized = {s.removeprefix("https://graph.microsoft.com/") for s in scopes}
    if not required.issubset(normalized) or (provider_id == "github" and normalized):
        raise ValueError("Required provider permissions were not granted")
    expiry_value = value.get("expires_in")
    expiry = datetime.now(UTC) + timedelta(seconds=max(1, min(int(expiry_value), 365 * 86400))) if expiry_value is not None else None
    encryptor = cipher()
    if not encryptor:
        raise ValueError("Connector storage disabled")
    token_ciphertext = encryptor.encrypt(json.dumps({"access": access, "refresh": refresh}).encode()).decode()
    return token_ciphertext, expiry, scopes


def unpack_tokens(row: IntegrationConnection):
    encryptor = cipher()
    if not encryptor:
        raise HTTPException(503, "Integration storage is not configured")
    try:
        return json.loads(encryptor.decrypt(row.token_ciphertext.encode()))
    except (InvalidToken, ValueError, TypeError):
        raise HTTPException(409, "Reconnect this integration") from None


async def token_request(provider_id: str, data: dict, client: tuple[str,str]) -> dict:
    provider = provider_for(provider_id)
    cid, secret = client
    body = dict(data)
    auth = (cid, secret) if provider.basic else None
    if not provider.basic:
        body.update(client_id=cid, client_secret=secret)
    async with httpx.AsyncClient(timeout=12, follow_redirects=False) as http:
        endpoint=provider.refresh_endpoint if body.get("grant_type")=="refresh_token" and provider.refresh_endpoint else provider.token
        r = await http.post(endpoint, data=body, auth=auth, headers={"Accept": "application/json"})
        r.raise_for_status()
        value = r.json()
    if not isinstance(value, dict) or value.get("error"):
        raise ValueError("Provider denied token")
    return value


class ApprovalIn(BaseModel):
    enabled: bool


@router.get("")
async def list_integrations(slug: str, session: Session, user: CurrentUser):
    space, member = await membership(session, slug, user)
    grants = dict((await session.execute(select(IntegrationGrant.provider, IntegrationGrant.enabled)
                                       .where(IntegrationGrant.space_id == space.id))).all())
    rows = (await session.scalars(select(IntegrationConnection).where(
        IntegrationConnection.space_id == space.id, IntegrationConnection.user_id == user.id))).all()
    connections = {row.provider: row for row in rows}
    registrations = {row.provider: row for row in (await session.scalars(
        select(IntegrationRegistration).where(IntegrationRegistration.space_id == space.id))).all()}
    result = []
    for key, provider in providers.PROVIDERS.items():
        row = connections.get(key)
        configured = bool(cipher()) if provider.mode!="oauth" else bool(cipher() and registered_credentials(registrations.get(key), key))
        # A pilot registration is not evidence of a platform-wide provider launch.
        legacy = provider.mode == "oauth" and key in registrations
        distribution = ("personal_key" if provider.mode == "api_key" else
                        "personal_webhook" if provider.mode == "webhook" else
                        "workspace_legacy" if legacy and configured else
                        "public" if configured else "pending")
        approved = bool(grants.get(key))
        expired_without_refresh = bool(row and row.expires_at and row.expires_at <= datetime.now(UTC))
        status = ("setup_required" if not configured else "approval_required" if not approved else
                  "reconnect" if row and row.needs_reconnect else
                  "saved" if row and provider.mode == "webhook" and not row.last_checked_at else
                  "delivered" if row and provider.mode == "webhook" else
                  "refresh_on_use" if expired_without_refresh else "connected" if row else "ready")
        result.append({"id": key, "name": provider.name, "configured": configured, "approved": approved,
                       "status": status, "distribution": distribution, "has_connection": bool(row), "action": provider.action,
                       "last_checked_at": row.last_checked_at if row else None, "scopes": list(provider.scopes), "mode":provider.mode, "resource_label":provider.resource_label})
    return {"can_manage": member.role in {MemberRole.owner, MemberRole.admin}, "storage_configured": bool(cipher()), "callback_url": callback_uri(), "items": result}


@router.put("/{provider_id}/approval")
async def set_approval(slug: str, provider_id: str, data: ApprovalIn, session: Session, user: CurrentUser):
    provider_for(provider_id)
    space, member = await membership(session, slug, user)
    if member.role not in {MemberRole.owner, MemberRole.admin}:
        raise HTTPException(403, "Only workspace admins can approve integrations")
    stmt = insert(IntegrationGrant).values(space_id=space.id, provider=provider_id, enabled=data.enabled)
    await session.execute(stmt.on_conflict_do_update(index_elements=["space_id", "provider"],
                                                       set_={"enabled": data.enabled}))
    await session.commit()
    return {"approved": data.enabled}


@oauth_router.post("/{slug}/{provider_id}/start")
async def start(slug: str, provider_id: str, response: Response, session: Session, user: CurrentUser):
    provider = provider_for(provider_id)
    space, member = await membership(session, slug, user)
    if provider.mode!="oauth":raise HTTPException(422,"Use API key connection")
    if provider_id=="hubspot" and member.role not in {MemberRole.owner,MemberRole.admin}:raise HTTPException(403,"HubSpot account-wide access requires an admin")
    await rate(user.id)
    if not await allowed(session, space.id, provider_id):
        raise HTTPException(403, "Workspace admin approval required")
    client = await resolve_credentials(session, space.id, provider_id)
    if not client:
        raise HTTPException(503, "Provider setup required")
    state = secrets.token_urlsafe(32)
    cookie = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    await redis.set(state_key(state), json.dumps({"user": user.id, "space": space.id, "slug": slug,
        "provider": provider_id, "cookie": hashlib.sha256(cookie.encode()).hexdigest(), "verifier": verifier, "registration":registration_digest(client)}), ex=600)
    params = {"response_type": "code", "client_id": client[0], "redirect_uri": callback_uri(),
              "state": state, **provider.extras}
    if provider.scopes or provider_id == "github":
        params["scope"] = " ".join(provider.scopes)
    if provider.pkce:
        params.update(code_challenge=challenge, code_challenge_method="S256")
    response.set_cookie(STATE_COOKIE, cookie, path=COOKIE_PATH, httponly=True,
                        secure=settings.cookie_secure, samesite="lax", max_age=600)
    return {"authorization_url": provider.authorize + "?" + urlencode(params)}


@oauth_router.get("/callback", include_in_schema=False)
async def callback(session: Session, state: Annotated[str | None, Query(max_length=128)] = None,
                   code: Annotated[str | None, Query(max_length=32000)] = None,
                   error: Annotated[str | None, Query(max_length=400)] = None,
                   cookie: Annotated[str | None, Cookie(alias=STATE_COOKIE)] = None):
    if not state or not cookie:
        return state_redirect(None, "invalid")
    key = state_key(state)
    raw = await redis.get(key)
    if not raw:
        return state_redirect(None, "expired")
    try:
        pending = json.loads(raw)
        if not secrets.compare_digest(pending["cookie"], hashlib.sha256(cookie.encode()).hexdigest()):
            return state_redirect(None, "invalid")
        # Consume the one-time state atomically only after browser binding passes.
        if not await redis.getdel(key):
            return state_redirect(None, "expired")
        slug, provider_id, uid, sid = pending["slug"], pending["provider"], pending["user"], pending["space"]
    except (TypeError, ValueError, KeyError):
        return state_redirect(None, "invalid")
    if error or not code:
        return state_redirect(slug, "cancelled")
    provider = provider_for(provider_id)
    member = await member_for(session, sid, uid)
    if not member or member.role == MemberRole.guest or (provider_id=="hubspot" and member.role not in {MemberRole.owner,MemberRole.admin}) or not await allowed(session, sid, provider_id):
        return state_redirect(slug, "not_approved")
    pair = await resolve_credentials(session, sid, provider_id)
    if not pair or not secrets.compare_digest(pending.get("registration",""),registration_digest(pair)):
        return state_redirect(slug,"provider_failed")
    # Don't hold a database transaction during provider network I/O.
    await session.rollback()
    try:
        body = {"grant_type": "authorization_code", "code": code, "redirect_uri": callback_uri()}
        if provider.pkce:
            body["code_verifier"] = pending["verifier"]
        value = await token_request(provider_id, body, pair)
        encrypted, expires, scopes = pack_tokens(provider_id, value)
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"),{"key":f"integration:{sid}:{provider_id}"})
        member = await member_for(session, sid, uid)
        current_pair = await resolve_credentials(session,sid,provider_id)
        if not member or member.role == MemberRole.guest or (provider_id=="hubspot" and member.role not in {MemberRole.owner,MemberRole.admin}) or not await allowed(session, sid, provider_id):
            return state_redirect(slug, "not_approved")
        if not current_pair or not secrets.compare_digest(registration_digest(pair),registration_digest(current_pair)):
            return state_redirect(slug,"provider_failed")
        stmt = insert(IntegrationConnection).values(space_id=sid, user_id=uid, provider=provider_id,
            token_ciphertext=encrypted, expires_at=expires, granted_scopes=scopes, needs_reconnect=False)
        await session.execute(stmt.on_conflict_do_update(
            index_elements=["space_id", "user_id", "provider"],
            set_={"token_ciphertext": encrypted, "expires_at": expires, "granted_scopes": scopes,
                  "needs_reconnect": False, "last_checked_at": None, "connected_at": datetime.now(UTC)}))
        await session.commit()
    except (ValueError, TypeError, httpx.HTTPError):
        await session.rollback()
        return state_redirect(slug, "provider_failed")
    return state_redirect(slug, "connected")


class KeyIn(BaseModel):
    api_key: SecretStr = Field(min_length=8,max_length=4096)


@router.put("/{provider_id}/key")
async def connect_key(slug: str, provider_id: str, data: KeyIn, session: Session, user: CurrentUser):
    provider=provider_for(provider_id)
    if provider.mode not in {"api_key", "webhook"}:raise HTTPException(422,"Use provider authorization")
    space, _=await membership(session,slug,user)
    uid,sid=user.id,space.id
    await rate(uid)
    if not await allowed(session,sid,provider_id):raise HTTPException(403,"Workspace approval required")
    encryptor=cipher()
    if not encryptor:raise HTTPException(503,"Integration encryption is not configured")
    key=data.api_key.get_secret_value().strip()
    await session.rollback()
    try:
        if provider.mode == "webhook":
            validate_hook(provider_id, key)
        else:
            await providers.fetch_items(provider_id,key)
    except (httpx.HTTPError,ValueError,TypeError):
        raise HTTPException(422,"Provider did not accept the key or is temporarily unavailable") from None
    member=await member_for(session,sid,uid)
    if not member or member.role==MemberRole.guest or not await allowed(session,sid,provider_id):
        raise HTTPException(403,"Workspace access changed")
    checked = None if provider.mode == "webhook" else datetime.now(UTC)
    encrypted=encryptor.encrypt(json.dumps({"access":key,"refresh":None}).encode()).decode()
    stmt=insert(IntegrationConnection).values(space_id=sid,user_id=uid,provider=provider_id,
        token_ciphertext=encrypted,expires_at=None,granted_scopes=list(provider.scopes),
        needs_reconnect=False,last_checked_at=checked)
    await session.execute(stmt.on_conflict_do_update(index_elements=["space_id","user_id","provider"],
        set_={"token_ciphertext":encrypted,"expires_at":None,"granted_scopes":list(provider.scopes),
              "needs_reconnect":False,"last_checked_at":checked,"connected_at":datetime.now(UTC)}))
    await session.commit()
    return {"connected":checked is not None}


@router.delete("/{provider_id}/connection", status_code=204)
async def disconnect(slug: str, provider_id: str, session: Session, user: CurrentUser):
    provider_for(provider_id)
    space, _ = await membership(session, slug, user)
    # Only this user's local grant/token is removed. Provider-side app access can
    # separately be revoked in their provider account; no third party mutation.
    await session.execute(delete(IntegrationConnection).where(IntegrationConnection.space_id == space.id,
        IntegrationConnection.user_id == user.id, IntegrationConnection.provider == provider_id))
    await session.commit()
    return Response(status_code=204)


async def refresh_token(session: AsyncSession, sid: str, uid: str, provider_id: str) -> str:
    row = await session.get(IntegrationConnection, (sid, uid, provider_id), populate_existing=True)
    if not row or row.needs_reconnect:
        raise HTTPException(409, "Connect this provider first")
    provider=provider_for(provider_id)
    pair = await resolve_credentials(session,sid,provider_id) if provider.mode=="oauth" else None
    if provider.mode=="oauth" and not pair:
        raise HTTPException(503, "Provider setup required")
    tokens = unpack_tokens(row)
    if provider.mode=="api_key":return tokens["access"]
    if not row.expires_at or row.expires_at > datetime.now(UTC)+timedelta(seconds=60):
        return tokens["access"]
    # Serialize refresh across workers; rotating refresh tokens must not be used twice.
    lock_key = f"hive:integration:refresh:{sid}:{uid}:{provider_id}"
    lock = secrets.token_urlsafe(18)
    if not await redis.set(lock_key, lock, ex=30, nx=True):
        raise HTTPException(409, "Refreshing connection. Retry shortly.")
    try:
        await session.rollback()
        row = await session.get(IntegrationConnection, (sid, uid, provider_id), populate_existing=True)
        if not row or row.needs_reconnect:
            raise HTTPException(409, "Reconnect this provider")
        tokens = unpack_tokens(row)
        if not row.expires_at or row.expires_at > datetime.now(UTC)+timedelta(seconds=60):
            return tokens["access"]
        prior, scopes = row.token_ciphertext, list(row.granted_scopes)
        await session.rollback()
        if not tokens.get("refresh"):
            raise ValueError("No refresh token")
        value = await token_request(provider_id, {"grant_type": "refresh_token", "refresh_token": tokens["refresh"]}, pair)
        encrypted, expires, granted = pack_tokens(provider_id, value, tokens["refresh"], scopes)
        updated = await session.execute(update(IntegrationConnection).where(
            IntegrationConnection.space_id == sid, IntegrationConnection.user_id == uid,
            IntegrationConnection.provider == provider_id, IntegrationConnection.token_ciphertext == prior)
            .values(token_ciphertext=encrypted, expires_at=expires, granted_scopes=granted))
        if updated.rowcount != 1:
            raise HTTPException(409, "Connection changed. Retry.")
        await session.commit()
        return value["access_token"]
    except (ValueError, TypeError, httpx.HTTPStatusError) as exc:
        # Never expose provider errors or tokens. Temporary provider errors are retryable.
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in (400, 401, 403):
            raise HTTPException(502, "Provider temporarily unavailable") from None
        await session.rollback()
        if "prior" in locals():
            await session.execute(update(IntegrationConnection).where(
                IntegrationConnection.space_id == sid, IntegrationConnection.user_id == uid,
                IntegrationConnection.provider == provider_id, IntegrationConnection.token_ciphertext == prior)
                .values(needs_reconnect=True))
            await session.commit()
        raise HTTPException(409, "Reconnect this provider") from None
    except httpx.HTTPError:
        raise HTTPException(502, "Provider temporarily unavailable") from None
    finally:
        await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end", 1, lock_key, lock)


@router.get("/{provider_id}/items")
async def items(slug: str, provider_id: str, session: Session, user: CurrentUser, resource: Annotated[str|None,Query(max_length=80)]=None):
    provider=provider_for(provider_id)
    space, member = await membership(session, slug, user)
    if provider_id=="hubspot" and member.role not in {MemberRole.owner,MemberRole.admin}:raise HTTPException(403,"HubSpot account-wide access requires an admin")
    if provider.mode == "webhook":raise HTTPException(405,"Use the confirmed delivery action")
    if provider.resource_label and not resource:raise HTTPException(422,"Provide the required resource ID")
    uid, sid = user.id, space.id
    await rate(uid)
    if not await allowed(session, sid, provider_id):
        raise HTTPException(403, "Workspace admin approval required")
    token = await refresh_token(session, sid, uid, provider_id)
    # Recheck authorization before and after the provider fetch.
    member = await member_for(session, sid, uid)
    if not member or member.role == MemberRole.guest or not await allowed(session, sid, provider_id) or (provider_id == "hubspot" and member.role not in {MemberRole.owner, MemberRole.admin}):
        raise HTTPException(403, "Workspace access changed")
    await session.rollback()
    try:
        records = await providers.fetch_items(provider_id, token, resource) if resource else await providers.fetch_items(provider_id, token)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 401:
            current = await session.get(IntegrationConnection, (sid, uid, provider_id), populate_existing=True)
            if current and unpack_tokens(current)["access"] == token:
                current.needs_reconnect = True
                await session.commit()
            raise HTTPException(409, "Provider authorization expired. Reconnect the app.") from None
        raise HTTPException(502, "Provider rejected this request. Check access permissions.") from None
    except (httpx.HTTPError, ValueError, TypeError):
        raise HTTPException(502, "Provider unavailable") from None
    member = await member_for(session, sid, uid)
    if not member or member.role == MemberRole.guest or not await allowed(session, sid, provider_id) or (provider_id == "hubspot" and member.role not in {MemberRole.owner, MemberRole.admin}):
        raise HTTPException(403, "Workspace access changed")
    row = await session.get(IntegrationConnection, (sid, uid, provider_id), populate_existing=True)
    if not row or row.needs_reconnect or unpack_tokens(row)["access"] != token:
        raise HTTPException(409, "Connection changed. Retry.")
    row.last_checked_at = datetime.now(UTC)
    await session.commit()
    return {"items": records, "checked_at": row.last_checked_at}


@router.get("/github/public-runs")
async def github_public_runs(slug: str, session: Session, user: CurrentUser,
                             repository: Annotated[str,Query(min_length=3,max_length=201)]):
    space, _=await membership(session,slug,user)
    uid=user.id
    await rate(uid)
    # Public read does not need a provider registration or create an OAuth connection.
    sid=space.id
    await session.rollback()
    try:
        records=await providers.public_github_runs(repository)
    except ValueError:
        raise HTTPException(422,"Enter a public repository as owner/name") from None
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status == 404:
            raise HTTPException(404, "Public repository or workflow runs unavailable") from None
        if status in (403, 429):
            raise HTTPException(429, "GitHub denied public access or reached its rate limit. Try later.") from None
        raise HTTPException(502, "GitHub could not return workflow runs") from None
    except httpx.HTTPError:
        raise HTTPException(502,"Public GitHub runs could not be fetched. Check repo visibility or try later.") from None
    if not await member_for(session,sid,uid):
        raise HTTPException(403,"Workspace access changed")
    return {"items":records,"checked_at":datetime.now(UTC),"connection":"public_no_account"}


class AgentPromptIn(BaseModel):
    model: str = Field(min_length=1, max_length=127)
    prompt: str = Field(min_length=1, max_length=4000)
    accept_cost: bool = False


@router.post("/{provider_id}/prompt")
async def prompt_agent(slug: str, provider_id: str, data: AgentPromptIn, session: Session, user: CurrentUser):
    if provider_id not in {"openai", "claude", "gemini"}:
        raise HTTPException(404, "AI agent not supported")
    if not data.accept_cost:
        raise HTTPException(422, "Confirm that provider API usage may incur charges")
    if not data.prompt.strip():
        raise HTTPException(422, "Enter a prompt")
    space, _ = await membership(session, slug, user)
    uid, sid = user.id, space.id
    await rate(uid)
    if not await allowed(session, sid, provider_id):
        raise HTTPException(403, "Workspace approval required")
    token = await refresh_token(session, sid, uid, provider_id)
    member = await member_for(session, sid, uid)
    if not member or member.role == MemberRole.guest or not await allowed(session, sid, provider_id):
        raise HTTPException(403, "Workspace access changed")
    await session.rollback()
    try:
        answer = await providers.agent_prompt(provider_id, token, data.model, data.prompt.strip())
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
        raise HTTPException(502, "Agent request failed. Check the model and provider quota before retrying.") from None
    member = await member_for(session, sid, uid)
    if not member or member.role == MemberRole.guest or not await allowed(session, sid, provider_id):
        raise HTTPException(403, "Workspace access changed")
    row = await session.get(IntegrationConnection, (sid, uid, provider_id), populate_existing=True)
    if not row or row.needs_reconnect or unpack_tokens(row)["access"] != token:
        raise HTTPException(409, "Connection changed")
    return {"answer": answer}


def validate_hook(provider_id: str, value: str):
    patterns = {
        "zapier": r"https://hooks\.zapier\.com/hooks/catch/[0-9]+/[a-zA-Z0-9_-]+/?",
        "n8n": r"https://[a-zA-Z0-9-]+\.app\.n8n\.cloud/webhook/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*/?",
    }
    if not re.fullmatch(patterns[provider_id], value):
        raise HTTPException(422, "Use a production Zapier Catch Hook or n8n Cloud webhook URL without query parameters")


class DeliveryIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    request_id: str = Field(pattern=r"^[a-f0-9-]{36}$")
    confirmed: bool = False


@router.post("/{provider_id}/deliver")
async def deliver(slug: str, provider_id: str, data: DeliveryIn, session: Session, user: CurrentUser):
    if provider_for(provider_id).mode != "webhook" or not data.confirmed or not data.text.strip():
        raise HTTPException(422, "Confirm a nonempty workflow payload")
    space, _ = await membership(session, slug, user)
    sid, uid = space.id, user.id
    await rate(uid)
    if not await allowed(session, sid, provider_id):
        raise HTTPException(403, "Workspace approval required")
    row = await session.get(IntegrationConnection, (sid, uid, provider_id))
    if not row or row.needs_reconnect:
        raise HTTPException(409, "Configure your workflow endpoint first")
    url = unpack_tokens(row)["access"]
    validate_hook(provider_id, url)
    prior = row.token_ciphertext
    await session.rollback()
    key = f"hive:workflow:{sid}:{uid}:{provider_id}:{data.request_id}"
    if not await redis.set(key, "submitted", nx=True, ex=86400):
        raise HTTPException(409, "Already submitted. Check your workflow history before sending again.")
    payload = {"event": "hive.manual", "id": data.request_id, "text": data.text}
    try:
        code, _ = await delivery.post_signed(url, url, "hive.manual", payload)
    except delivery.DeliveryError:
        raise HTTPException(502, "Delivery unconfirmed. Check workflow history before retrying.") from None
    if not 200 <= code < 300:
        raise HTTPException(502, f"Workflow endpoint returned HTTP {code}. Check workflow history.")
    checked = datetime.now(UTC)
    await session.execute(update(IntegrationConnection).where(
        IntegrationConnection.space_id == sid, IntegrationConnection.user_id == uid,
        IntegrationConnection.provider == provider_id, IntegrationConnection.token_ciphertext == prior
    ).values(last_checked_at=checked))
    await session.commit()
    return {"accepted": True, "checked_at": checked, "id": data.request_id}
