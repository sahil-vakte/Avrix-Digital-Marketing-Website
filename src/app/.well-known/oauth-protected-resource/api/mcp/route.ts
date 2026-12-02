import { issuer, resource, scope } from "@/lib/mcp/auth";

export function GET() {
  return Response.json({ resource, authorization_servers: [issuer],
    bearer_methods_supported: ["header"], scopes_supported: [scope] });
}
