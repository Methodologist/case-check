/**
 * The in-app assistant: one question (with the last few turns for follow-ups) answered by Claude on
 * Amazon Bedrock, using the read-only tools in ./catalog over the asker's own saved checks.
 *
 * Server-side only: it reads BEDROCK_REGION and BEDROCK_MODEL_ID, which the Amplify Gen 3 Bedrock
 * integration sets, and calls Bedrock with the app's own AWS credentials (no key in the code).
 *
 * The SDK stays below 1.0: later releases send API version 2026-10-21, which Bedrock accepts only for
 * Claude 4.7 and later models, and this app uses Claude Sonnet 4.6 (the newest Claude its AWS
 * account can call).
 */
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { LineSource } from "../records/types";
import { INSTRUCTIONS, TOOLS } from "./catalog";

/** A turn of the conversation as the browser keeps it: plain text only. */
export interface Turn {
  role: "user" | "assistant";
  text: string;
}

/** A page the answer drew on, so the asker can check it. */
export interface AnswerLink {
  label: string;
  href: string;
}

export interface Answer {
  text: string;
  links: AnswerLink[];
}

export const MAX_QUESTION_CHARS = 500;
export const MAX_TURNS = 8;
/** Tool rounds per question: enough for "summary, then the pallet, then one check", and a ceiling on cost. */
const MAX_TOOL_ROUNDS = 6;

const VOICE = `You answer questions about this camera inspection app's saved checks, inside the app. Your answer is read
aloud and shown as text, often on a phone at the line.
- Answer in one to three short spoken sentences: plain words, no markdown, lists, tables or emoji.
- Never read out ids or ISO timestamps. Name pallets by their label, say times in the asker's time zone in
  a natural way ("at 4:55 this afternoon", "yesterday evening").
- Use the tools for every number you give. If the data can't answer the question, say so in one sentence
  and suggest what you can answer instead.
- If a question isn't about the line's checks, pallets or results, say briefly that you only answer
  questions about this app's inspection data.`;

/** Configured when the Bedrock integration is connected to this environment. */
export function assistantConfigured(): boolean {
  return Boolean(process.env.BEDROCK_REGION && (process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID));
}

let client: AnthropicBedrock | null = null;
function bedrock(): AnthropicBedrock {
  // No keys passed: the SDK uses the AWS credential chain, which on Amplify is the app's own role.
  client ??= new AnthropicBedrock({ awsRegion: process.env.BEDROCK_REGION });
  return client;
}

/** The asker's time zone if it is a real IANA zone, else UTC. */
export function safeTimeZone(zone: unknown): string {
  if (typeof zone !== "string" || zone.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

/** Links to the pallets and checks a tool result names, in the order the tools returned them. */
export function linksFrom(toolName: string, result: unknown, base: string): AnswerLink[] {
  if (!result || typeof result !== "object") return [];
  const r = result as { pallet?: { id?: string; label?: string }; check?: { id?: string; kind?: string; layer?: number | null; pallet?: { label?: string } | null } };
  if (toolName === "pallet_report" && r.pallet?.id) {
    return [{ label: `Pallet ${r.pallet.label ?? ""}`.trim(), href: `${base}/pallets/${r.pallet.id}` }];
  }
  if (toolName === "get_check" && r.check?.id) {
    const what = r.check.kind === "layer" && r.check.layer ? `Layer ${r.check.layer} check` : `${r.check.kind ?? "Check"} check`;
    const on = r.check.pallet?.label ? ` on ${r.check.pallet.label}` : "";
    return [{ label: `${what[0].toUpperCase()}${what.slice(1)}${on}`, href: `${base}/checks/${r.check.id}` }];
  }
  return [];
}

/**
 * Answers the last user turn. `turns` must end with the question; earlier turns give context for
 * follow-ups ("and the one before?"). Throws on a Bedrock failure; the route turns that into a reply.
 */
export async function ask(
  store: LineSource,
  turns: readonly Turn[],
  opts: { timeZone: string; now?: Date; linkBase?: string },
): Promise<Answer> {
  const now = opts.now ?? new Date();
  const links: AnswerLink[] = [];
  const tools = TOOLS.map((t) =>
    betaZodTool({
      name: t.name,
      description: t.description,
      inputSchema: z.object(t.input),
      run: async (args) => {
        const value = await t.run(store, args);
        if (value === null) throw new Error(t.notFound?.(args) ?? "Nothing found.");
        for (const l of linksFrom(t.name, value, opts.linkBase ?? "")) if (!links.some((k) => k.href === l.href)) links.push(l);
        return JSON.stringify(value);
      },
    }),
  );

  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.text }));
  const final = await bedrock().beta.messages.toolRunner({
    model: (process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID)!,
    max_tokens: 2000,
    max_iterations: MAX_TOOL_ROUNDS,
    // Stable text first, the clock last, so the instructions read the same on every request.
    system: `${INSTRUCTIONS}\n\n${VOICE}\n\nNow: ${now.toISOString()} (UTC). The asker's time zone: ${opts.timeZone}.`,
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    tools,
    messages,
  });

  if (final.stop_reason === "refusal") return { text: "I can't answer that one.", links: [] };
  const text = final.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join(" ")
    .trim();
  return { text: text || "I couldn't find an answer to that.", links: links.slice(0, 4) };
}
