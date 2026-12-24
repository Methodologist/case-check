/**
 * GET /api/v1/lines: each line's PLC profile (protocol, address, tag map, result codes), for a
 * bridge program that would carry /api/v1/signal to a real controller. Read-only.
 * Query: line (one line by name). Auth: an access key or a signed-in browser.
 */
import { apiJson, readerFor } from "@/lib/backend/reader";
import { LINE_PROFILE_COLUMNS, type LineProfile, sameLine, toLineProfile } from "@/lib/plc/profile";

export async function GET(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const only = new URL(request.url).searchParams.get("line")?.slice(0, 60) ?? null;
  // With a key the client skips row-level security, so the owner filter keeps it to its owner's lines.
  let q = reader.db.from("line_profiles").select(LINE_PROFILE_COLUMNS);
  if (reader.ownerId) q = q.eq("owner_id", reader.ownerId);
  const { data, error } = await q.order("line").limit(100);
  if (error) return apiJson(502, { error: "The lines couldn't be read." });
  const lines = (data ?? []).map(toLineProfile).filter((l): l is LineProfile => l !== null && (!only || sameLine(l.line, only)));
  if (only && lines.length === 0) return apiJson(404, { error: `No profile for line "${only}".` });
  return apiJson(200, { lines });
}
