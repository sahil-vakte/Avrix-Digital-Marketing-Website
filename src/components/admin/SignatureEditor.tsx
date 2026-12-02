"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";

function textHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\r\n?|\n/g, "<br>");
}

export function SignatureEditor({ initialHtml, mailbox }: { initialHtml: string; mailbox?: string }) {
  const visual = useRef<HTMLDivElement>(null);
  const draft = useRef(initialHtml);
  const [source, setSource] = useState(initialHtml);
  const [mode, setMode] = useState<"visual" | "html">("visual");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    if (mode === "visual" && visual.current) visual.current.innerHTML = draft.current;
  }, [mode]);

  function applyHtml(html: string) {
    draft.current = html;
    setSource(html);
    if (visual.current) visual.current.innerHTML = html;
  }

  async function process(value: string, format: "html" | "text", action: "preview" | "save") {
    const response = await fetch("/api/email-signature", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, format, action, mailbox }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || typeof data.html !== "string")
      throw new Error(data.error ?? "The signature could not be processed. Your draft is still here.");
    return data.html as string;
  }

  async function run(callback: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setFeedback(null);
    try { await callback(); }
    catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : "Try again. Your draft is still here." });
    } finally { locked.current = false; setBusy(false); }
  }

  function insert(html: string, range?: Range) {
    const editor = visual.current;
    if (!editor || !range || !editor.contains(range.commonAncestorContainer)) {
      applyHtml(draft.current + html);
      return;
    }
    const content = range.createContextualFragment(html);
    const end = content.lastChild;
    range.deleteContents();
    range.insertNode(content);
    draft.current = editor.innerHTML;
    if (end) {
      editor.focus();
      range.setStartAfter(end);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }

  function paste(event: ClipboardEvent<HTMLDivElement | HTMLTextAreaElement>) {
    event.preventDefault();
    if (locked.current) return;
    const formatted = event.clipboardData.getData("text/html");
    const text = event.clipboardData.getData("text/plain");
    const rawSource = mode === "html" && /^\s*<(?:!doctype|[a-z][\w-]*[\s/>])/i.test(text);
    if (mode === "html" && (!formatted || rawSource)) {
      const field = event.currentTarget as HTMLTextAreaElement;
      const start = field.selectionStart;
      const next = source.slice(0, start) + (rawSource ? text : textHtml(text)) + source.slice(field.selectionEnd);
      setSource(next);
      requestAnimationFrame(() => field.setSelectionRange(start + (rawSource ? text : textHtml(text)).length,
        start + (rawSource ? text : textHtml(text)).length));
      if (!rawSource) setFeedback({ text: "Clipboard formatting was unavailable. Text and line breaks were kept." });
      return;
    }
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
    if (!formatted) {
      insert(textHtml(text), range);
      setFeedback({ text: "Clipboard formatting was unavailable. Text and line breaks were kept." });
      return;
    }
    void run(async () => {
      const html = await process(formatted, "html", "preview");
      if (!html) {
        if (text) {
          if (mode === "html") {
            applyHtml(textHtml(text));
            setMode("visual");
          } else insert(textHtml(text), range);
          setFeedback({ text: "Clipboard formatting was unavailable. Text and line breaks were kept." });
        }
        return;
      }
      if (mode === "html") {
        applyHtml(html);
        setMode("visual");
      } else insert(html, range);
    });
  }

  function save() {
    void run(async () => {
      const cleaned = await process(mode === "html" ? source : draft.current, "html", "save");
      applyHtml(cleaned);
      setFeedback({ text: cleaned ? "Signature saved." : "Signature cleared." });
    });
  }

  return <div className="space-y-3">
    <p className="text-sm text-ink-500">Paste a formatted signature from a Gmail or Outlook draft.</p>
    <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => {
      if (mode === "visual") { setSource(draft.current); setMode("html"); }
      else void run(async () => { applyHtml(await process(source, "html", "preview")); setMode("visual"); });
    }}>{mode === "visual" ? "Edit HTML" : "Visual preview"}</button>
    {mode === "visual"
      ? <div ref={visual} role="textbox" aria-label="Email signature visual editor" aria-multiline="true"
          aria-busy={busy} contentEditable={!busy} suppressContentEditableWarning className="input"
          style={{ minHeight: 136, overflow: "auto" }}
          onInput={(event) => { draft.current = event.currentTarget.innerHTML; setFeedback(null); }}
          onPaste={paste} onDrop={(event) => event.preventDefault()}
          onClick={(event) => { if ((event.target as HTMLElement).closest?.("a")) event.preventDefault(); }} />
      : <textarea className="input font-mono" rows={9} aria-label="Email signature HTML" value={source}
          readOnly={busy} onPaste={paste} onChange={(event) => { setSource(event.target.value); setFeedback(null); }} />}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={save}>Save signature</button>
      <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => {
        applyHtml("");
        setFeedback({ text: "Signature removed from this draft. Save to clear it from outgoing email." });
      }}>Clear signature</button>
      {busy && <span role="status" className="text-sm">Working…</span>}
    </div>
    {feedback && <p role={feedback.error ? "alert" : "status"} className="text-sm">{feedback.text}</p>}
  </div>;
}
