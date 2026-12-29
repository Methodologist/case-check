/**
 * POST /api/ask: a question about the signed-in user's saved checks, answered by Claude on Amazon Bedrock.
 * Body: {"turns": [{"role": "user"|"assistant", "text": "..."}...], "timeZone": "America/New_York"}, ending with
 * the question. Answers {"text": "...", "links": [{"label", "href"}]}.
 *
 * Signed-in users only: each answer reads only that user's checks (row-level security), and every question is
 * billed to the AWS account, so nobody else can spend it. A per-user limit stops a stuck client from looping.
 */
import { z } from "zod";
import { ask, assistantConfigured, MAX_QUESTION_CHARS, MAX_TURNS, safeTimeZone } from "@/lib/assistant/ask";
import { allowQuestion } from "@/lib/assistant/limit";
import { getSignedIn } from "@/lib/backend/server";
import { dbSource } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const body = z.object({
  turns: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(2000) }))
    .min(1)
    .max(MAX_TURNS),
  timeZone: z.string().max(64).optional(),
});

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to ask about your checks." });
  if (!assistantConfigured()) return json(503, { error: "The assistant isn't set up on this site yet." });

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "Send the question as text." });
  const { turns, timeZone } = parsed.data;
  const question = turns.at(-1)!;
  if (question.role !== "user") return json(400, { error: "The last turn must be the question." });
  if (question.text.length > MAX_QUESTION_CHARS) return json(400, { error: `Keep the question under ${MAX_QUESTION_CHARS} characters.` });
  if (!allowQuestion(user.userId)) return json(429, { error: "That's a lot of questions at once. Try again in a few minutes." });

  try {
    const answer = await ask(dbSource(user.db, user.userId), turns, { timeZone: safeTimeZone(timeZone) });
    return json(200, answer);
  } catch (e) {
    console.error("Assistant request failed", e);
    return json(502, { error: "The assistant couldn't answer just now. Try again in a moment." });
  }
}
