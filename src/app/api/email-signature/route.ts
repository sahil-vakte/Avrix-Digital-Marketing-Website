import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, t } from "@/db";
import { getSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { cleanSignature } from "@/lib/email-signature";
import { configuredMailboxes } from "@/lib/signature-store";

const payload = z.object({
  value: z.string(),
  format: z.enum(["html", "text"]),
  action: z.enum(["preview", "save"]),
  mailbox: z.string().max(254).optional(),
});

export async function POST(req: Request) {
  const json = (data: object, status = 200) => Response.json(data,
    { status, headers: { "Cache-Control": "no-store" } });
  if (req.headers.get("origin") !== new URL(env.appUrl).origin)
    return json({ error: "Open the editor in the CRM to continue." }, 403);
  const session = await getSession();
  const user = session && await db.query.users.findFirst({
    where: eq(t.users.id, session.uid), columns: { id: true, role: true, active: true, totpEnabled: true },
  });
  if (!user?.active || (user.totpEnabled && !session?.mfa))
    return json({ error: "Sign in again, then retry the save." }, 401);
  if (Number(req.headers.get("content-length")) > 3_150_000)
    return json({ error: "Signature must be 512 KB or smaller." }, 413);
  const parsed = payload.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid signature request." }, 400);
  const { value, format, action, mailbox } = parsed.data;
  if (mailbox && user.role !== "ADMIN")
    return json({ error: "Only administrators can edit mailbox signatures." }, 403);
  if (mailbox && !(await configuredMailboxes()).includes(mailbox))
    return json({ error: "This mailbox is no longer configured." }, 404);
  let html: string;
  try { html = cleanSignature(value, format); }
  catch (error) {
    if (error instanceof RangeError) return json({ error: error.message }, 413);
    return json({ error: "The signature could not be read. Try pasting it again." }, 422);
  }
  if (action === "preview") return json({ html });
  try {
    if (mailbox) {
      if (html) {
        await db.insert(t.mailboxSignatures).values({ address: mailbox, signature: html })
          .onConflictDoUpdate({ target: t.mailboxSignatures.address, set: { signature: html } });
      } else await db.delete(t.mailboxSignatures).where(eq(t.mailboxSignatures.address, mailbox));
    } else await db.update(t.users).set({ emailSignature: html || null }).where(eq(t.users.id, user.id));
    await audit(user.id, html ? "signature_saved" : "signature_cleared",
      mailbox ? "mailbox" : "user", mailbox || user.id);
    return json({ html });
  } catch {
    return json({ error: "The signature could not be saved. Your draft is still here." }, 500);
  }
}
