import { and, eq, gte, or, sql } from "drizzle-orm";
import { db, type AdminSettings, sources, reviewDecisions } from "@/lib/db";
import {
  detectAlerts,
  detectGateAnomaly,
  detectPublicDataSize,
  publicDataUnavailableAlert,
} from "@/lib/health";
import { getPublicDataStats } from "@/lib/public-data";
import { PUBLIC_DATA_LIMIT_BYTES, PUBLIC_DATA_WARN_BYTES } from "@/lib/public-events";

export async function currentAlerts(settings: AdminSettings) {
  const sourceRows = await db.select().from(sources);
  const alerts = detectAlerts(sourceRows, { settings });

  /* Gate-anomaly (DB-based, outside the pure source detector): count the
     distinct events the LLM gate or the queue autopilot auto-hid in the
     last 24h. */
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [{ n }] = await db
      .select({ n: sql<number>`count(distinct ${reviewDecisions.subjectId})::int` })
      .from(reviewDecisions)
      .where(
        and(
          eq(reviewDecisions.decision, "hide"),
          or(
            eq(reviewDecisions.reason, "llm-screened"),
            eq(reviewDecisions.decidedBy, "autopilot"),
          ),
          eq(reviewDecisions.channel, "auto"),
          gte(reviewDecisions.decidedAt, since),
        ),
      );
    const gateAlert = detectGateAnomaly({
      screenedLast24h: n ?? 0,
      threshold: settings.gateAnomalyThreshold ?? 40,
      enabled: settings.notifyGateAnomaly ?? true,
    });
    if (gateAlert) alerts.push(gateAlert);
  } catch (err) {
    console.warn("[health-alerts] gate anomaly check failed", err);
  }

  /* Size and age of the cached public dataset, so the 2 MB data cache
     limit is never reached silently and failing refills are noticed.
     Reads the data cache; refills only if stale, inside this cron's own
     database wake. */
  try {
    const stats = await getPublicDataStats();
    const sizeAlert = detectPublicDataSize({
      bytes: stats.bytes,
      reduced: stats.reduced,
      warnBytes: PUBLIC_DATA_WARN_BYTES,
      limitBytes: PUBLIC_DATA_LIMIT_BYTES,
      ageMs: Date.now() - stats.generatedAt.getTime(),
    });
    if (sizeAlert) alerts.push(sizeAlert);
  } catch (err) {
    console.warn("[health-alerts] public data check failed", err);
    alerts.push(publicDataUnavailableAlert(err));
  }

  return alerts;
}
