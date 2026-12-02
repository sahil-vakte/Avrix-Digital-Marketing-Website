import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db, t } from "@/db";

export const issuer = new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export const resource = issuer + "/api/mcp";
export const metadata = issuer + "/.well-known/oauth-protected-resource/api/mcp";
export const scope = "crm:mcp";
export const providerRedirects = {
  chatgpt: "https://chatgpt.com/connector_platform_oauth_redirect",
  claude: "https://claude.ai/api/mcp/auth_callback",
};
export const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
export const secret = () => randomBytes(32).toString("base64url");
export const secretPattern = /^[A-Za-z0-9_-]{43}$/;
export const binding = (user: typeof t.users.$inferSelect) =>
  hash(JSON.stringify([user.passwordHash, user.totpEnabled, user.totpSecret]));

export async function registeredClient(id: string) {
  const [row] = await db.select({ client: t.mcpClients, user: t.users }).from(t.mcpClients)
    .innerJoin(t.users, eq(t.users.id, t.mcpClients.userId))
    .where(and(eq(t.mcpClients.id, id), eq(t.users.active, true), eq(t.users.mcpEnabled, true)));
  return row ?? null;
}

export async function mcpUser(req: Request) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!token) return null;
  const [grant] = await db.select().from(t.mcpGrants).where(and(eq(t.mcpGrants.hash, hash(token)),
    eq(t.mcpGrants.kind, "access"), gt(t.mcpGrants.expiresAt, new Date())));
  if (!grant) return null;
  const row = await registeredClient(grant.clientId);
  return row && grant.binding === binding(row.user) ? row.user : null;
}

export function privateJson(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}
