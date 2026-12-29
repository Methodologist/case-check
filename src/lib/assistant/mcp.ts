/**
 * The case-check MCP server definition, shared by both ways of running it:
 * - hosted: src/app/api/mcp/route.ts (Streamable HTTP), added to Claude as a custom connector;
 * - local: mcp/server.ts (stdio), for development against the sample data.
 *
 * Read-only by design: every tool calls a read function in ./tools, and the LineSource behind them
 * has no write methods. With an access key the hosted route reads the key owner's real saved
 * checks; without one, the generated sample shift.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { LineSource } from "../records/types";
import { INSTRUCTIONS, TOOLS } from "./catalog";

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function ok(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}
function fail(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}
async function run(fn: () => Promise<unknown>, notFound?: string) {
  try {
    const value = await fn();
    return value === null && notFound ? fail(notFound) : ok(value);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** A new MCP server over the given store. Cheap to create: the hosted route makes one per request. */
export function createMcpServer(store: LineSource) {
  const server = new McpServer({ name: "case-check", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  for (const t of TOOLS) {
    server.registerTool(
      t.name,
      { title: t.title, description: t.description, inputSchema: t.input, annotations: readOnly },
      async (args) => run(() => t.run(store, args), t.notFound?.(args)),
    );
  }
  return server;
}
