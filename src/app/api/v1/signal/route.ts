/**
 * GET /api/v1/signal: what the line should do with what the camera just saw, for a PLC, stack
 * light or reject gate to poll. PASS carry on, HOLD a person looks first, REJECT divert it, IDLE
 * nothing saved recently.
 * Query: pallet (id or label: only that pallet's checks), line (a line's name: only checks on its
 * pallets), kind, maxAge (seconds, default 120).
 * Auth: an access key or a signed-in browser.
 * This prototype only reports the signal; wiring it to a real gate is the line's own controls.
 */
import { findPallet } from "@/lib/assistant/tools";
import { apiJson, readerFor } from "@/lib/backend/reader";
import { palletIdsOnLine } from "@/lib/plc/lines";
import { DEFAULT_MAX_AGE_S, lineSignal } from "@/lib/records/export";
import { z } from "zod";

const query = z.object({
  pallet: z.string().trim().min(1).max(100).optional(),
  line: z.string().trim().min(1).max(60).optional(),
  kind: z.enum(["case", "layer", "pallet"]).optional(),
  maxAge: z.coerce.number().int().min(1).max(86_400).default(DEFAULT_MAX_AGE_S),
});

export async function GET(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiJson(400, { error: "Bad query: pallet, line, kind (case|layer|pallet) and maxAge (seconds) are allowed." });
  const q = parsed.data;
  let palletId: string | undefined;
  if (q.pallet) {
    const p = await findPallet(reader.source, q.pallet);
    if (!p) return apiJson(404, { error: `No pallet "${q.pallet}".` });
    palletId = p.id;
  }
  const now = Date.now();
  // Only the last maxAge matters, so ask for just that window.
  let recent = await reader.source.listChecks({ kind: q.kind, palletId, from: new Date(now - q.maxAge * 1000).toISOString() });
  if (q.line) {
    const onLine = palletIdsOnLine(await reader.source.listPallets(), q.line);
    recent = recent.filter((c) => c.palletId !== null && onLine.has(c.palletId));
  }
  return apiJson(200, { ...lineSignal(recent[0] ?? null, now, q.maxAge), at: new Date(now).toISOString() });
}
