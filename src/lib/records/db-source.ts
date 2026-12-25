/**
 * Real saved checks and pallets, read from the database, in the common shape.
 *
 * Two ways in:
 * - as a signed-in user (their own client): row-level security limits the rows to theirs;
 * - as the server's admin role for an access key (keys.ts): that role bypasses row-level security,
 *   so `ownerId` is required and every query here filters on it. Never call it without one.
 */
import type { BackendClient } from "@aws-amplifygen3/backend-client-js";
import { pictureVersion } from "../checks/saved";
import type { CheckKind, Finding, Verdict } from "../results/types";
import type { CheckFilter, Flow, LineCheck, LinePallet, LineSource } from "./types";

/** Most checks one question reads; a shift of photos is far fewer. */
export const MAX_ROWS = 5000;

export const CHECK_COLUMNS =
  "id, captured_at, kind, layer, verdict, summary, cases_found, findings, details, photo_key, overlay_key, pallet_id";
export const PALLET_COLUMNS = "id, created_at, label, flow, pattern_id, layers_planned, cases_wide, cases_deep, case_length_mm, case_width_mm, case_height_mm, closed_at, archived_at, session_id";

export interface CheckRecordRow {
  id: string;
  captured_at: string;
  kind: CheckKind;
  layer: number | null;
  verdict: Verdict;
  summary: string;
  cases_found: number;
  findings: Finding[];
  details: Record<string, unknown> | null;
  photo_key: string | null;
  overlay_key: string | null;
  pallet_id: string | null;
}

export interface PalletRow {
  id: string;
  created_at: string;
  label: string;
  flow: Flow;
  pattern_id: string | null;
  layers_planned: number | null;
  cases_wide: number | null;
  cases_deep: number | null;
  case_length_mm?: number | null;
  case_width_mm?: number | null;
  case_height_mm?: number | null;
  closed_at: string | null;
  archived_at: string | null;
  session_id: string | null;
}

export const toLineCheck = (r: CheckRecordRow): LineCheck => ({
  id: r.id,
  kind: r.kind,
  verdict: r.verdict,
  capturedAt: new Date(r.captured_at).toISOString(),
  palletId: r.pallet_id,
  layer: r.layer,
  summary: r.summary,
  findings: r.findings ?? [],
  casesFound: r.cases_found,
  hasPhoto: r.photo_key !== null,
  hasOverlay: r.overlay_key !== null,
  overlayVersion: r.overlay_key ? pictureVersion(r.overlay_key) : null,
  sample: false,
  details: r.details ?? {},
});

export const toLinePallet = (r: PalletRow): LinePallet => ({
  id: r.id,
  label: r.label,
  flow: r.flow,
  patternId: r.pattern_id,
  layersPlanned: r.layers_planned,
  size: r.cases_wide && r.cases_deep ? { wide: r.cases_wide, deep: r.cases_deep } : null,
  caseSize: r.case_length_mm && r.case_width_mm && r.case_height_mm ? { lengthMm: r.case_length_mm, widthMm: r.case_width_mm, heightMm: r.case_height_mm } : null,
  startedAt: new Date(r.created_at).toISOString(),
  finishedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
  archivedAt: r.archived_at ? new Date(r.archived_at).toISOString() : null,
  sessionId: r.session_id,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

export function dbSource(db: BackendClient, ownerId?: string): LineSource {
  // Every query starts here, so reading as the admin role is always limited to the owner's rows.
  const checks = () => {
    const q = db.from("checks").select(CHECK_COLUMNS);
    return ownerId ? q.eq("owner_id", ownerId) : q;
  };
  const pallets = () => {
    const q = db.from("pallets").select(PALLET_COLUMNS);
    return ownerId ? q.eq("owner_id", ownerId) : q;
  };

  return {
    isSample: false,
    async listChecks(f: CheckFilter = {}) {
      if (f.palletId && !isUuid(f.palletId)) return [];
      let q = checks();
      if (f.kind) q = q.eq("kind", f.kind);
      if (f.verdict) q = q.eq("verdict", f.verdict);
      if (f.palletId) q = q.eq("pallet_id", f.palletId);
      if (f.from) q = q.gte("captured_at", f.from);
      if (f.to) q = q.lt("captured_at", f.to);
      const { data, error } = await q.order("captured_at", { ascending: false }).limit(MAX_ROWS);
      if (error) throw new Error(`Couldn't read the checks: ${error.message}`);
      return ((data ?? []) as unknown as CheckRecordRow[]).map(toLineCheck);
    },
    async getCheck(id) {
      if (!isUuid(id)) return null;
      const { data, error } = await checks().eq("id", id).maybeSingle();
      if (error) throw new Error(`Couldn't read the check: ${error.message}`);
      return data ? toLineCheck(data as unknown as CheckRecordRow) : null;
    },
    async listPallets() {
      const { data, error } = await pallets()
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS);
      if (error) throw new Error(`Couldn't read the pallets: ${error.message}`);
      return ((data ?? []) as unknown as PalletRow[]).map(toLinePallet);
    },
    async getPallet(id) {
      if (!isUuid(id)) return null;
      const { data, error } = await pallets().eq("id", id).maybeSingle();
      if (error) throw new Error(`Couldn't read the pallet: ${error.message}`);
      return data ? toLinePallet(data as unknown as PalletRow) : null;
    },
  };
}
