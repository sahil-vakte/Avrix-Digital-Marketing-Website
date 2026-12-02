import { eq } from "drizzle-orm";
import { db, t } from "../db";
import { env } from "./env";

const normalise = (value: string) => value.trim().toLowerCase();

export function applicationMailbox(app: Pick<typeof t.applications.$inferSelect, "fromAddress" | "smtpHost" | "smtpUser" | "smtpPassEnc">) {
  return app.fromAddress || (app.smtpHost && app.smtpUser && app.smtpPassEnc ? app.smtpUser : null);
}

export async function configuredMailboxes() {
  const applications = await db.select({
    fromAddress: t.applications.fromAddress, smtpHost: t.applications.smtpHost,
    smtpUser: t.applications.smtpUser, smtpPassEnc: t.applications.smtpPassEnc,
  }).from(t.applications);
  return [...new Set([env.mail.fromAddress, ...applications.map(applicationMailbox)]
    .filter((address): address is string => !!address).map(normalise).filter(Boolean))].sort();
}

export async function outgoingSignature(address: string, userId: string | null) {
  const mailbox = normalise(address);
  const user = userId ? await db.query.users.findFirst({
    where: eq(t.users.id, userId), columns: { email: true, active: true, emailSignature: true },
  }) : null;
  if (user?.active && normalise(user.email) === mailbox) return user.emailSignature;
  const shared = await db.query.mailboxSignatures.findFirst({
    where: eq(t.mailboxSignatures.address, mailbox), columns: { signature: true },
  });
  return shared?.signature ?? null;
}
