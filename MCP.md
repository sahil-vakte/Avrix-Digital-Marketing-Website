# AVRIX CRM MCP

Administrators can enable access for an active user under **Settings → Users**. Save the user, open **MCP settings**, choose ChatGPT, Claude or Secret key, and issue credentials. Reissuing credentials for a provider rotates its secret and revokes its existing tokens. Disabling MCP access or deactivating the CRM user removes all their registrations.

For ChatGPT or Claude, use the displayed MCP server URL and register the displayed client ID and client secret as a predefined OAuth client. Configure the exact callback shown. The assigned CRM user signs in and confirms access. For a programmatic client, send a form-encoded client credentials request to the displayed token URL with the client ID and secret, then pass the returned access token as a Bearer token in the Authorization header.

The available tools cover application and pipeline discovery, lead search and detail, lead creation and selected updates, stage movement, notes and follow-up tasks, contact and campaign lists, and administrator-only user and audit event lists. The server checks the user’s current role and application access on each tool invocation.

The endpoint uses stateless Streamable HTTP at /api/mcp with OAuth discovery, authorisation code and S256 PKCE, one-time codes, short-lived access tokens and rotating refresh tokens. The database stores hashes of random credentials.

## Track future Gmail/MCP emails

Set `EMAIL_TRACKING_URL` to the public HTTPS origin of this CRM (for example `https://crm.avrixdigital.com`). It defaults to `APP_URL`; localhost is rejected because recipients cannot reach it. The tracking URL must serve this CRM's `/t/o/:token` route and use the same database. Deploy these tools to the CRM before using them from a remote MCP client.

1. Call `external_email_prepare` with `leadId`, a unique `requestId`, `subject`, and the final `html` including any signature. Reuse the same request ID only to retry the same preparation.
2. Send the returned `html` through Gmail as HTML to the returned `to` address. Preserve the tracking image. Do not fetch it or load it in previews. A plain-text-only Gmail tool cannot use this flow. If `alreadySent` is true, do not send again. If a send times out, check Gmail before retrying to avoid duplicates.
3. After Gmail confirms success, call `external_email_confirm_sent` with `leadId`, `trackingId`, Gmail's actual `gmailMessageId`, and its `sentAt` timestamp. This confirmation is idempotent. Do not confirm drafts or failed sends.
4. Call `lead_email_status` or refresh the leads page to see recorded opens and their counts.

Preparation does not send email or add it to the sending worker's queue. Prepared messages appear as Prepared until confirmed. The tracking web endpoint works without the sending worker. No production database migration is needed.

Opens are image requests, not proof that a person read the email. The existing filter excludes known scanners and requests during the first minute after sending. Gmail proxy caching may hide repeated opens; privacy tools may preload images; blocked images may hide all opens. Zero means **no opens recorded**, never confirmed unread. Previously sent emails cannot be retroactively instrumented.
