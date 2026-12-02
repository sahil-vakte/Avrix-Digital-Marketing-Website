import { asc, eq } from "drizzle-orm";
import { db, t } from "../db";
import { hasPersonalSmtp } from "./personal-smtp";

export async function campaignSenders() {
  const users = await db.select({
    id: t.users.id, email: t.users.email, active: t.users.active,
    smtpHost: t.users.smtpHost, smtpPort: t.users.smtpPort,
    smtpUser: t.users.smtpUser, smtpPassEnc: t.users.smtpPassEnc,
  }).from(t.users).where(eq(t.users.active, true)).orderBy(asc(t.users.email));
  return users.filter(hasPersonalSmtp).map(({ id, email }) => ({ id, email }));
}
