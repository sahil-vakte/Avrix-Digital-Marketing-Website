import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, t } from "@/db";
import { getSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { hash, issuer, privateJson, providerRedirects, resource, secret } from "@/lib/mcp/auth";

const request = z.object({
  userId: z.string().min(1).max(120),
  provider: z.enum(["chatgpt", "claude", "secret"]),
});

export async function POST(req: Request) {
  if (req.headers.get("origin") !== issuer) return privateJson({ error: "Cross-site request blocked." }, 403);
  const session = await getSession();
  if (!session) return privateJson({ error: "Sign in again." }, 401);
  const admin = await db.query.users.findFirst({ where: eq(t.users.id, session.uid) });
  if (!admin?.active || admin.role !== "ADMIN" || (admin.totpEnabled && !session.mfa))
    return privateJson({ error: "Only administrators can manage connections." }, 403);
  const body = request.safeParse(await req.json().catch(() => null));
  if (!body.success) return privateJson({ error: "Choose a user and connection type." }, 400);
  const { userId, provider } = body.data;
  const clientSecret = secret();
  const redirectUri = provider === "secret" ? null : providerRedirects[provider];
  const client = await db.transaction(async (tx) => {
    const [target] = await tx.select().from(t.users).where(eq(t.users.id, userId)).for("update");
    if (!target?.active || !target.mcpEnabled) return null;
    const secretHash = hash(clientSecret);
    const [saved] = await tx.insert(t.mcpClients).values({ userId, provider, redirectUri, secretHash })
      .onConflictDoUpdate({ target: [t.mcpClients.userId, t.mcpClients.provider], set: { secretHash, redirectUri } })
      .returning({ id: t.mcpClients.id });
    await tx.delete(t.mcpGrants).where(eq(t.mcpGrants.clientId, saved.id));
    return saved;
  });
  if (!client) return privateJson({ error: "Enable MCP access for this active user first." }, 409);
  await audit(admin.id, "mcp.connection_issued", "user", userId, { provider });
  return privateJson({ clientId: client.id, clientSecret, resource, redirectUri, tokenUrl: issuer + "/api/mcp/token" });
}
