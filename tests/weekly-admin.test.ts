import test from "node:test";
import assert from "node:assert/strict";
import { weeklyOnly, summarizeAdmin } from "../src/lib/weekly-admin";
import { buildDigest } from "../src/lib/digest";

test("only the designated moderator receives weekly admin content", () => {
  assert.equal(weeklyOnly("B@bnjmn.org"), true);
  for (const email of [null, undefined, "", "other@example.com", "b@bnjmn.org.example.com"]) {
    assert.equal(weeklyOnly(email), false);
  }
});

test("weekly summary is escaped, works on quiet weeks and stays out of public emails", () => {
  const input = {
    events: [], weekStart: new Date("2027-01-04"), weekEnd: new Date("2027-01-11"),
    unsubscribeUrl: "https://example.org/unsubscribe",
  };
  const adminSummary = summarizeAdmin({
    pendingEvents: [], pendingSubmissions: [], screenedToday: [], autoPublished: [],
    autoHiddenCount: 9, autoHiddenNearMisses: [], autoHiddenLowConfYes: [], goodLost7d: 0,
  }, []);
  const owner = buildDigest({ ...input, adminSummary: adminSummary + "<script>" });
  assert.match(owner.text, /9 hidden automatically/);
  assert.match(owner.html, /&lt;script&gt;/);
  assert.match(owner.html, /admin\/review/);
  assert.match(owner.html, /unsubscribe/);
  const regular = buildDigest(input);
  assert.doesNotMatch(regular.html + regular.text, /admin\/|hidden automatically/);
});
