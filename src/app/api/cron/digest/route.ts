import { weeklyOnly, summarizeAdmin } from "@/lib/weekly-admin";
import { fetchQueueSnapshot } from "@/lib/queue-digest";
import { currentAlerts } from "@/lib/current-alerts";
import { NextRequest } from "next/server";
import { and, isNull, isNotNull, eq } from "drizzle-orm";
import { db, emailSubscriptions, adminSettings } from "@/lib/db";
import { queryEvents } from "@/lib/queries";
import { parseFilters, type FilterState } from "@/lib/filters";
import { createSubscriptionToken } from "@/lib/subscription-token";
import { sendEmail } from "@/lib/email";
import { buildDigest, describeFilters } from "@/lib/digest";
import { absoluteUrl } from "@/lib/seo";

export const runtime = "nodejs";
export const maxDuration = 300;

function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return false;
  return timingSafeEqualStrings(header.slice(7), secret);
}

/* Start of this ISO week (Monday 00:00 UTC). Idempotency anchor for
   the digest: if a subscriber's lastSentAt is >= this, they already
   got this week's send. A 24h guard wasn't enough - manually retrying
   on Tuesday after a Monday timeout would have resent the same week
   to everyone who succeeded on Monday. */
function thisWeekAnchorUTC(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay();                     // 0=Sun .. 6=Sat
  const offsetToMonday = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + offsetToMonday);
  return d;
}

function baseFilters(weekStart: Date, weekEnd: Date): FilterState {
  return {
    q: "",
    regions: [],
    cities: [],
    tags: [],
    sources: [],
    groups: [],
    types: [],
    from: weekStart.toISOString(),
    to: weekEnd.toISOString(),
    showOnline: false,
  };
}

/* Merge the subscriber's saved feed_query on top of the base window so
   their preferred slice (regions, tags, etc.) is respected without
   them needing to also encode date bounds. */
function filtersForSub(weekStart: Date, weekEnd: Date, feedQuery: string | null): FilterState {
  const base = baseFilters(weekStart, weekEnd);
  if (!feedQuery) return base;
  const parsed = parseFilters(new URLSearchParams(feedQuery));
  /* Only copy the slice fields we trust. q/from/to are deliberately
     NOT propagated - they're stored as raw strings and would otherwise
     reach queryEvents (where q drives an unbounded ILIKE over the
     event corpus). The base window owns from/to. */
  return {
    ...base,
    regions: parsed.regions,
    cities: parsed.cities,
    tags: parsed.tags,
    sources: parsed.sources,
    groups: parsed.groups,
    types: parsed.types,
    showOnline: parsed.showOnline,
  };
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) return new Response("Unauthorized", { status: 401 });

  /* Week window: today (digest-day) → today + 7. The cron is scheduled
     for Monday morning MT but the window is "next 7 days" rather than
     calendar week so the email is useful whatever day it lands. */
  const weekStart = new Date();
  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000);

  /* Skip people who unsubscribed or never verified. lastSentAt guard
     prevents accidental duplicate sends within the same 24h - useful
     when a cron is manually retried after a Vercel timeout. */
  const subs = await db
    .select()
    .from(emailSubscriptions)
    .where(
      and(
        isNotNull(emailSubscriptions.verifiedAt),
        isNull(emailSubscriptions.unsubscribedAt),
      ),
    );

  const now = new Date();
  const weekAnchor = thisWeekAnchorUTC(now);
  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";

  /* One query per subscriber so each gets the events that match their
     own filter slice. For 50 subs that's 50 lightweight queries; well
     under the 300s timeout. If we ever scale past a few thousand subs
     this becomes a group-by-feedQuery cache.

     Each iteration is wrapped in its own try/catch so a single broken
     feed_query (or transient Neon hiccup) doesn't take down the rest
     of the week's run. We log the offending sub.id and count it as
     `failed`; the next cron tick will pick it up again. */
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const sub of subs) {
    if (sub.lastSentAt && new Date(sub.lastSentAt).getTime() >= weekAnchor.getTime()) {
      skipped++;
      continue;
    }
    try {
      const filters = filtersForSub(weekStart, weekEnd, sub.feedQuery);
      const events = await queryEvents(filters, 200);
      const unsubToken = createSubscriptionToken("unsubscribe", sub.id);
      const unsubscribeUrl = absoluteUrl(`/unsubscribe/${unsubToken}`);
      let adminSummary: string | undefined;
      if (weeklyOnly(sub.email)) {
        try {
          const [settings] = await db.select().from(adminSettings).limit(1);
          if (weeklyOnly(settings?.alertEmail)) {
            const [queue, alerts] = await Promise.all([fetchQueueSnapshot(168), currentAlerts(settings)]);
            adminSummary = summarizeAdmin(queue, alerts);
          }
        } catch (error) {
          console.warn("[digest] admin summary unavailable", error);
          adminSummary = `Admin summary unavailable. Check ${absoluteUrl("/admin")}`;
        }
      }
      const content = buildDigest({
        adminSummary,
        events,
        unsubscribeUrl,
        weekStart,
        weekEnd,
        filterLabel: describeFilters(filters),
      });
      if (dryRun) {
        sent++;
        continue;
      }
      const result = await sendEmail({
        to: sub.email,
        idempotencyKey: weeklyOnly(sub.email) ? `weekly/${sub.id}/${weekAnchor.toISOString()}` : undefined,
        subject: content.subject,
        text: content.text,
        html: content.html,
        listUnsubscribe: `<${absoluteUrl(`/api/email/unsubscribe?token=${unsubToken}`)}>`,
      });
      if (result.ok) {
        sent++;
        await db
          .update(emailSubscriptions)
          .set({ lastSentAt: new Date() })
          .where(eq(emailSubscriptions.id, sub.id));
      } else {
        failed++;
      }
    } catch (err) {
      failed++;
      console.warn("[digest] sub failed", sub.id, err);
    }
  }

  return Response.json({
    ok: true,
    weekStart,
    weekEnd,
    subscriberCount: subs.length,
    sent,
    skipped,
    failed,
    dryRun,
  });
}
