# HIVE connected tools
From Agents & Tools, select an available app. Workspace owners/admins approve each capability. Members then click Connect account and authorize their own provider accounts. HIVE never needs the developer's personal account grant, and ordinary customers do not create OAuth clients or enter client secrets. Each connection belongs only to its workspace and user.

## Public provider launch (HIVE platform operator only)
Register a production web OAuth app with each provider and use the exact redirect URI `https://hive-web-duzu.onrender.com/api/auth/integrations/callback` (or the deployment's configured web origin). Use the scopes in [the provider matrix](provider-verification.md), provider branding, terms/privacy/support URLs and any required public review. Test with dedicated test accounts, not customer accounts. Verify for each individual service, including API enablement, real consent, useful action, error handling and revocation.

Set `INTEGRATION_TOKEN_KEY` as a dedicated high-entropy secret. In server-only secret configuration, set `INTEGRATION_OAUTH_CLIENTS` to JSON mapping provider IDs (or families) to `client_id` and `client_secret`. For example (placeholders only): `{"google":{"client_id":"<registered client ID>","client_secret":"<registered secret>"}}`. Only after a specific service is publicly distributable and verified, add its exact ID to `INTEGRATION_PUBLIC_PROVIDERS` (JSON array, e.g. `["calendar"]`). Family credentials do not automatically publish all services. No provider is published by default. The application displays unpublished services as Coming soon, without developer setup forms. Never commit or expose real secrets or silently reuse HIVE login credentials.

Previously configured private workspace pilots remain isolated and usable in that workspace. Their credentials are never promoted to platform credentials automatically. `INTEGRATION_WORKSPACE_REGISTRATIONS_ENABLED` defaults to false; only explicitly controlled private installations should enable it. Keep existing registrations until their users have safely disconnected and re-authorized against the intended public app. API-key providers and webhook connectors have a separate, private user-supplied setup; they are not equivalent to account OAuth. Do not claim public availability until the provider has been verified and explicitly released.

Available provider actions are the ones displayed in the application; they are explicit reads, not automatic posting or multi-provider workflow execution. The AI agent panel sends only the user's entered prompt to the connected provider after per-request quota/cost acknowledgement. External account consent, provider verification and real inference are not exercised by offline tests.

## MCP
Create a bot, select its text channels and configure the next key in MCP. By default, a new key can read shared messages and tasks. Other reads and all write permissions are off until selected. Each bot has a separate 30-day key; replacing or revoking it invalidates the old key immediately. Every call intersects the bot’s currently assigned channels and the issuing admin’s current access. Secrets are shown once. Keep them in your client's secret store.

Connect a Streamable HTTP client to the API origin plus `/api/mcp`, using `Authorization: Bearer <key>`. `tools/list` contains only the tools granted to that key:

| Scope | Tools | Boundary |
| --- | --- | --- |
| Read · Messages | `read_messages` | Recent top-level text. |
| Read · Threads | `read_thread` | Eligible thread root and recent text replies. |
| Read · Documents | `list_channel_docs`, `read_channel_doc` | Ordinary documents; no meeting notes/history. Text limited to 12,000 characters. |
| Read · File details | `list_channel_files` | Attached file names, types and sizes only; no downloads or signed links. |
| Read · Tasks | `list_channel_tasks` | Shared tasks; no personal or private suggestions. |
| Send · Messages | `send_message` | New text as the bot. |
| Send · Replies | `send_reply` | Text reply to an eligible top-level message. |
| Send · Photos | `send_photo` | PNG/JPEG/GIF/WebP, max 1 MiB, raw base64. |
| Send · Text attachments | `send_file` | UTF-8 TXT/MD, max 256 KiB, raw base64. No URLs. |
| Manage · Channel tasks | `create_channel_task`, `update_bot_task` | Create shared tasks; update only this bot’s own task status. No assignment, deletion or workflow execution. |

`list_channels` remains available for channel discovery. Supply a stable UUID `requestId` for each write; reuse it only to retry the same operation. Mutations are limited to 10 per minute per bot. DMs, encrypted channels and view-once content are not supported. Legacy keys keep their original tool grants and do not gain new tools. Personal assistant keys remain read-only and restricted to their one user-selected public text channel.

Native workflow, webhook and bot controls remain available. The MCP interface does not give unrestricted account permissions.
