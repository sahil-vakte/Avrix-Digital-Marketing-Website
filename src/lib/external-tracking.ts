import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { convert } from "html-to-text";
import { db, t } from "@/db";
import { randomToken } from "./crypto";
import { cleanHtml } from "./sanitize";

export class ExternalTrackingError extends Error {}
const pending = "Prepared for external sending; awaiting Gmail confirmation";

export function publicTrackingOrigin(value = process.env.EMAIL_TRACKING_URL || process.env.APP_URL || "") {
  let url: URL;
  try { url = new URL(value); } catch { throw new ExternalTrackingError("Configure EMAIL_TRACKING_URL with the public HTTPS CRM URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      !url.hostname.includes(".") || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) || url.hostname.endsWith(".local")) {
    throw new ExternalTrackingError("Tracking requires a public HTTPS CRM origin, not localhost.");
  }
  return url.origin;
}

export function trackedHtml(html: string, token: string, origin: string) {
  const body = cleanHtml(html);
  if (!convert(body).trim()) throw new ExternalTrackingError("Provide a non-empty email body.");
  return `${body}<img src="${publicTrackingOrigin(origin)}/t/o/${encodeURIComponent(token)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px" />`;
}

type Lead = Pick<typeof t.leads.$inferSelect, "id" | "applicationId" | "email">;
type Database = Pick<typeof db, "select" | "insert" | "transaction">;

export async function prepareExternalEmail(lead: Lead, userId: string, input: { requestId: string; subject: string; html: string }, database: Database = db) {
  if (!lead.email) throw new ExternalTrackingError("This lead has no email address.");
  const [suppressed] = await database.select({ email: t.suppressions.email }).from(t.suppressions).where(eq(t.suppressions.email, lead.email.toLowerCase()));
  if (suppressed) throw new ExternalTrackingError("This address is on the suppression list.");
  const origin = publicTrackingOrigin();
  const id = "external-" + createHash("sha256").update(JSON.stringify([userId, lead.id, input.requestId])).digest("hex");
  const token = randomToken(32);
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim();
  const html = trackedHtml(input.html, token, origin);
  // CANCELLED keeps externally sent drafts out of every worker queue without
  // introducing a new database enum. Only confirmExternalEmail marks them sent.
  await database.insert(t.emailMessages).values({ id, applicationId: lead.applicationId, leadId: lead.id,
    senderUserId: userId, kind: "ONE_TO_ONE", toEmail: lead.email.toLowerCase(), subject, html, token,
    status: "CANCELLED", lastError: pending,
  }).onConflictDoNothing({ target: t.emailMessages.id });
  const [message] = await database.select().from(t.emailMessages).where(eq(t.emailMessages.id, id));
  if (!message || message.subject !== subject || message.toEmail !== lead.email.toLowerCase() ||
      message.html !== trackedHtml(input.html, message.token, origin)) {
    throw new ExternalTrackingError("This requestId belongs to different email content. Use a new requestId for a new email.");
  }
  return { trackingId: message.id, to: message.toEmail, subject: message.subject, html: message.html,
    text: convert(cleanHtml(input.html)), trackingImageUrl: `${origin}/t/o/${message.token}`,
    alreadySent: !!message.sentAt,
    instructions: "Send the returned HTML through Gmail with the image intact, to this recipient only. Do not fetch or preview the tracking image. After Gmail succeeds, call external_email_confirm_sent with Gmail's message ID. Never resend if alreadySent is true; check Gmail before retrying an uncertain send. Counts are recorded image loads, not proof of reading.",
  };
}

export async function confirmExternalEmail(lead: Lead, userId: string, input: { trackingId: string; gmailMessageId: string; sentAt: string }, database: Database = db) {
  const sentAt = new Date(input.sentAt);
  if (!Number.isFinite(sentAt.getTime()) || sentAt.getTime() > Date.now() + 60_000) throw new ExternalTrackingError("Provide Gmail's actual send time, not a future date.");
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(input.gmailMessageId)) throw new ExternalTrackingError("Invalid Gmail message ID.");
  return database.transaction(async (tx) => {
    const [message] = await tx.select().from(t.emailMessages).where(and(eq(t.emailMessages.id, input.trackingId),
      eq(t.emailMessages.leadId, lead.id), eq(t.emailMessages.applicationId, lead.applicationId), eq(t.emailMessages.senderUserId, userId))).for("update");
    if (!message || !message.id.startsWith("external-")) throw new ExternalTrackingError("Prepared email unavailable.");
    const providerId = "gmail:" + input.gmailMessageId;
    if (message.sentAt) {
      if (message.messageId !== providerId) throw new ExternalTrackingError("This email was already confirmed with another Gmail message ID.");
      return { trackingId: message.id, status: "SENT", alreadyConfirmed: true };
    }
    if (message.status !== "CANCELLED" || message.lastError !== pending || sentAt.getTime() < message.createdAt.getTime() - 60_000)
      throw new ExternalTrackingError("Send confirmation does not match this prepared email.");
    const [existing] = await tx.select({ id: t.emailMessages.id }).from(t.emailMessages).where(eq(t.emailMessages.messageId, providerId));
    if (existing) throw new ExternalTrackingError("This Gmail message is already recorded.");
    await tx.update(t.emailMessages).set({ status: "SENT", sentAt, messageId: providerId, lastError: null })
      .where(and(eq(t.emailMessages.id, message.id), isNull(t.emailMessages.sentAt)));
    await tx.insert(t.emailEvents).values({ type: "SENT", messageId: message.id, createdAt: sentAt });
    await tx.insert(t.activities).values({ leadId: lead.id, type: "email_sent", summary: `Email sent via Gmail: “${message.subject}”`,
      metadata: { messageId: message.id, gmailMessageId: input.gmailMessageId } });
    return { trackingId: message.id, status: "SENT", alreadyConfirmed: false };
  });
}
