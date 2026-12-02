export type ExternalEmail = { messageId: string; url: string; subject: string; sentDate: string; from: string; to: string };

// Recognise explicit sent-mail logs created by the Gmail/MCP workflow, not
// arbitrary mentions of email or a lead's Contacted stage.
export function externalEmails(notes: { body: string }[]): ExternalEmail[] {
  const messages = new Map<string, ExternalEmail>();
  for (const { body } of notes) {
    const sent = /^Initial outreach sent (.+?) from (\S+@\S+) to (\S+@\S+)\.\s*$/mi.exec(body);
    const subject = /^Subject:\s*(.+)$/mi.exec(body)?.[1]?.trim();
    const link = /^Gmail message:\s*(https:\/\/\S+)\s*$/mi.exec(body)?.[1];
    if (!sent || !subject || !link) continue;
    try {
      const url = new URL(link);
      const messageId = /^#(?:all|sent)\/([a-zA-Z0-9_-]+)$/.exec(url.hash)?.[1];
      if (url.origin !== "https://mail.google.com" || url.username || url.password || !messageId) continue;
      const from = sent[2].toLowerCase();
      messages.set(`${from}:${messageId}`, { messageId, url: url.href, subject, sentDate: sent[1], from, to: sent[3].toLowerCase() });
    } catch { /* Ignore malformed links. */ }
  }
  return [...messages.values()];
}
