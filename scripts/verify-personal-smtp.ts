import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { eq } from "drizzle-orm";
import { simpleParser } from "mailparser";
import { db, pool, t } from "../src/db";
import { encrypt } from "../src/lib/crypto";
import { isPublicSmtpIp } from "../src/lib/personal-smtp";
import { campaignSenders } from "../src/lib/smtp-users";
import { sendMail, senderForCampaign, senderForPersonalMail } from "../src/lib/mailer";
import { renderEmail } from "../src/lib/email-render";

async function main() {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, "/avrix_mcp_verify");
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.0.1", "100.100.100.200", "::1"]) {
    assert.equal(isPublicSmtpIp(ip), false);
  }
  assert.equal(isPublicSmtpIp("8.8.8.8"), true);
  const capture = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const original = nodemailer.createTransport;
  const settings: { host?: string; requireTLS?: boolean; tls?: { servername?: string } }[] = [];
  nodemailer.createTransport = ((options: (typeof settings)[number]) => {
    settings.push(options);
    return capture;
  }) as unknown as typeof nodemailer.createTransport;
  try {
    await db.update(t.users).set({ smtpHost: "smtp.gmail.com", smtpPort: 587, smtpUser: "fixture-user",
      smtpPassEnc: encrypt("fixture-password"), emailSignature: "<b>Personal fixture</b>", active: true })
      .where(eq(t.users.id, "mcp-staff"));
    await db.update(t.applications).set({ campaignSenderUserId: "mcp-staff" }).where(eq(t.applications.id, "mcp-a"));
    assert.ok((await campaignSenders()).some((user) => user.email === "mcp-staff@example.invalid"));
    const sender = await senderForCampaign("mcp-a");
    assert.equal(sender.fromAddress, "mcp-staff@example.invalid");
    assert.equal((await senderForPersonalMail("mcp-a", "mcp-staff")).userId, sender.userId);
    assert.equal(settings[0].requireTLS, true);
    assert.equal(settings[0].tls?.servername, "smtp.gmail.com");
    assert.ok(isPublicSmtpIp(settings[0].host!));
    const rendered = await renderEmail({ subject: "Sample campaign", bodyHtml: "<p>Hello</p>", data: {},
      token: "fixture", layout: "branded", trackClicks: false, trackOpens: false, includeUnsubscribe: true,
      signature: sender.signature });
    const info = await sendMail({ ...rendered, to: "recipient@example.invalid", messageId: "<fixture@example.invalid>" }, sender);
    const message = await simpleParser(info.message);
    assert.equal(message.from?.value[0]?.address, "mcp-staff@example.invalid");
    assert.equal(message.replyTo?.value[0]?.address, "mcp-staff@example.invalid");
    assert.match(info.message.toString(), /^List-Unsubscribe:/mi);
    assert.equal(message.text?.split("Personal fixture").length, 2);
    assert.equal(String(message.html).split("Personal fixture").length, 2);
    await db.update(t.users).set({ smtpPassEnc: null }).where(eq(t.users.id, "mcp-staff"));
    await assert.rejects(senderForCampaign("mcp-a"), /needs an active SMTP account/);
    assert.equal((await senderForPersonalMail("mcp-a", "mcp-staff")).fromAddress, "team-signatures@example.invalid");
    console.log("Passed personal and campaign routing, fail-closed campaign sender, TLS configuration, protected destination validation and offline MIME checks.");
  } finally {
    nodemailer.createTransport = original;
  }
}
void main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => pool.end());
