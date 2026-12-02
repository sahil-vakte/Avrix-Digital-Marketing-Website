import { timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { db, t } from "@/db";
import { rateLimit } from "@/lib/rate-limit";
import { binding, hash, privateJson, registeredClient, resource, scope, secret, secretPattern } from "@/lib/mcp/auth";

const bodySchema = z.object({
  client_id: z.string().uuid().optional(),
  client_secret: z.string().regex(secretPattern).optional(),
  grant_type: z.enum(["client_credentials", "authorization_code", "refresh_token"]),
  code: z.string().regex(secretPattern).optional(),
  refresh_token: z.string().regex(secretPattern).optional(),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/).optional(),
  redirect_uri: z.string().max(300).optional(),
  resource: z.literal(resource).optional(),
  scope: z.union([z.literal(scope), z.literal("")]).optional(),
});

export async function POST(req: Request) {
  if (!rateLimit("mcp-token:" + (req.headers.get("x-real-ip") ?? "local"), 60, 60_000))
    return privateJson({ error: "slow_down" }, 429);
  const text = await req.text();
  if (text.length > 8192) return privateJson({ error: "invalid_request" }, 400);
  const params = new URLSearchParams(text);
  const auth = req.headers.get("authorization");
  if (auth) {
    if (!/^Basic /i.test(auth) || params.has("client_id") || params.has("client_secret"))
      return privateJson({ error: "invalid_client" }, 401);
    try {
      const pair = Buffer.from(auth.slice(6), "base64").toString("utf8");
      const at = pair.indexOf(":");
      if (at < 1) return privateJson({ error: "invalid_client" }, 401);
      const decode = (s: string) => decodeURIComponent(s.replaceAll("+", " "));
      params.set("client_id", decode(pair.slice(0, at)));
      params.set("client_secret", decode(pair.slice(at + 1)));
    } catch {
      return privateJson({ error: "invalid_client" }, 401);
    }
  }
  const parsed = bodySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return privateJson({ error: "invalid_request" }, 400);
  const a = parsed.data;
  const row = a.client_id ? await registeredClient(a.client_id) : null;
  if (!row || !a.client_secret || !timingSafeEqual(Buffer.from(hash(a.client_secret)), Buffer.from(row.client.secretHash)))
    return privateJson({ error: "invalid_client" }, 401);
  const direct = a.grant_type === "client_credentials";
  if (direct === Boolean(row.client.redirectUri)) return privateJson({ error: "unauthorized_client" }, 400);
  const code = a.grant_type === "authorization_code";
  const value = code ? a.code : a.refresh_token;
  if (!direct && (!value || (code && (!a.code_verifier || a.redirect_uri !== row.client.redirectUri))))
    return privateJson({ error: "invalid_grant" }, 400);

  const now = new Date();
  const access = secret();
  const refresh = secret();
  const fingerprint = binding(row.user);
  const issued = await db.transaction(async (tx) => {
    // Lock the registration while consuming the grant so rotation and redemption are ordered.
    const [client] = await tx.select().from(t.mcpClients).where(eq(t.mcpClients.id, row.client.id)).for("update");
    if (!client || client.secretHash !== row.client.secretHash) return false;
    if (!direct && value) {
      const [prior] = await tx.delete(t.mcpGrants).where(and(
        eq(t.mcpGrants.hash, hash(value)), eq(t.mcpGrants.clientId, client.id),
        eq(t.mcpGrants.kind, code ? "code" : "refresh"), eq(t.mcpGrants.binding, fingerprint),
        gt(t.mcpGrants.expiresAt, now),
        code ? eq(t.mcpGrants.challenge, hash(a.code_verifier!)) : undefined,
      )).returning({ expiresAt: t.mcpGrants.expiresAt });
      if (!prior) return false;
      await tx.insert(t.mcpGrants).values({ hash: hash(refresh), clientId: client.id,
        binding: fingerprint, kind: "refresh",
        expiresAt: code ? new Date(now.getTime() + 30 * 24 * 3600_000) : prior.expiresAt });
    }
    await tx.delete(t.mcpGrants).where(and(eq(t.mcpGrants.clientId, client.id), lt(t.mcpGrants.expiresAt, now)));
    await tx.insert(t.mcpGrants).values({ hash: hash(access), clientId: client.id, binding: fingerprint,
      kind: "access", expiresAt: new Date(now.getTime() + 3600_000) });
    return true;
  });
  if (!issued) return privateJson({ error: "invalid_grant" }, 400);
  return privateJson({ access_token: access, token_type: "Bearer", expires_in: 3600, scope,
    ...(direct ? {} : { refresh_token: refresh }) });
}
