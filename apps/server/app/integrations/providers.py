"""Allowlisted OAuth providers and narrowly-scoped, explicit read actions.

No caller-provided URLs, credentials in query strings, or automatic synchronization.
Provider registrations must match the declared scopes and callbacks.
"""
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx


@dataclass(frozen=True)
class Provider:
    name: str
    family: str
    authorize: str
    token: str
    scopes: tuple[str, ...]
    action: str
    endpoint: str
    collection: str
    title: str
    detail: str = ""
    params: dict[str, str] = field(default_factory=dict)
    pkce: bool = True
    basic: bool = False
    extras: dict[str, str] = field(default_factory=dict)
    method: str = "GET"
    body: dict[str, Any] | None = None
    mode: str = "oauth"
    auth_header: str = "Authorization"
    refresh_endpoint: str | None = None
    resource_label: str | None = None


GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
MS_AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
MS_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token"
GOOGLE_EXTRA = {"access_type": "offline", "prompt": "consent"}
MS_EXTRA = {"prompt": "select_account"}


def google(name, scope, action, endpoint, collection, title, detail="", params=None):
    return Provider(name, "google", GOOGLE_AUTH, GOOGLE_TOKEN, (scope,), action, endpoint,
                    collection, title, detail, params or {}, extras=GOOGLE_EXTRA)


def microsoft(name, scope, action, endpoint, title, detail="", params=None):
    return Provider(name, "microsoft", MS_AUTH, MS_TOKEN, (scope, "offline_access"), action,
                    endpoint, "value", title, detail, params or {}, extras=MS_EXTRA)


