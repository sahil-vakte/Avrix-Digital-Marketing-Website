import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as t from "../src/db/schema";
import { publicTrackingOrigin, trackedHtml, prepareExternalEmail, confirmExternalEmail } from "../src/lib/external-tracking";
import { recordOpen } from "../src/lib/tracking";

afterEach(() => vi.unstubAllEnvs());

it("requires a public HTTPS tracking origin and sanitizes the email", () => {
  for (const url of ["http://crm.example.com", "https://localhost", "https://127.0.0.1", "https://user:pass@crm.example.com", "https://crm.example.com/path"])
    expect(() => publicTrackingOrigin(url)).toThrow();
  const html = trackedHtml('<p>Hello</p><script>bad()</script>', 'test-token', 'https://crm.example.com');
  expect(html).toContain('https://crm.example.com/t/o/test-token');
  expect(html).not.toContain('<script>');
  expect(() => trackedHtml(' ', 'token', 'https://crm.example.com')).toThrow();
});

describe.skipIf(!process.env.LEAD_EMAIL_TEST_DATABASE_URL)("external tracking lifecycle (local database only)", () => {
  it("prepares once, never queues, confirms once, and counts real opens without counting previews/scanners", async () => {
    const url = process.env.LEAD_EMAIL_TEST_DATABASE_URL!;
    expect(["localhost", "127.0.0.1"]).toContain(new URL(url).hostname);
    expect(new URL(url).port).toBe("5433"); // Never use the production tunnel.
    vi.stubEnv("EMAIL_TRACKING_URL", "https://crm.example.com");
    const pool = new Pool({ connectionString: url });
    const database = drizzle(pool, { schema: t });
    const rollback = new Error("rollback fixtures");
    try {
      await database.transaction(async (tx) => {
        const [app] = await tx.insert(t.applications).values({ key: randomUUID(), name: "Tracking test" }).returning();
        const [stage] = await tx.insert(t.pipelineStages).values({ applicationId: app.id, name: "Contacted", order: 1 }).returning();
        const [user] = await tx.insert(t.users).values({ email: randomUUID() + "@example.invalid", name: "Test", passwordHash: "not-a-password" }).returning();
        const [lead] = await tx.insert(t.leads).values({ applicationId: app.id, stageId: stage.id, name: "Test", email: randomUUID() + "@example.invalid" }).returning();
        const args = { requestId: randomUUID(), subject: "Test", html: "<p>Hello</p>" };
        const prepared = await prepareExternalEmail(lead, user.id, args, tx);
        expect(await prepareExternalEmail(lead, user.id, args, tx)).toEqual(prepared);
        await expect(prepareExternalEmail(lead, user.id, { ...args, subject: "Different" }, tx)).rejects.toThrow("requestId");
        let message = (await tx.select().from(t.emailMessages).where(eq(t.emailMessages.id, prepared.trackingId)))[0];
        expect(message.status).toBe("CANCELLED");
        expect(message.sentAt).toBeNull();
        await recordOpen(message.token, "Mozilla/5.0", null, tx);
        expect(await tx.select().from(t.emailEvents).where(eq(t.emailEvents.messageId, message.id))).toHaveLength(0);
        const confirm = { trackingId: message.id, gmailMessageId: randomUUID(), sentAt: new Date().toISOString() };
        await expect(confirmExternalEmail(lead, "wrong-user", confirm, tx)).rejects.toThrow("unavailable");
        await expect(confirmExternalEmail(lead, user.id, { ...confirm, sentAt: new Date(Date.now() + 600_000).toISOString() }, tx)).rejects.toThrow();
        expect((await confirmExternalEmail(lead, user.id, confirm, tx)).alreadyConfirmed).toBe(false);
        expect((await confirmExternalEmail(lead, user.id, confirm, tx)).alreadyConfirmed).toBe(true);
        expect((await prepareExternalEmail(lead, user.id, args, tx)).alreadySent).toBe(true);
        await expect(confirmExternalEmail(lead, user.id, { ...confirm, gmailMessageId: "different" }, tx)).rejects.toThrow("already confirmed");
        await recordOpen(message.token, "Mozilla/5.0", null, tx); // First-minute prefetch.
        await tx.update(t.emailMessages).set({ sentAt: new Date(Date.now() - 120_000) }).where(eq(t.emailMessages.id, message.id));
        await recordOpen(message.token, "Proofpoint scanner", null, tx);
        await recordOpen(message.token, "Mozilla/5.0", null, tx);
        await recordOpen(message.token, "Mozilla/5.0", null, tx);
        message = (await tx.select().from(t.emailMessages).where(eq(t.emailMessages.id, message.id)))[0];
        expect(message.openCount).toBe(2);
        expect(message.status).toBe("SENT");
        const events = await tx.select().from(t.emailEvents).where(eq(t.emailEvents.messageId, message.id));
        expect(events.filter(e => e.type === "SENT")).toHaveLength(1);
        expect(events.filter(e => e.type === "OPEN" && e.machine)).toHaveLength(2);
        expect(events.filter(e => e.type === "OPEN" && !e.machine)).toHaveLength(2);
        const activity = await tx.select().from(t.activities).where(eq(t.activities.leadId, lead.id));
        expect(activity.filter(a => a.type === "email_open")).toHaveLength(1);
        await tx.insert(t.suppressions).values({ email: lead.email, reason: "MANUAL" });
        await expect(prepareExternalEmail(lead, user.id, { ...args, requestId: randomUUID() }, tx)).rejects.toThrow("suppression");
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    } finally { await pool.end(); }
  });
});
