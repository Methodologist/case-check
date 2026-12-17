/**
 * Hosted MCP endpoint: https://<site>/api/mcp. Add it to Claude as a custom connector and ask
 * questions about the results from Claude on the web, desktop or phone.
 *
 * Stateless Streamable HTTP: every POST gets a fresh server and transport, nothing is kept between
 * requests, so it suits serverless hosting. Responses are plain JSON (no SSE stream): every tool
 * answers in one step.
 *
 * Read-only either way, and who gets what depends on the key:
 * - `Authorization: Bearer cck_...` (made on the Settings page): the key owner's real saved checks;
 * - no Authorization header: the generated sample shift, so anyone can try the tools;
 * - a wrong or revoked key: 401, never the sample data instead, so a mistake is noticed.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer } from "@/lib/assistant/mcp";
import { bearerKey, checkKey } from "@/lib/backend/keys";
import { dbSource } from "@/lib/records/db-source";
import { sharedSampleSource } from "@/lib/records/sample-source";
import type { LineSource } from "@/lib/records/types";

/** MCP requests here are small; refuse anything bigger before parsing it. */
const MAX_BODY_BYTES = 64 * 1024;

function refused(status: number, message: string): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
    { status, headers: status === 401 ? { "WWW-Authenticate": 'Bearer realm="case-check"' } : {} },
  );
}

/** The data this request may read, or the refusal. */
async function sourceFor(request: Request): Promise<LineSource | Response> {
  if (!request.headers.has("authorization")) return sharedSampleSource();
  const key = bearerKey(request);
  if (!key) return refused(401, "Send an access key as 'Authorization: Bearer cck_...', or no Authorization header for sample data.");
  const checked = await checkKey(key);
  if (!checked.ok) return refused(checked.status, checked.error);
  return dbSource(checked.db, checked.ownerId);
}

export async function POST(request: Request): Promise<Response> {
  const source = await sourceFor(request);
  if (source instanceof Response) return source;
  const server = createMcpServer(source);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (e) {
    console.error("MCP request failed", e);
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null },
      { status: 500 },
    );
  } finally {
    // JSON mode has the full response by now; close so nothing lingers between requests.
    await server.close();
  }
}

/** Stateless: no server-sent event stream to open and no session to end. */
function methodNotAllowed(): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null },
    { status: 405, headers: { Allow: "POST" } },
  );
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
