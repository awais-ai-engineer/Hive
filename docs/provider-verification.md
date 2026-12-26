# Integration verification

Each row passed a local HTTP lifecycle test against isolated Postgres and Redis.
The provider exchange and item fetch or webhook delivery were simulated.
OAuth cases test callback state, synthetic token refresh, read, outsider denial and local disconnect.
The simulated expiry does not imply that a provider issues refresh tokens.
No live personal grant, inference, workflow execution or external write is verified by these tests.

| Provider reference | Hive action | Requested scopes | Remaining live setup |
|---|---|---|---|
| [Google Drive](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list) | View file names | https://www.googleapis.com/auth/drive.metadata.readonly | Encrypted setup saved. Verify API enablement and obtain consent. |
| [Google Calendar](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) | View upcoming events | https://www.googleapis.com/auth/calendar.events.readonly | Encrypted setup saved. Google unverified-app warning at consent. |
| [Gmail](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/list) | View mailbox labels | https://www.googleapis.com/auth/gmail.labels | Encrypted setup saved. Verify API enablement and obtain consent. |
| [Google Sheets](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get) | List spreadsheet sheets | https://www.googleapis.com/auth/spreadsheets.readonly | Encrypted setup saved. Verify API enablement and obtain consent. |
| [Outlook](https://learn.microsoft.com/en-us/graph/api/user-list-messages) | View recent email subjects | Mail.ReadBasic, offline_access | Register client, enable API and obtain account consent |
| [OneDrive](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children) | View root files | Files.Read, offline_access | Register client, enable API and obtain account consent |
| [SharePoint](https://learn.microsoft.com/en-us/graph/api/site-search) | View accessible sites | Sites.Read.All, offline_access | Register client, enable API and obtain account consent |
| [Zoom](https://developers.zoom.us/docs/integrations/oauth/) | View upcoming meetings | meeting:read:list_meetings | Register client, enable API and obtain account consent |
| [Webex](https://developer.webex.com/docs/integrations) | View Webex spaces | spark:rooms_read | Register client, enable API and obtain account consent |
| [Dropbox](https://developers.dropbox.com/oauth-guide) | View root files | files.metadata.read | Register client, enable API and obtain account consent |
| [Box](https://developer.box.com/guides/authentication/oauth2/) | View root files | root_readonly | Register client, enable API and obtain account consent |
| [Asana](https://developers.asana.com/docs/oauth) | View Asana workspaces | workspaces:read | Register client, enable API and obtain account consent |
| [GitHub](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) | View public repositories | No OAuth scopes | Live GitHub OAuth, public-only consent and repository read passed on Render. Public actions/checkout runs also returned 10 results locally. |
| [Linear](https://linear.app/developers/oauth-2-0-authentication) | View recent issues | read | Register client, enable API and obtain account consent |
| [Figma](https://developers.figma.com/docs/rest-api/authentication/) | Read file metadata | file_metadata:read | Register client, enable API and obtain account consent |
| [HubSpot](https://developers.hubspot.com/docs/api-reference/auth-oauth-v3/guide) | View deal names (account-wide permission) | crm.objects.deals.read | Register client, enable API and obtain account consent (workspace admin only) |
| [Sentry](https://docs.sentry.io/api/auth/) | View Sentry organizations | org:read | Workspace approval and personal provider key |
| [Zapier](https://help.zapier.com/hc/en-us/articles/8496288690317-Trigger-Zaps-from-webhooks) | Send to Zap | No OAuth scopes | Approved production hook and isolated test workflow |
| [n8n](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) | Run workflow | No OAuth scopes | Approved production hook and isolated test workflow |
| [OpenAI](https://platform.openai.com/docs/api-reference/models/list) | List API models | No OAuth scopes | Workspace approval and personal provider key |
| [Claude](https://platform.claude.com/docs/en/api/models/list) | List API models | No OAuth scopes | Workspace approval and personal provider key |
| [Gemini](https://ai.google.dev/api/models) | List API models | No OAuth scopes | Workspace approval and personal provider key |

For public distribution, the HIVE platform operator registers each provider once and stores credentials in server-only configuration, as described in [integrations.md](integrations.md). Public release is explicitly gated per provider; existing workspace registrations are private pilots, not a public launch.
Workspace admins approve availability, and members authorize their own accounts. Verify the real read with a dedicated test account before relying on a provider.
Disconnect removes the Hive copy. Revoke the grant or key independently in the provider account.
For Zapier and n8n Cloud, use an isolated production endpoint. A 2xx receipt only confirms acceptance.
Check execution history before retrying an uncertain delivery. Duplicate request IDs are blocked for 24 hours.

## Personal assistants

Enable personal assistants under Agents. Each non-guest member can create one 30-day link per workspace.
Set HIVE_MCP_TOKEN privately in the assistant environment. Merge the displayed configuration and restart.
Only the chosen public text channel is readable. Replacing a key invalidates the previous one.
Local smoke tests used a synthetic workspace with Codex app-server (tools and channel ID checked)
and Claude Code (HTTP connection checked using local scope). Gemini CLI is unverified.
These clients run outside Hive. In-app model prompts require separate personal API access.
