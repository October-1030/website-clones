import assert from "node:assert/strict";
import test from "node:test";
import {
  evidenceHostname, localDateKey, monthlyAnalytics, overviewAnalytics,
  platformAnalysis, platformShares, weeklyChange,
} from "../src/lib/workflow-analytics.ts";

process.env.TZ = "America/Los_Angeles";
const now = new Date(2026, 9, 12, 12);
const created = (year, month, day, hour = 12) => new Date(year, month - 1, day, hour).toISOString();
const empty = () => ({ knowledge: [], questions: [], prompts: [], articles: [], publications: [], indexing: [], reports: [], tasks: [] });
const index = (id, changes = {}) => ({ id, articleId: "article-1", platform: "DeepSeek", query: "查询", url: "https://example.com/source", status: "included", createdAt: created(2026, 10, 10), ...changes });

test("local weekly windows include exact boundaries and reject future or invalid dates", () => {
  const records = [
    created(2026, 10, 6, 0), now.toISOString(), created(2026, 10, 5, 23), created(2026, 9, 29, 0),
    created(2026, 9, 28, 23), new Date(now.getTime() + 1).toISOString(), "invalid", "2026-02-30T10:00:00Z",
  ].map((createdAt) => ({ createdAt }));
  const result = weeklyChange(records, now);
  assert.deepEqual({ current: result.current, previous: result.previous, percentage: result.percentage }, { current: 2, previous: 2, percentage: 0 });
  assert.match(weeklyChange([{ createdAt: now.toISOString() }], now).label, /前期为 0/);
  assert.equal(weeklyChange([], now).percentage, null);
  assert.equal(weeklyChange([{ createdAt: created(2026, 10, 1) }], now).percentage, -100);
});

test("monthly aggregation crosses year boundaries and uses the local calendar for UTC timestamps", () => {
  const data = empty();
  data.questions = [
    { id: "local-december", createdAt: "2026-01-01T00:30:00Z" },
    { id: "local-january", createdAt: "2026-01-01T08:30:00Z" },
    { id: "invalid", createdAt: "2025-11-31T12:00:00Z" },
    { id: "future", createdAt: "2026-01-31T12:00:00Z" },
    { id: "too-old", createdAt: "2025-07-01T12:00:00Z" },
  ];
  const result = monthlyAnalytics(data, new Date(2026, 0, 15, 12));
  assert.deepEqual(result.months.map((month) => month.key), ["2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01"]);
  assert.deepEqual(result.rows.find((row) => row.key === "questions").values, [0, 0, 0, 0, 1, 1]);
  assert.equal(localDateKey(new Date("2026-01-01T00:30:00Z")), "2025-12-31");
});

test("publication queues never imply success and orphaned article references never imply citations", () => {
  const data = empty();
  data.questions = [{ id: "question-1", createdAt: created(2026, 10, 8) }, { id: "unused", createdAt: created(2026, 10, 8) }];
  data.articles = [{ id: "article-1", questionId: "question-1", createdAt: created(2026, 10, 9) }];
  data.publications = [{ status: "queued", articleId: "article-1" }];
  data.indexing = [index("included"), index("included-again"), index("orphan", { articleId: "deleted" }), index("pending", { status: "pending" }), index("not-found", { status: "not-found" })];
  const result = overviewAnalytics(data, now);
  assert.equal(result.published, 0);
  assert.equal(result.indexChecks, 5);
  assert.equal(result.included, 3);
  assert.equal(result.citations, 2);
  assert.equal(result.citedArticles, 1);
  assert.equal(result.linkedQuestionCount, 1);
  assert.equal(monthlyAnalytics(data, now).rows.find((row) => row.key === "citations").values.at(-1), 2);
  assert.deepEqual(monthlyAnalytics(data, now).rows.find((row) => row.key === "published").values, [0, 0, 0, 0, 0, 0]);
});

test("platform tabs filter real records and source ranks exclude non-web or missing evidence", () => {
  const data = empty();
  data.indexing = [
    index("deepseek-alias", { platform: "深度求索", url: "https://EXAMPLE.com/first" }),
    index("deepseek", { platform: "deepseek", url: "http://example.com/second" }),
    index("missing", { url: "" }),
    index("unsafe", { url: "javascript:alert(1)" }),
    index("qwen", { platform: "千问", url: "https://news.example.org/source" }),
    index("pending", { status: "pending", url: "https://ignored.example.com" }),
  ];
  const all = platformAnalysis(data);
  assert.equal(all.total, 5);
  assert.equal(all.counts.DeepSeek, 4);
  assert.equal(all.counts["通义千问"], 1);
  assert.equal(all.evidenceCount, 3);
  assert.equal(all.missingEvidence, 2);
  assert.deepEqual(all.sources, [{ hostname: "example.com", count: 2 }, { hostname: "news.example.org", count: 1 }]);
  const qwen = platformAnalysis(data, "通义千问");
  assert.equal(qwen.records, 1);
  assert.equal(qwen.sources[0].hostname, "news.example.org");
  assert.equal(platformAnalysis(data, "Kimi").records, 0);
  const shares = platformShares(data);
  assert.equal(shares.total, 3);
  assert.equal(shares.missingEvidence, 2);
  assert.equal(shares.shares.find((share) => share.platform === "DeepSeek").percentage, 2 / 3 * 100);
});

test("TOP10 keeps the full valid-record denominator rather than inflating visible shares", () => {
  const data = empty();
  data.indexing = Array.from({ length: 12 }, (_, number) => index(`record-${number}`, { url: `https://source${number}.example.com/article` }));
  const result = platformAnalysis(data);
  assert.equal(result.sources.length, 10);
  assert.equal(result.evidenceCount, 12);
  assert.equal(result.sourceCount, 12);
});

test("evidence links accept only absolute HTTP(S), do not expose embedded credentials", () => {
  for (const url of ["", "/local", "//example.com", "data:text/plain,test", "https://user:secret@example.com", "not a url"]) {
    assert.equal(evidenceHostname(url), null);
  }
  assert.equal(evidenceHostname("https://Example.COM:443/path?q=1#fragment"), "example.com");
});
