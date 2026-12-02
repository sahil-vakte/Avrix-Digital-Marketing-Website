import { describe, expect, it } from "vitest";
import { externalEmails } from "../src/lib/external-email";

const body = "Initial outreach sent 2 December 2026 from sender@example.invalid to lead@example.invalid.\nSubject: A demo\nAsked for a demo.\nGmail message: https://mail.google.com/mail/u/?authuser=sender%40example.invalid#all/abc123";

describe("Gmail outreach notes", () => {
  it("extracts logged sent mail and deduplicates repeated notes", () => {
    const messages = externalEmails([{ body }, { body }]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ subject: "A demo", messageId: "abc123", from: "sender@example.invalid", to: "lead@example.invalid", sentDate: "2 December 2026" });
  });
  it("does not infer sent mail from a stage or a draft", () => {
    expect(externalEmails([{ body: "Contacted by phone" }, { body: body.replace("outreach sent", "outreach drafted") }])).toEqual([]);
  });
  it("rejects non-Gmail links, credentials in URLs, and missing message IDs", () => {
    for (const bad of [body.replace("mail.google.com", "mail.google.com.evil.invalid"), body.replace("https://", "https://user@"), body.replace("#all/abc123", "")]) {
      expect(externalEmails([{ body: bad }])).toEqual([]);
    }
  });
});
