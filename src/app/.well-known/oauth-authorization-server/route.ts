import { issuer, scope } from "@/lib/mcp/auth";

export function GET() {
  return Response.json({
    issuer,
    authorization_endpoint: issuer + "/api/mcp/authorize",
    token_endpoint: issuer + "/api/mcp/token",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [scope],
    authorization_response_iss_parameter_supported: true,
  });
}
