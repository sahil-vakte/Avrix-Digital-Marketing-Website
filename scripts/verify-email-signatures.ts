import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { cleanSignature, signatureLimit } from "../src/lib/email-signature";
import { renderEmail } from "../src/lib/email-render";
import { sendMail } from "../src/lib/mailer";
import { configuredMailboxes, outgoingSignature } from "../src/lib/signature-store";
import { db, pool, t } from "../src/db";
import { eq } from "drizzle-orm";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=";
const sample = '<table cellpadding="5"><tr><td style="font-family:Arial;color:#123456;padding:3px">' +
  '<img width="20" src="data:image/png;base64,' + png + '"><strong>Example Sign-off</strong><br>' +
  '<a href="https://example.invalid/">Website</a></td></tr></table>';
const options = { bodyHtml: "<p>Hello</p>", subject: "Example", data: {}, token: "dry-run",
  includeUnsubscribe: false, trackOpens: false, trackClicks: false };
async function main() {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, "/avrix_mcp_verify");
  const cleaned = cleanSignature(sample, "html");
  assert.match(cleaned, /<table cellpadding="5">/);
  assert.match(cleaned, /font-family:Arial;color:#123456;padding:3px/);
  assert.match(cleaned, /data:image\/png/);
  assert.equal(cleanSignature("A < B\r\nSecond", "text"), "A &lt; B<br />Second");
  assert.throws(() => cleanSignature("é".repeat(signatureLimit / 2 + 1), "text"), RangeError);
  assert.equal(cleanSignature("<div><br></div>", "html"), "");
  const dirty = cleanSignature('<script>bad()</script><iframe>hidden</iframe><form>secret</form>' +
    '<img src="https://example.invalid/x.svg"><img src="data:image/png;base64,YmFk">' +
    '<img onerror="bad()" src="https://example.invalid/logo.png">' +
    '<a href="javascript:bad()" style="color:red;background-image:url(https://example.invalid)">Label</a>', "html");
  assert.equal(dirty, '<img src="https://example.invalid/logo.png" /><a style="color:red">Label</a>');

  const branded = await renderEmail({ ...options, layout: "branded" });
  assert.match(branded.html, /class="em-wrap"/);
  assert.match(branded.html, /AVRIX-email-signature-600px-white-bg[.]png/);
  assert.match(branded.html, /#6308e2/);
  assert.doesNotMatch(branded.html, /Example Sign-off/);
  const letter = await renderEmail({ ...options, layout: "letter", signature: cleaned });
  assert.doesNotMatch(letter.html, /class="em-wrap"|data:image/);
  assert.doesNotMatch(letter.html, /AVRIX-email-signature-600px-white-bg[.]png/);
  assert.equal(letter.html.split("Example Sign-off").length, 2);
  assert.equal(letter.text.split("Example Sign-off").length, 2);
  assert.equal(letter.attachments.length, 1);
  assert.ok(letter.html.includes("cid:" + letter.attachments[0].cid));
  const legacy = await renderEmail({ ...options, layout: "letter", signature: "Thanks,\nExample User" });
  assert.match(legacy.html, /Thanks,<br \/>Example User/);
  assert.match(legacy.text, /Thanks,\nExample User/);
  const unsigned = await renderEmail({ ...options, layout: "letter" });
  assert.equal(unsigned.text, "Hello");
  assert.equal(unsigned.attachments.length, 0);

  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const captured = await sendMail({ ...letter, to: "to@example.invalid", cc: "cc@example.invalid",
    bcc: "bcc@example.invalid", messageId: "<dry-run@example.invalid>",
    attachments: [{ filename: "existing.txt", content: "kept" }, ...letter.attachments],
  }, { fromAddress: "from@example.invalid", transport });
  assert.deepEqual(captured.envelope.to, ["to@example.invalid", "cc@example.invalid", "bcc@example.invalid"]);
  const mime = await simpleParser(captured.message);
  assert.ok(mime.text?.includes("Example Sign-off"));
  assert.ok(typeof mime.html === "string" && mime.html.includes("Example Sign-off"));
  assert.equal(mime.attachments.length, 2);
  const inline = mime.attachments.find((part) => part.cid);
  assert.equal(inline?.cid, letter.attachments[0].cid);
  assert.equal(inline?.contentDisposition, "inline");
  assert.equal(mime.attachments.find((part) => part.filename === "existing.txt")?.content.toString(), "kept");

  await db.update(t.users).set({ emailSignature: "<b>Personal fixture</b>" }).where(eq(t.users.id, "mcp-staff"));
  await db.update(t.applications).set({ fromAddress: "team-signatures@example.invalid" }).where(eq(t.applications.id, "mcp-a"));
  await db.insert(t.mailboxSignatures).values({ address: "team-signatures@example.invalid", signature: cleaned })
    .onConflictDoUpdate({ target: t.mailboxSignatures.address, set: { signature: cleaned } });
  assert.ok((await configuredMailboxes()).includes("team-signatures@example.invalid"));
  assert.equal(await outgoingSignature("mcp-staff@example.invalid", "mcp-staff"), "<b>Personal fixture</b>");
  assert.equal(await outgoingSignature("Team-Signatures@example.invalid", "mcp-staff"), cleaned);
  assert.equal(await outgoingSignature("absent@example.invalid", "mcp-staff"), null);
  console.log("Passed sanitization, UTF-8 limit, legacy text, mailbox selection and offline MIME capture with CC/BCC and both attachments.");
}
void main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => pool.end());
