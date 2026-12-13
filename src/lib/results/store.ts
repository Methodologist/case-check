/**
 * Where results are read from. Pages only talk to this interface, so the sample data can later be
 * swapped for the database (Amplify Gen 3 Postgres) without touching the pages.
 */
import type { CheckKind, CheckResult, Pallet, Sku, Verdict } from "./types";
import { type PalletPattern, PATTERNS } from "./patterns";
import { buildSample, type SampleData } from "./sample";

export interface ResultFilter {
  kind?: CheckKind;
  verdict?: Verdict;
  palletId?: string;
  limit?: number;
}

export interface ResultsStore {
  /** True when the data is generated sample data rather than real captures. */
  readonly isSample: boolean;
  /** Newest first. */
  listResults(filter?: ResultFilter): Promise<CheckResult[]>;
  getResult(id: string): Promise<CheckResult | null>;
  /** Newest first. */
  listPallets(): Promise<Pallet[]>;
  getPallet(id: string): Promise<Pallet | null>;
  getSku(id: string): Promise<Sku | null>;
  getPattern(id: string): Promise<PalletPattern | null>;
}

export function filterResults(results: readonly CheckResult[], f: ResultFilter = {}): CheckResult[] {
  const out = results
    .filter((r) => (!f.kind || r.kind === f.kind) && (!f.verdict || r.verdict === f.verdict) && (!f.palletId || r.palletId === f.palletId))
    .toSorted((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return f.limit ? out.slice(0, f.limit) : out;
}

export function sampleStore(data: SampleData = buildSample()): ResultsStore {
  const byId = new Map(data.results.map((r) => [r.id, r]));
  return {
    isSample: true,
    async listResults(filter) {
      return filterResults(data.results, filter);
    },
    async getResult(id) {
      return byId.get(id) ?? null;
    },
    async listPallets() {
      return data.pallets.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
    },
    async getPallet(id) {
      return data.pallets.find((p) => p.id === id) ?? null;
    },
    async getSku(id) {
      return data.skus.find((s) => s.id === id) ?? null;
    },
    async getPattern(id) {
      return PATTERNS[id] ?? null;
    },
  };
}

let store: ResultsStore | undefined;

/** The store the app uses. Only sample data exists until the backend is connected. */
export function getStore(): ResultsStore {
  store ??= sampleStore();
  return store;
}
