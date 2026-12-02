import Link from "next/link";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { cleanSignature, signatureHtml } from "@/lib/email-signature";
import { configuredMailboxes } from "@/lib/signature-store";
import { Card, PageHeader } from "@/components/admin/ui";
import { SignatureEditor } from "@/components/admin/SignatureEditor";

export const metadata = { title: "Mailbox signatures" };

export default async function MailboxSignatures() {
  await requireUser({ admin: true });
  const [mailboxes, signatures] = await Promise.all([configuredMailboxes(), db.select().from(t.mailboxSignatures)]);
  const byAddress = new Map(signatures.map(({ address, signature }) => [address, signature]));
  return <div className="max-w-4xl space-y-4">
    <PageHeader title="Mailbox signatures" sub="Set a signature for each company sending address."
      actions={<Link href="/admin/settings" className="btn-ghost">Back to settings</Link>} />
    {mailboxes.map((mailbox) => <Card key={mailbox} title={mailbox}>
      <SignatureEditor mailbox={mailbox} initialHtml={cleanSignature(signatureHtml(byAddress.get(mailbox)), "html")} />
    </Card>)}
    {!mailboxes.length && <p>No sending mailboxes are configured.</p>}
  </div>;
}
