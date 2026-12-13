/**
 * Local MCP server over stdio, for development: Claude Code (via .mcp.json) or Claude Desktop starts
 * it and talks to it over stdin/stdout. The hosted version is src/app/api/mcp/route.ts; both share
 * the tool definitions in src/lib/assistant/mcp.ts.
 *
 * Run: npm run mcp (an MCP client starts it; it waits silently on stdin).
 * Never print to stdout here: stdout carries the MCP protocol. Use console.error for logs.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "../src/lib/assistant/mcp";
import { getStore } from "../src/lib/results/store";

async function main() {
  await createMcpServer(getStore()).connect(new StdioServerTransport());
  console.error("case-check MCP server running (read-only, stdio).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
