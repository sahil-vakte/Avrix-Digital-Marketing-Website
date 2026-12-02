# AVRIX CRM MCP

Administrators can enable access for an active user under **Settings → Users**. Save the user, open **MCP settings**, choose ChatGPT, Claude or Secret key, and issue credentials. Reissuing credentials for a provider rotates its secret and revokes its existing tokens. Disabling MCP access or deactivating the CRM user removes all their registrations.

For ChatGPT or Claude, use the displayed MCP server URL and register the displayed client ID and client secret as a predefined OAuth client. Configure the exact callback shown. The assigned CRM user signs in and confirms access. For a programmatic client, send a form-encoded client credentials request to the displayed token URL with the client ID and secret, then pass the returned access token as a Bearer token in the Authorization header.

The available tools cover application and pipeline discovery, lead search and detail, lead creation and selected updates, stage movement, notes and follow-up tasks, contact and campaign lists, and administrator-only user and audit event lists. The server checks the user’s current role and application access on each tool invocation.

The endpoint uses stateless Streamable HTTP at /api/mcp with OAuth discovery, authorisation code and S256 PKCE, one-time codes, short-lived access tokens and rotating refresh tokens. The database stores hashes of random credentials.
