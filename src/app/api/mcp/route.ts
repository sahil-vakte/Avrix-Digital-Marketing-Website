import { z } from "zod";
import { issuer, mcpUser, metadata, scope } from "@/lib/mcp/auth";
import { zodToJsonSchema } from "@/lib/mcp/schema";
import { availableTools, ToolError, toolContext } from "@/lib/mcp/tools";
import { rateLimit } from "@/lib/rate-limit";
import { ExternalTrackingError } from "@/lib/external-tracking";

const request = z.object({
  id: z.union([z.string(), z.number().int()]).optional(),
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  params: z.object({}).passthrough().optional(),
});
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26"];

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && origin !== issuer) return new Response(null, { status: 403 });
  const user = await mcpUser(req);
  if (!user) return new Response(null, { status: 401, headers: {
    "WWW-Authenticate": 'Bearer resource_metadata="' + metadata + '", scope="' + scope + '"',
    "Cache-Control": "no-store",
  } });
  if (!rateLimit("mcp-call:" + user.id, 120, 60_000)) return new Response(null, { status: 429 });
  const text = await req.text();
  if (text.length > 64_000) return new Response(null, { status: 413 });
  const respond = (body: object, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "no-store" },
  });
  let body: unknown;
  try { body = JSON.parse(text); } catch {
    return respond({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } }, 400);
  }
  const parsed = request.safeParse(body);
  if (!parsed.success)
    return respond({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }, 400);
  const { id, method, params } = parsed.data;
  if (id === undefined) return new Response(null, { status: 202 });
  const success = (result: unknown) => respond({ jsonrpc: "2.0", id, result });
  const failure = (code: number, message: string) => respond({ jsonrpc: "2.0", id, error: { code, message } });
  if (method === "initialize") {
    const version = params?.protocolVersion;
    return success({ protocolVersion: typeof version === "string" && protocols.includes(version) ? version : protocols[0],
      capabilities: { tools: {} }, serverInfo: { name: "AVRIX CRM", version: "1.0.0" } });
  }
  if (method === "ping") return success({});
  const tools = availableTools(user);
  if (method === "tools/list") return success({ tools: tools.map((tool) => ({
    name: tool.name, description: tool.description, inputSchema: zodToJsonSchema(tool.input),
    annotations: { readOnlyHint: !tool.write, destructiveHint: false, openWorldHint: !!tool.write },
  })) });
  if (method !== "tools/call") return failure(-32601, "Method not found");
  const selected = tools.find((tool) => tool.name === params?.name);
  if (!selected) return failure(-32602, "Tool unavailable");
  const toolError = (text: string) => success({ isError: true, content: [{ type: "text", text }] });
  try {
    const result = await selected.run(await toolContext(user), params?.arguments ?? {});
    const output = JSON.stringify(result);
    if (output.length > 180_000) return toolError("Result exceeds the response limit. Request fewer records.");
    return success({ content: [{ type: "text", text: output }] });
  } catch (error) {
    if (error instanceof z.ZodError)
      return toolError(error.issues.map((issue) => issue.path.join(".") + " " + issue.message).join("\n"));
    if (error instanceof ToolError || error instanceof ExternalTrackingError) return toolError(error.message);
    console.error("MCP tool failed", selected.name, error instanceof Error ? error.name : "unknown");
    return toolError("The CRM could not complete this request.");
  }
}
