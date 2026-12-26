# HIVE connected tools
From Agents & Tools, select an app. Workspace owners/admins approve each capability. Users connect their own account. OAuth requires a real developer registration in the provider's console: add the exact callback shown in HIVE, enable the listed scopes, and save the client credentials in the workspace configuration. The server requires a dedicated high-entropy INTEGRATION_TOKEN_KEY. Never commit or expose credentials. Some providers require app verification or organization approval.

Available provider actions are the ones displayed in the application; they are explicit reads, not automatic posting or multi-provider workflow execution. The AI agent panel sends only the user's entered prompt to the connected provider after per-request quota/cost acknowledgement. External account consent, provider verification and real inference are not exercised by offline tests.

## MCP
Create a bot, select its text channels, and create an MCP key. Read is always enabled. Sending text and sending photos are separate, opt-in permissions, scoped to the bot's channels and the issuing admin's current access. Replacing or revoking a key invalidates it. Keys expire after 30 days.

Connect a Streamable HTTP-capable client to the API origin plus /api/mcp with Authorization: Bearer <key>. Keep the key in the client secret store. Read tools include list_channels, read_messages and list_channel_tasks. On a write-enabled key, send_message accepts channelId, text, and a stable UUID requestId. send_photo accepts channelId, requestId, filename, imageBase64 (PNG/JPEG/GIF/WebP, up to 1 MiB) and optional caption. Reuse the same UUID when retrying an uncertain send. Messages are visibly authored by the bot. No URL fetching, personal DMs or encrypted channels are supported.

Native workflow, webhook and bot controls remain available. The MCP interface does not give unrestricted account permissions.
