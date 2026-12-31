import { NextRequest } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db, pendingSubmissions } from "@/lib/db";
import { rateLimit, assertSameOrigin } from "@/lib/rate-limit";
import { blockedUrlReason } from "@/lib/safe-fetch";

export const runtime = "nodejs";

/* Source-suggestion submissions. Distinct from /api/submit (which
   submits a single event draft). A source is a whole calendar / feed
   the admin would register in the sources table. The pending row
   carries `type: "source"` in its payload so /admin/review can route
   it differently. */
export async function POST(request: NextRequest) {
  const origin = assertSameOrigin(request);
  if (!origin.ok) {
    return Response.json({ ok: false, error: origin.reason }, { status: 403 });
  }
  /* Tighter than /api/extract because each call
     writes a row. 3 in burst, sustained 1 per 5 sec. */
  const rl = rateLimit(request, "submit-source", {
    capacity: 3,
    refillPerSec: 0.2,
  });
  if (!rl.ok) {
    return Response.json(
      { ok: false, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: { url?: unknown; note?: unknown; submitterName?: unknown; submitterEmail?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
  if (!rawUrl) {
    return Response.json({ ok: false, error: "URL required" }, { status: 400 });
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return Response.json({ ok: false, error: "Not a valid URL" }, { status: 400 });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return Response.json({ ok: false, error: "Only http/https URLs" }, { status: 400 });
  }
  /* SSRF defense-in-depth: reject internal/private targets at submission
     so they never reach the review queue (and a submitter gets a clear
     error). safeFetchHtml still re-checks at scrape time. */
  const blocked = blockedUrlReason(rawUrl);
  if (blocked) {
    return Response.json({ ok: false, error: blocked }, { status: 400 });
  }

  const note = typeof body.note === "string" ? body.note.slice(0, 500).trim() : "";
  const submitterName =
    typeof body.submitterName === "string" ? body.submitterName.slice(0, 100).trim() : null;
  const submitterEmail =
    typeof body.submitterEmail === "string" ? body.submitterEmail.slice(0, 200).trim() : null;

  /* Dedup: if this URL is already in the queue, return the existing
     row id silently. A bot loop can't grow the queue past one entry
     per unique URL, and an honest user retrying after a network
     blip doesn't get a duplicate review item. */
  const existing = await db
    .select({ id: pendingSubmissions.id })
    .from(pendingSubmissions)
    .where(
      and(
        eq(pendingSubmissions.status, "pending"),
        sql`${pendingSubmissions.payload}->>'url' = ${rawUrl}`,
      ),
    )
    .limit(1);
  if (existing[0]) {
    return Response.json({ ok: true, id: existing[0].id, deduped: true });
  }

  const payload = {
    /* Discriminator so admin/review can split sources from events. */
    type: "source" as const,
    url: rawUrl,
    note,
    /* Synthetic title so the admin/review row renders meaningfully
       instead of "(untitled draft)". */
    title: `Source suggestion: ${url.hostname}`,
  };

  const [row] = await db
    .insert(pendingSubmissions)
    .values({
      payload,
      submitterEmail,
      submitterName,
    })
    .returning({ id: pendingSubmissions.id });

  // The moderator receives pending submissions in the Monday digest.
  return Response.json({ ok: true, id: row?.id ?? null });
}
