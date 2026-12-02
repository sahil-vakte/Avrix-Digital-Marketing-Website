import { and, eq, inArray, isNotNull, isNull, or, sql, type AnyColumn } from "drizzle-orm";
import { db, t } from "@/db";
import { externalEmails } from "./external-email";

// Reuse the same association for summaries and the lead's email history.
// Legacy campaign messages may only have the application on the campaign.
export function leadEmailMatch(lead: { id: string | AnyColumn; email: string | AnyColumn; applicationId: string | AnyColumn }) {
  const m = t.emailMessages;
  return and(
    inArray(m.kind, ["ONE_TO_ONE", "CAMPAIGN", "FOLLOW_UP"]),
    or(eq(m.leadId, lead.id), and(isNull(m.leadId), sql`nullif(lower(trim(${lead.email})), '') = lower(trim(${m.toEmail}))`)),
    sql`coalesce(${m.applicationId}, (select application_id from campaigns where id = ${m.campaignId}),
      case when ${m.leadId} = ${lead.id} then ${lead.applicationId} end) = ${lead.applicationId}`,
  );
}

export type LeadEmailEngagement = { sentCount: number; openCount: number; externalSentCount?: number };

export async function leadEmailEngagement(leadIds: string[], database: Pick<typeof db, "select"> = db) {
  if (!leadIds.length) return new Map<string, LeadEmailEngagement>();
  const rows = await database.select({
    leadId: t.leads.id,
    sentCount: sql<number>`count(*)::int`,
    openCount: sql<number>`coalesce(sum(${t.emailMessages.openCount}), 0)::int`,
  }).from(t.leads)
    .innerJoin(t.emailMessages, and(leadEmailMatch(t.leads), isNotNull(t.emailMessages.sentAt)))
    .where(inArray(t.leads.id, leadIds)).groupBy(t.leads.id);
  const result = new Map<string, LeadEmailEngagement>(rows.map(({ leadId, ...counts }) => [leadId, counts]));
  const notes = await database.select({ leadId: t.notes.leadId, body: t.notes.body }).from(t.notes)
    .where(and(inArray(t.notes.leadId, leadIds), sql`${t.notes.body} ilike '%Gmail message:%'`));
  const byLead = new Map<string, { body: string }[]>();
  for (const note of notes) {
    const list = byLead.get(note.leadId) ?? [];
    list.push(note);
    byLead.set(note.leadId, list);
  }
  for (const [leadId, leadNotes] of byLead) {
    const externalSentCount = externalEmails(leadNotes).length;
    if (externalSentCount) result.set(leadId, { ...(result.get(leadId) ?? { sentCount: 0, openCount: 0 }), externalSentCount });
  }
  return result;
}
