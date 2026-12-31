import type { QueueSnapshot } from "./queue-digest";
import type { SourceAlert } from "./health";
import { SITE_URL } from "./seo";

// Only the existing moderator opted into weekly delivery. Never attach
// admin data based solely on a configurable address or subscriber input.
export function weeklyOnly(email?: string | null): boolean {
  return email?.toLowerCase() === "b@bnjmn.org";
}

export function summarizeAdmin(queue: QueueSnapshot, alerts: SourceAlert[]): string {
  return [
    "Calendar administration",
    `${queue.pendingSubmissions.length} submissions and ${queue.pendingEvents.length} events awaiting review`,
    `Past 7 days · ${queue.autoPublished.length} published automatically · ${queue.autoHiddenCount} hidden automatically · ${queue.screenedToday.length} upcoming events still screened · ${queue.goodLost7d} likely tech events expired`,
    `${SITE_URL}/admin/review`,
    "",
    `Current alerts (${alerts.length})`,
    ...alerts.slice(0, 10).map(a => `${a.level.toUpperCase()} · ${a.title}`),
    `${SITE_URL}/admin/health`,
  ].join("\n");
}
