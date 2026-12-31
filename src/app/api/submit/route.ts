import { NextRequest } from "next/server";
import { db, pendingSubmissions } from "@/lib/db";
import { submissionPayloadSchema } from "@/lib/submission-payload";
import { rateLimit, assertSameOrigin } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const origin = assertSameOrigin(request);
  if (!origin.ok) {
    return Response.json({ ok: false, error: origin.reason }, { status: 403 });
  }
  const rl = rateLimit(request, "submit", { capacity: 3, refillPerSec: 0.2 });
  if (!rl.ok) {
    return Response.json(
      { ok: false, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = submissionPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const payload = parsed.data;
  const [row] = await db
    .insert(pendingSubmissions)
    .values({
      payload,
      submitterEmail: payload.submitterEmail,
      submitterName: payload.submitterName,
      status: "pending",
    })
    .returning({ id: pendingSubmissions.id });

  // The moderator receives pending submissions in the Monday digest.
  return Response.json({ ok: true, id: row.id });
}
