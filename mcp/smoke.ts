/**
 * End-to-end check of the MCP server: starts it over stdio exactly as an MCP client would,
 * lists the tools, calls each one, and fails if any call errors or a tool is not read-only.
 * Run: npm run mcp:check                                   (local stdio server)
 *      npm run mcp:check -- --url http://localhost:3000/api/mcp  (hosted route, e.g. after next start)
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

type Text = { type: string; text?: string };

async function main() {
const urlFlag = process.argv.indexOf("--url");
const url = urlFlag > 0 ? process.argv[urlFlag + 1] : undefined;
const transport = url
  ? new StreamableHTTPClientTransport(new URL(url))
  : new StdioClientTransport({
      command: process.execPath,
      args: ["node_modules/tsx/dist/cli.mjs", "mcp/server.ts"],
      stderr: "ignore",
    });
console.log(`Testing ${url ?? "local stdio server"}`);
const client = new Client({ name: "case-check-smoke", version: "0.1.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(`Tools: ${tools.map((t) => t.name).join(", ")}`);
const notReadOnly = tools.filter((t) => t.annotations?.readOnlyHint !== true);
if (notReadOnly.length) throw new Error(`Not marked read-only: ${notReadOnly.map((t) => t.name).join(", ")}`);

const calls: [string, Record<string, unknown>, boolean][] = [
  ["line_summary", {}, false],
  ["list_checks", { verdict: "fail", limit: 3 }, false],
  ["get_check", { id: "c-1001-001" }, false],
  ["list_pallets", {}, false],
  ["pallet_report", { palletId: "P-1001" }, false],
  ["problems_by_hour", {}, false],
  ["get_check", { id: "no-such-check" }, true],
  ["line_summary", { from: "last night" }, true],
];
let failed = 0;
for (const [name, args, expectError] of calls) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as Text[]).map((c) => c.text ?? "").join("");
  const ok = Boolean(res.isError) === expectError;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${JSON.stringify(args)} -> ${text.replace(/\s+/g, " ").slice(0, 110)}`);
}
await client.close();
if (failed) {
  console.error(`${failed} call(s) did not behave as expected`);
  process.exit(1);
}
console.log("All MCP calls behaved as expected.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
