/**
 * GET  /api/v1/reports?hours=12 (or from=&to=): the shift report as JSON.
 * POST /api/v1/reports {"hours": 12, "timeZone": "America/New_York"}: email it to every contact
 * with reports on. A scheduled job calls this with an access key at the end of each shift.
 * Auth: an access key or a signed-in browser.
 */
import { apiJson, readerFor } from "@/lib/backend/reader";
import { siteUrl } from "@/lib/backend/site";
import { loadShiftReport, sendShiftReport } from "@/lib/reports/load";
import { lastHours } from "@/lib/reports/shift";
import { z } from "zod";

const windowQuery = z.union([
  z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }),
  z.object({ hours: z.coerce.number().int().min(1).max(168).default(12) }),
]);

const sendBody = z.object({
  hours: z.number().int().min(1).max(168).default(12),
  timeZone: z
    .string()
    .max(64)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone.")
    .default("UTC"),
});

function windowOf(q: z.infer<typeof windowQuery>) {
  return "from" in q ? { from: q.from, to: q.to } : lastHours(q.hours);
}


export async function GET(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const parsed = windowQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiJson(400, { error: "Give hours (1-168), or from and to as ISO 8601 times." });
  const window = windowOf(parsed.data);
  if (Date.parse(window.from) >= Date.parse(window.to)) return apiJson(400, { error: "from must be before to." });
  return apiJson(200, { report: await loadShiftReport(reader, window) });
}

export async function POST(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const parsed = sendBody.safeParse((await request.json().catch(() => ({}))) ?? {});
  if (!parsed.success) return apiJson(400, { error: "Body: {\"hours\": 1-168, \"timeZone\": \"America/New_York\"}, both optional." });
  const report = await loadShiftReport(reader, lastHours(parsed.data.hours));
  const result = await sendShiftReport(reader, report, siteUrl(request), parsed.data.timeZone);
  return apiJson(result.status === "failed" ? 502 : 200, { ...result, total: report.total, fail: report.fail, review: report.review });
}
