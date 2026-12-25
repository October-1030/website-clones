import test from "node:test";
import assert from "node:assert/strict";
import { performance, performanceCsv } from "../src/lib/performance.ts";
import { overviewAnalytics } from "../src/lib/workflow-analytics.ts";

const date = new Date(2026, 11, 1, 10);
const base = { articleId: "a", createdAt: date.toISOString(), platform: "知乎", account: "门店", status: "published", resultUrl: "https://example.org/" };
const data = {
  publications: [
    { ...base, views: 400, interactions: 30 }, { ...base, views: 100 },
    { ...base, platform: "官网", views: 0, interactions: 0 }, { ...base, status: "failed", views: 900 },
    { ...base, status: "queued", resultUrl: "" },
  ],
  articles: [{ id: "a", title: "=1+2" }], indexing: [], questions: [],
};
test("account groups are platform-specific and missing denominators are not fabricated", () => {
  const stats = performance(data, "account", {});
  assert.equal(stats.groups.length, 2);
  assert.deepEqual(stats.totals, { total: 5, published: 3, views: 500, interactions: 30, failed: 1, pending: 1, rate: .075 });
  assert.equal(performance(data, "article", {}).groups.length, 1);
  assert.equal(performance(data, "platform", { platform: "官网" }).totals.rate, null);
  assert.equal(overviewAnalytics(data, date).published, 3);
});
test("creation dates inclusive, titles searchable, CSV escapes formulas", () => {
  const { entries } = performance(data, "account", { search: "1+2", platform: "知乎", from: "2026-12-01", to: "2026-12-01" });
  assert.equal(entries.length, 4);
  assert.ok(performanceCsv(entries).includes("'=1+2"));
  assert.equal(performance(data, "article", { from: "2026-12-02" }).totals.views, null);
});
