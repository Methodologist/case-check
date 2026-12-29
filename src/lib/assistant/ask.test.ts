import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleSource } from "../records/sample-source";
import { buildSample } from "../results/sample";

/** What the fake Bedrock client was asked, and the tool calls it makes, like Claude would. */
const fake = vi.hoisted(() => ({
  params: null as null | Record<string, unknown>,
  calls: [] as { name: string; input: Record<string, unknown> }[],
  results: [] as string[],
  errors: [] as string[],
}));

vi.mock("@anthropic-ai/bedrock-sdk", () => ({
  AnthropicBedrock: class {
    beta = {
      messages: {
        toolRunner: async (params: { tools: { name: string; run: (input: unknown) => Promise<string> }[] } & Record<string, unknown>) => {
          fake.params = params;
          for (const call of fake.calls) {
            const tool = params.tools.find((t) => t.name === call.name)!;
            try {
              fake.results.push(await tool.run(call.input));
            } catch (e) {
              fake.errors.push((e as Error).message);
            }
          }
          return { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Two pallets need review." }] };
        },
      },
    };
  },
}));

const { ask, linksFrom, safeTimeZone, assistantConfigured } = await import("./ask");
const { allowQuestion } = await import("./limit");

const data = buildSample();
const store = sampleSource(data);

beforeEach(() => {
  vi.stubEnv("BEDROCK_REGION", "us-east-2");
  vi.stubEnv("BEDROCK_MODEL_ID", "us.anthropic.claude-sonnet-4-6");
  fake.params = null;
  fake.calls = [];
  fake.results = [];
  fake.errors = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("ask", () => {
  it("runs the shared tools over the asker's store and returns the answer text with links to what it read", async () => {
    const pallet = (await store.listPallets())[0];
    const check = (await store.listChecks())[0];
    fake.calls = [
      { name: "line_summary", input: {} },
      { name: "pallet_report", input: { pallet: pallet.label } },
      { name: "get_check", input: { id: check.id } },
    ];
    const answer = await ask(store, [{ role: "user", text: "Which pallets need review?" }], { timeZone: "America/New_York", now: new Date("2026-12-29T12:00:00Z") });

    expect(answer.text).toBe("Two pallets need review.");
    expect(answer.links.map((l) => l.href)).toEqual([`/pallets/${pallet.id}`, `/checks/${check.id}`]);
    expect(answer.links[0].label).toBe(`Pallet ${pallet.label}`);
    expect(JSON.parse(fake.results[0])).toMatchObject({ sample: true });
    expect(fake.errors).toEqual([]);
  });

  it("asks the configured model with the six read-only tools, a cost ceiling and the asker's clock", async () => {
    await ask(store, [{ role: "user", text: "How did the line run last night?" }], { timeZone: "Europe/Berlin", now: new Date("2026-12-29T12:00:00Z") });
    const p = fake.params as { model: string; max_tokens: number; max_iterations: number; system: string; tools: { name: string }[] };
    expect(p.model).toBe("us.anthropic.claude-sonnet-4-6");
    expect(p.max_tokens).toBeLessThanOrEqual(4000);
    expect(p.max_iterations).toBeGreaterThan(0);
    expect(p.tools.map((t) => t.name).toSorted()).toEqual(["get_check", "line_summary", "list_checks", "list_pallets", "pallet_report", "problems_by_hour"]);
    expect(p.system).toContain("2026-12-29T12:00:00.000Z");
    expect(p.system).toContain("Europe/Berlin");
    // The clock goes last, so the instructions before it read the same on every request.
    expect(p.system.trimEnd().endsWith("Europe/Berlin.")).toBe(true);
  });

  it("tells the model when a pallet or check doesn't exist, instead of an empty answer", async () => {
    fake.calls = [{ name: "pallet_report", input: { pallet: "NO-SUCH" } }];
    const answer = await ask(store, [{ role: "user", text: "How is NO-SUCH?" }], { timeZone: "UTC" });
    expect(fake.errors[0]).toContain('No pallet "NO-SUCH"');
    expect(answer.links).toEqual([]);
  });

  it("is configured only when the Bedrock integration's variables are set", () => {
    expect(assistantConfigured()).toBe(true);
    vi.stubEnv("BEDROCK_MODEL_ID", "");
    vi.stubEnv("AI_MODEL_ID", "");
    expect(assistantConfigured()).toBe(false);
  });
});

describe("linksFrom", () => {
  it("names a layer check by its layer and pallet", () => {
    const links = linksFrom("get_check", { check: { id: "c1", kind: "layer", layer: 3, pallet: { label: "P-7" } } }, "");
    expect(links).toEqual([{ label: "Layer 3 check on P-7", href: "/checks/c1" }]);
  });
  it("gives nothing for summaries and lists", () => {
    expect(linksFrom("line_summary", { total: 4 }, "")).toEqual([]);
    expect(linksFrom("list_pallets", { pallets: [] }, "")).toEqual([]);
  });
});

describe("safeTimeZone", () => {
  it("keeps real zones and falls back to UTC for anything else", () => {
    expect(safeTimeZone("America/Chicago")).toBe("America/Chicago");
    expect(safeTimeZone("Not/AZone")).toBe("UTC");
    expect(safeTimeZone(42)).toBe("UTC");
    expect(safeTimeZone("x".repeat(100))).toBe("UTC");
  });
});

describe("allowQuestion", () => {
  it("allows 20 questions per user in 10 minutes, then waits for the window to move on", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 20; i++) expect(allowQuestion("user-a", t0 + i)).toBe(true);
    expect(allowQuestion("user-a", t0 + 100)).toBe(false);
    expect(allowQuestion("user-b", t0 + 100)).toBe(true);
    expect(allowQuestion("user-a", t0 + 10 * 60 * 1000 + 50)).toBe(true);
  });
});
