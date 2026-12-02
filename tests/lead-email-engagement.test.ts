import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as t from "../src/db/schema";
import { leadEmailEngagement, leadEmailMatch } from "../src/lib/lead-email-engagement";

// Opt in against a migrated local database. All fixtures are rolled back.
describe.skipIf(!process.env.LEAD_EMAIL_TEST_DATABASE_URL)("lead email engagement", () => {
  it("counts repeat opens, preserves lead/application boundaries, and ignores unsent/test mail", async () => {
    const pool = new Pool({ connectionString: process.env.LEAD_EMAIL_TEST_DATABASE_URL });
    const database = drizzle(pool);
    const rollback = new Error("rollback fixtures");
    try {
      await database.transaction(async (tx) => {
        const [appA, appB] = await tx.insert(t.applications).values([
          { key: randomUUID(), name: "Engagement A" }, { key: randomUUID(), name: "Engagement B" },
        ]).returning();
        const [stageA, stageB] = await tx.insert(t.pipelineStages).values([
          { applicationId: appA.id, name: "Contacted", order: 1 },
          { applicationId: appB.id, name: "Contacted", order: 1 },
        ]).returning();
        const [leadA, leadB, noMail, unopened] = await tx.insert(t.leads).values([
          { applicationId: appA.id, stageId: stageA.id, name: "A", email: "Same@Example.invalid" },
          { applicationId: appB.id, stageId: stageB.id, name: "B", email: "same@example.invalid" },
          { applicationId: appA.id, stageId: stageA.id, name: "None", email: "none@example.invalid" },
          { applicationId: appA.id, stageId: stageA.id, name: "Unopened", email: "unopened@example.invalid" },
        ]).returning();
        const [campaign] = await tx.insert(t.campaigns).values({ applicationId: appA.id, name: "Legacy", fromName: "Test", subjectA: "Test" }).returning();
        const message = (overrides: Partial<typeof t.emailMessages.$inferInsert>) => ({
          kind: "ONE_TO_ONE" as const, toEmail: "same@example.invalid", subject: "Test",
          token: randomUUID(), status: "SENT" as const, sentAt: new Date(), openCount: 0, ...overrides,
        });
        await tx.insert(t.emailMessages).values([
          message({ applicationId: appA.id, leadId: leadA.id, openCount: 3 }),
          message({ campaignId: campaign.id, kind: "CAMPAIGN", openCount: 2 }),
          message({ applicationId: appA.id, kind: "FOLLOW_UP", openCount: 1 }),
          message({ leadId: leadA.id, toEmail: "old-address@example.invalid", openCount: 4 }),
          message({ applicationId: appB.id, leadId: leadB.id, openCount: 90 }),
          message({ applicationId: appA.id, leadId: noMail.id, openCount: 80 }),
          message({ applicationId: appA.id, status: "QUEUED", sentAt: null, openCount: 70 }),
          message({ applicationId: appA.id, kind: "TEST", openCount: 60 }),
          message({ applicationId: appA.id, kind: "SYSTEM", openCount: 50 }),
          message({ applicationId: appA.id, leadId: unopened.id, toEmail: unopened.email }),
        ]);
        const result = await leadEmailEngagement([leadA.id, leadB.id, unopened.id], tx);
        expect(result.get(leadA.id)).toEqual({ sentCount: 4, openCount: 10 });
        expect(result.get(leadB.id)).toEqual({ sentCount: 1, openCount: 90 });
        expect(result.get(unopened.id)).toEqual({ sentCount: 1, openCount: 0 });
        expect(result.has(noMail.id)).toBe(false);
        expect((await leadEmailEngagement([], tx)).size).toBe(0);
        // Detail history includes queued mail but excludes another lead's/app's mail.
        const history = await tx.select().from(t.emailMessages).where(leadEmailMatch(leadA));
        expect(history).toHaveLength(5);
        expect(history.some((m) => m.applicationId === appB.id || m.leadId === noMail.id)).toBe(false);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    } finally {
      await pool.end();
    }
  });
});
