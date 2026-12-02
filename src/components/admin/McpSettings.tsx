"use client";

import { useState } from "react";

type Credential = { clientId: string; clientSecret: string; resource: string; redirectUri: string | null; tokenUrl: string };

export function McpSettings({ userId }: { userId: string }) {
  const [provider, setProvider] = useState("chatgpt");
  const [credentials, setCredentials] = useState<Credential | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function issue() {
    setBusy(true);
    setError("");
    setCredentials(null);
    try {
      const response = await fetch("/api/mcp/connections", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, provider }),
      });
      const data = await response.json();
      if (response.ok) setCredentials(data);
      else setError(data.error ?? "Could not issue credentials.");
    } catch {
      setError("Could not issue credentials. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="rounded border border-gray-200 p-3">
    <summary className="cursor-pointer font-medium">MCP settings</summary>
    <div className="mt-2 space-y-2">
      <p className="text-xs">Creating credentials again replaces the existing connection for that provider.</p>
      <label className="block"><span className="label">Connection type</span>
        <select className="input" value={provider} disabled={busy} onChange={(event) => {
          setProvider(event.target.value);
          setCredentials(null);
        }}>
          <option value="chatgpt">ChatGPT</option><option value="claude">Claude</option><option value="secret">Secret key</option>
        </select>
      </label>
      <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={issue}>Issue credentials</button>
      {error && <p role="alert">{error}</p>}
      {credentials && <div aria-live="polite" className="space-y-2">
        <p className="text-xs">Copy the secret now. It is shown once.</p>
        <label className="block">MCP server URL<input className="input" readOnly value={credentials.resource} /></label>
        <label className="block">Client ID<input className="input" readOnly value={credentials.clientId} /></label>
        <label className="block">Client secret<input className="input" readOnly value={credentials.clientSecret} /></label>
        {credentials.redirectUri
          ? <label className="block">OAuth callback<input className="input" readOnly value={credentials.redirectUri} /></label>
          : <><label className="block">Token URL<input className="input" readOnly value={credentials.tokenUrl} /></label>
            <p className="text-xs">Use the client credentials grant to obtain a bearer token.</p></>}
        <button type="button" className="btn-ghost btn-sm" onClick={() => setCredentials(null)}>Hide credentials</button>
      </div>}
    </div>
  </details>;
}
