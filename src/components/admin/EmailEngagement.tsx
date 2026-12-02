import type { LeadEmailEngagement } from "@/lib/lead-email-engagement";

export function EmailEngagement({ engagement }: { engagement?: LeadEmailEngagement }) {
  const { sentCount = 0, openCount = 0, externalSentCount = 0 } = engagement ?? {};
  return (
    <span className="inline-flex flex-col gap-0.5 text-xs" title="Recorded opens across emails sent to this lead. Blocked images can hide opens; privacy tools can affect counts.">
      <span className={openCount > 0 ? "font-semibold text-green-700" : "text-ink-500"}>
        {!sentCount ? externalSentCount ? "Sent via Gmail" : "No emails recorded" : openCount > 0 ? `Opened · ${openCount} ${openCount === 1 ? "time" : "times"}` : "No opens recorded"}
      </span>
      {sentCount > 0 && <span className="text-ink-500">{sentCount} {sentCount === 1 ? "email" : "emails"} sent</span>}
      {externalSentCount > 0 && <span className="text-ink-500">{externalSentCount} Gmail {externalSentCount === 1 ? "email" : "emails"} logged · open status unavailable</span>}
    </span>
  );
}
