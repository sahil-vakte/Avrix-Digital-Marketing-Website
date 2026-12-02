import { z } from "zod";
import { db, t } from "@/db";
import { getSession } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { binding, hash, issuer, privateJson, registeredClient, resource, scope, secret, secretPattern } from "@/lib/mcp/auth";

const request = z.object({
  client_id: z.string().uuid(),
  redirect_uri: z.string().max(300),
  response_type: z.literal("code"),
  code_challenge: z.string().regex(secretPattern),
  code_challenge_method: z.literal("S256"),
  state: z.string().min(1).max(1024),
  scope: z.union([z.literal(scope), z.literal("")]).optional(),
  resource: z.literal(resource).optional(),
});

async function authorize(req: Request, decision?: FormDataEntryValue | null) {
  if (!rateLimit("mcp-authorize:" + (req.headers.get("x-real-ip") ?? "local"), 60, 60_000))
    return privateJson({ error: "slow_down" }, 429);
  const query = new URL(req.url).searchParams;
  const result = request.safeParse(Object.fromEntries(query));
  if (!result.success) return privateJson({ error: "invalid_request" }, 400);
  const a = result.data;
  const row = await registeredClient(a.client_id);
  if (!row?.client.redirectUri || row.client.redirectUri !== a.redirect_uri)
    return privateJson({ error: "invalid_client" }, 400);
  const session = await getSession();
  if ((!session || (row.user.totpEnabled && !session.mfa)) && decision === undefined)
    return Response.redirect(issuer + "/admin/login?" +
      new URLSearchParams({ next: "/api/mcp/authorize?" + query }), 303);
  if (!session || session.uid !== row.user.id || (row.user.totpEnabled && !session.mfa))
    return privateJson({ error: "access_denied", error_description: "Sign in as the CRM user assigned to this connector." }, 403);

  if (decision === undefined) {
    const app = row.client.provider === "chatgpt" ? "ChatGPT" : "Claude";
    return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Connect to AVRIX CRM</title>' +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><main>' +
      '<h1>Connect ' + app + ' to AVRIX CRM</h1><p>Allow this connector to read and update supported CRM records ' +
      'using your current CRM permissions.</p><form method="post">' +
      '<button name="decision" value="allow">Allow access</button> <button name="decision" value="deny">Decline</button>' +
      '</form></main></html>', { headers: { "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; form-action 'self' https://chatgpt.com https://claude.ai; frame-ancestors 'none'; base-uri 'none'" } });
  }
  const callback = new URL(row.client.redirectUri);
  callback.searchParams.set("state", a.state);
  callback.searchParams.set("iss", issuer);
  if (decision !== "allow") callback.searchParams.set("error", "access_denied");
  else {
    const code = secret();
    await db.insert(t.mcpGrants).values({ hash: hash(code), clientId: row.client.id, kind: "code",
      binding: binding(row.user), challenge: a.code_challenge, expiresAt: new Date(Date.now() + 5 * 60_000) });
    callback.searchParams.set("code", code);
  }
  return Response.redirect(callback, 303);
}

export function GET(req: Request) {
  return authorize(req);
}

export async function POST(req: Request) {
  if (req.headers.get("origin") !== issuer) return privateJson({ error: "access_denied" }, 403);
  const data = await req.formData().catch(() => null);
  return authorize(req, data?.get("decision") ?? null);
}
