"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { encrypt } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { publicSmtpAddress } from "@/lib/personal-smtp";

function done(type: "ok" | "error", message: string): never {
  redirect("/admin/account/security?" + new URLSearchParams({ [type]: message }) + "#email");
}

export async function savePersonalSmtp(form: FormData) {
  const user = await requireUser();
  const smtpHost = String(form.get("host") ?? "").trim().toLowerCase();
  const smtpPort = Number(form.get("port"));
  const smtpUser = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if ((smtpPort !== 465 && smtpPort !== 587) || !smtpUser || smtpUser.length > 254 || /[\r\n]/.test(smtpUser))
    done("error", "Enter an SMTP username and choose port 465 or 587.");
  if (password.length > 2000) done("error", "The SMTP password is too long.");
  const sameAccount = user.smtpHost === smtpHost && user.smtpUser === smtpUser;
  if (!password && (!sameAccount || !user.smtpPassEnc))
    done("error", "Enter the password or app password for this SMTP account.");
  try { await publicSmtpAddress(smtpHost); }
  catch { done("error", "Enter a reachable public SMTP hostname."); }
  const [saved] = await db.update(t.users).set({ smtpHost, smtpPort, smtpUser,
    ...(password ? { smtpPassEnc: encrypt(password) } : {}) }).where(and(eq(t.users.id, user.id), password ? undefined : eq(t.users.smtpPassEnc, user.smtpPassEnc!)))
    .returning({ id: t.users.id });
  if (!saved) done("error", "SMTP settings changed. Reload and try again.");
  await audit(user.id, "smtp_updated", "user", user.id);
  done("ok", "SMTP settings saved.");
}

export async function removePersonalSmtp() {
  const user = await requireUser();
  await db.update(t.users).set({ smtpHost: null, smtpPort: null, smtpUser: null, smtpPassEnc: null })
    .where(eq(t.users.id, user.id));
  await audit(user.id, "smtp_removed", "user", user.id);
  done("ok", "Personal SMTP settings removed.");
}