PROVIDERS: dict[str, Provider] = {
    "calendar": google("Google Calendar", "https://www.googleapis.com/auth/calendar.events.readonly",
                       "View upcoming events", "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                       "items", "summary", "start", {"maxResults": "15", "singleEvents": "true", "orderBy": "startTime"}),
    "drive": google("Google Drive", "https://www.googleapis.com/auth/drive.metadata.readonly",
                    "View file names", "https://www.googleapis.com/drive/v3/files", "files", "name", "mimeType",
                    {"pageSize": "15", "fields": "files(id,name,mimeType,webViewLink)", "q": "trashed = false"}),
    "sheets": Provider("Google Sheets","google",GOOGLE_AUTH,GOOGLE_TOKEN,
                       ("https://www.googleapis.com/auth/spreadsheets.readonly",),"List spreadsheet sheets",
                       "https://sheets.googleapis.com/v4/spreadsheets","","title","sheetId",
                       {"fields":"sheets(properties(title,sheetId))"},extras=GOOGLE_EXTRA,resource_label="Spreadsheet ID"),
    "gmail": google("Gmail", "https://www.googleapis.com/auth/gmail.labels",
                    "View mailbox labels", "https://gmail.googleapis.com/gmail/v1/users/me/labels",
                    "labels", "name", "type"),
    "onedrive": microsoft("OneDrive", "Files.Read", "View root files",
                           "https://graph.microsoft.com/v1.0/me/drive/root/children", "name", "size",
                           {"$top": "15", "$select": "id,name,size,webUrl"}),
    "outlook": microsoft("Outlook", "Mail.ReadBasic", "View recent email subjects",
                          "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages", "subject",
                          "receivedDateTime", {"$top": "15", "$select": "id,subject,receivedDateTime,webLink"}),
    "sharepoint": microsoft("SharePoint", "Sites.Read.All", "View accessible sites",
                             "https://graph.microsoft.com/v1.0/sites", "displayName", "name",
                             {"search": "*", "$top": "15", "$select": "id,displayName,name,webUrl"}),
    "zoom": Provider("Zoom", "zoom", "https://zoom.us/oauth/authorize", "https://zoom.us/oauth/token",
                     ("meeting:read:list_meetings",), "View upcoming meetings",
                     "https://api.zoom.us/v2/users/me/meetings", "meetings", "topic", "start_time",
                     {"type": "upcoming", "page_size": "15"}, pkce=False, basic=True),
    "asana": Provider("Asana", "asana", "https://app.asana.com/-/oauth_authorize",
                      "https://app.asana.com/-/oauth_token", ("workspaces:read",), "View Asana workspaces",
                      "https://app.asana.com/api/1.0/workspaces", "data", "name", "", {"limit": "15"},
                      pkce=True),
    "dropbox": Provider("Dropbox", "dropbox", "https://www.dropbox.com/oauth2/authorize",
                        "https://api.dropboxapi.com/oauth2/token", ("files.metadata.read",), "View root files",
                        "https://api.dropboxapi.com/2/files/list_folder", "entries", "name", ".tag",
                        extras={"token_access_type": "offline"}, method="POST",
                        body={"path": "", "limit": 15, "recursive": False}),
    "webex": Provider("Webex", "webex", "https://webexapis.com/v1/authorize",
                      "https://webexapis.com/v1/access_token", ("spark:rooms_read",), "View Webex spaces",
                      "https://webexapis.com/v1/rooms", "items", "title", "lastActivity",
                      {"max": "15"}, pkce=False),
    "box": Provider("Box", "box", "https://account.box.com/api/oauth2/authorize", "https://api.box.com/oauth2/token",
                    ("root_readonly",), "View root files", "https://api.box.com/2.0/folders/0/items",
                    "entries", "name", "type", {"limit": "15", "fields": "id,name,type"}, pkce=False),
    "linear": Provider("Linear", "linear", "https://linear.app/oauth/authorize", "https://api.linear.app/oauth/token",
                       ("read",), "View recent issues", "https://api.linear.app/graphql", "", "title", "identifier",
                       method="POST", body={"query": "{ issues(first: 15) { nodes { id title identifier } } }"}),
    "figma": Provider("Figma", "figma", "https://www.figma.com/oauth", "https://api.figma.com/v1/oauth/token",
                      ("file_metadata:read",), "Read file metadata", "https://api.figma.com/v1/files", "", "name",
                      "last_touched_at", pkce=False,basic=True,refresh_endpoint="https://api.figma.com/v1/oauth/refresh",
                      resource_label="Figma file key"),
    "hubspot": Provider("HubSpot", "hubspot", "https://app.hubspot.com/oauth/authorize",
                        "https://api.hubspot.com/oauth/v3/token", ("crm.objects.deals.read",),
                        "View deal names (account-wide permission)", "https://api.hubapi.com/crm/v3/objects/deals",
                        "results","dealname","dealstage",{"limit":"15","properties":"dealname,dealstage"},pkce=False),
    "sentry": Provider("Sentry", "sentry", "", "", ("org:read",), "View Sentry organizations",
                        "https://sentry.io/api/0/organizations/", "", "name", "slug", {"per_page":"15"},mode="api_key"),
    "openai": Provider("OpenAI", "openai", "", "", (), "List API models", "https://api.openai.com/v1/models",
                        "data","id","owned_by",mode="api_key"),
    "claude": Provider("Claude", "claude", "", "", (), "List API models", "https://api.anthropic.com/v1/models",
                        "data","display_name","id",{"limit":"15"},mode="api_key",auth_header="x-api-key"),
    "gemini": Provider("Gemini", "gemini", "", "", (), "List API models",
                        "https://generativelanguage.googleapis.com/v1beta/models","models","displayName","name",
                        {"pageSize":"15"},mode="api_key",auth_header="x-goog-api-key"),
    "zapier": Provider("Zapier", "zapier", "", "", (), "Send to Zap", "", "", "", mode="webhook"),
    "n8n": Provider("n8n", "n8n", "", "", (), "Run workflow", "", "", "", mode="webhook"),
    "github": Provider("GitHub", "github", "https://github.com/login/oauth/authorize",
                       "https://github.com/login/oauth/access_token", (), "View public repositories",
                       "https://api.github.com/user/repos", "", "full_name", "updated_at",
                       {"visibility": "public", "per_page": "15", "sort": "updated"}, pkce=True),
}


def fields(data, provider: Provider) -> list[dict[str, str]]:
    if provider.collection and not isinstance(data, dict):
        raise ValueError("Unexpected provider response")
    records = data.get(provider.collection) if provider.collection else data
    if not isinstance(records, list):
        raise TypeError("Missing result list")
    result = []
    for row in records[:15]:
        if not isinstance(row, dict):
            raise TypeError("Invalid provider record")
        if provider.family=="hubspot":
            row=row.get("properties",{})
            if not isinstance(row,dict):
                continue
        title = row.get(provider.title)
        detail = row.get(provider.detail, "") if provider.detail else ""
        if isinstance(detail, dict):
            detail = detail.get("dateTime") or detail.get("date") or ""
        if not isinstance(title, str):
            title = "(Untitled)"
        result.append({"title": title[:250], "detail": str(detail or "")[:250]})
    return result


async def fetch_items(provider_id: str, token: str, resource: str | None = None) -> list[dict[str, str]]:
    provider = PROVIDERS[provider_id]
    params = dict(provider.params)
    if provider_id == "calendar":
        params["timeMin"] = datetime.now(UTC).isoformat()
    endpoint = provider.endpoint
    if provider.resource_label:
        if not resource or not re.fullmatch(r"[A-Za-z0-9_-]{5,80}",resource):
            raise ValueError("Invalid resource identifier")
        endpoint += f"/{resource}/meta" if provider_id=="figma" else f"/{resource}"
    headers = {provider.auth_header: f"Bearer {token}" if provider.auth_header=="Authorization" else token,
               "Accept":"application/json"}
    if provider_id=="claude":headers["anthropic-version"]="2023-06-01"
    async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
        response = await client.request(
            provider.method, endpoint, params=params,
            headers=headers,
            json=provider.body if provider.method == "POST" else None,
        )
        response.raise_for_status()
        data=response.json()
        if provider_id in {"linear", "figma", "sheets"} and not isinstance(data, dict):
            raise ValueError("Invalid provider response")
        if provider_id=="linear":
            if data.get("errors"):raise ValueError("Linear query failed")
            try:
                data = data["data"]["issues"]["nodes"]
            except (KeyError, TypeError):
                raise ValueError("Missing issues") from None
        if provider_id=="figma":
            if not isinstance(data.get("file"),dict):
                raise ValueError("Missing file")
            data=[data["file"]]
        if provider_id=="sheets":
            if not isinstance(data.get("sheets"),list):
                raise ValueError("Missing sheets")
            data=[r.get("properties",{}) for r in data["sheets"] if isinstance(r,dict)]
        return fields(data, provider)


async def public_github_runs(repository: str) -> list[dict[str,str]]:
    """Explicit on-demand public CI read, no external account token."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}/[A-Za-z0-9_.-]{1,100}",repository) or any(
        part in {".",".."} for part in repository.split("/")
    ):
        raise ValueError("Invalid repository")
    async with httpx.AsyncClient(timeout=10,follow_redirects=False) as client:
        response=await client.get(f"https://api.github.com/repos/{repository}/actions/runs",
                                  params={"per_page":"10"},
                                  headers={"Accept":"application/vnd.github+json","User-Agent":"Hive-Integration"})
        response.raise_for_status()
        runs=response.json().get("workflow_runs",[])
    return [{"title":str(r.get("name","Workflow"))[:120],
             "detail":f'{r.get("head_branch","")} Â· {str(r.get("head_sha",""))[:7]} Â· {r.get("conclusion") or r.get("status","unknown")} Â· {r.get("updated_at","")}'[:250]}
            for r in runs[:10] if isinstance(r,dict)]


async def agent_prompt(provider_id: str, token: str, model: str, prompt: str) -> str:
    """Explicit personal inference, never automatically includes HIVE context."""
    if provider_id == "gemini":
        model = model.removeprefix("models/")
    if not re.fullmatch(r"[A-Za-z0-9._:-]{1,120}", model):
        raise ValueError("Invalid model identifier")
    provider = PROVIDERS[provider_id]
    headers = {provider.auth_header: f"Bearer {token}" if provider.auth_header == "Authorization" else token}
    if provider_id == "openai":
        url = "https://api.openai.com/v1/chat/completions"
        body = {"model": model, "messages": [{"role": "user", "content": prompt}], "max_completion_tokens": 512}
    elif provider_id == "claude":
        url = "https://api.anthropic.com/v1/messages"
        headers["anthropic-version"] = "2023-06-01"
        body = {"model": model, "max_tokens": 512, "messages": [{"role": "user", "content": prompt}]}
    elif provider_id == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"maxOutputTokens": 512}}
    else:
        raise ValueError("Not an AI provider")
    async with httpx.AsyncClient(timeout=30, follow_redirects=False) as client:
        response = await client.post(url, headers=headers, json=body)
        response.raise_for_status()
        data = response.json()
    if provider_id == "openai":
        answer = (data.get("choices") or [{}])[0].get("message", {}).get("content")
    elif provider_id == "claude":
        answer = "\n".join(p["text"] for p in data.get("content", []) if p.get("type") == "text" and isinstance(p.get("text"), str))
    else:
        parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
        answer = "\n".join(p["text"] for p in parts if isinstance(p.get("text"), str) and not p.get("thought"))
    if not isinstance(answer, str) or not answer.strip():
        raise ValueError("No text returned")
    return answer[:12000]
