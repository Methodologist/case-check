/**
 * Hosted MCP endpoint: https://<site>/api/mcp. Add it to Claude as a custom connector and ask
 * questions about the results from Claude on the web, desktop or phone.
 *
 * Stateless Streamable HTTP: every POST gets a fresh server and transport, nothing is kept between
 * requests, so it suits serverless hosting. Responses are plain JSON (no SSE stream): every tool
 * answers in one step.
 *
 * Open and read-only on purpose: it serves the same results the public dashboard shows, and the
 * tools cannot change anything. If real customer data is ever stored, put sign-in (OAuth) in front.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer } from "@/lib/assistant/mcp";
import { getStore } from "@/lib/results/store";

/** MCP requests here are small; refuse anything bigger before parsing it. */
const MAX_BODY_BYTES = 64 * 1024;

export async function POST(request: Request): Promise<Response> {
  const server = createMcpServer(getStore());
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
