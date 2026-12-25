import assert from "node:assert/strict";
import test from "node:test";
import { buildManualIndexBatch, checkIndexQueue, indexHistories, buildIndexRequery } from "../src/lib/indexing-import.ts";
import { assessAnswer, buildIndexBatch, indexingTemplate, matchTargetWords, normalizeIndexText, parseTargetWords, summarizeIndexing } from "../src/lib/indexing-import.ts";

const plan = { mode: "plan", targets: "品牌甲 | 品牌乙", platforms: ["豆包", "Kimi"] };
const table = { mode: "table", targets: "", platforms: [] };

test("manual questions skip fully blank rows, keep per-question targets and bound platform expansion", () => {
  const names = ["豆包", "Kimi"];
  const rows = [{ query: " 价格？ ", targets: "甲、乙|甲" }, { query: " ", targets: "" }, { query: "地点？", targets: "丙" }];
  const items = buildManualIndexBatch(rows, names);
  assert.deepEqual(items.map(row => [row.query, row.platform, row.targetWords]), [
    ["价格？", "豆包", ["甲","乙"]], ["价格？", "Kimi", ["甲","乙"]], ["地点？", "豆包", ["丙"]], ["地点？", "Kimi", ["丙"]],
  ]);
  assert.throws(() => buildManualIndexBatch([rows[1]], names), /至少/);
  assert.throws(() => buildManualIndexBatch([rows[1], { query: "", targets: "甲" }], names), /第 2 行/);
  assert.throws(() => buildManualIndexBatch([{ query: "问题", targets: "" }], names), /目标词/);
  assert.throws(() => buildManualIndexBatch(rows, []), /选择/);
  assert.throws(() => buildManualIndexBatch([rows[0], rows[0]], names), /排队/);
  const many = Array.from({ length: 51 }, (_, n) => ({ query: String(n), targets: "甲" }));
  assert.equal(buildManualIndexBatch(many.slice(1), names).length, 100);
  assert.throws(() => buildManualIndexBatch(many, names), /100/);
});

test("a pending query blocks matching work regardless of targets but not failures or completed answers", () => {
  const active = { query: "  Ａ  B ", status: "pending", platform: "Ｋimi", companyId: "c", projectId: "p" };
  const next = { ...active, query: "a b", platform: "KIMI", targetWords: ["其他品牌"] };
  assert.throws(() => checkIndexQueue([active], [next]), /排队/);
  assert.throws(() => checkIndexQueue([{ ...active, checkingAt: new Date().toISOString() }], [next]), /核验/);
  for (const patch of [{ platform: "豆包" }, { projectId: "p2" }, { companyId: "c2" }, { failureReason: "超时" }, { status: "included" }]) {
    assert.doesNotThrow(() => checkIndexQueue([{ ...active, ...patch }], [next]));
  }
});

test("old imports isolate question groups by batch, project, article and targets", () => {
  const row = { query: "价格", batchId: "b1", articleId: "", companyId: "c", projectId: "p", targetWords: ["甲"], platform: "豆包", id: "d" };
  const rows = [row, { ...row, platform: "Kimi", id: "k" },
    ...[{ batchId: "b2" }, { projectId: "p2" }, { query: "地点" }, { articleId: "a" }, { targetWords: ["乙"] }].map((patch, n) => ({ ...row, platform: "其他", id: String(n), ...patch }))];
  assert.equal(indexHistories(rows).size, 6);
  assert.deepEqual(buildIndexRequery(rows, row, "question", "new").map(item => item.platform), ["豆包", "Kimi"]);
});

test("matches original target names after removing punctuation, symbols, spaces and case", () => {
  assert.equal(normalizeIndexText("G.e O✨ — 品牌！"), "geo品牌");
  const words = parseTargetWords("GEO，g e.o | 星云、品牌 B");
  assert.deepEqual(words, ["GEO", "星云", "品牌 B"]);
  assert.deepEqual(matchTargetWords("提到了 G-e-o 以及 品牌 b。", words), ["GEO", "品牌 B"]);
  assert.deepEqual(matchTargetWords("无关回答", ["——", ""]), []);
  assert.throws(() => parseTargetWords("✨"), /目标词/);
  assert.throws(() => parseTargetWords("a".repeat(101)), /100/);
});

test("keeps manual decisions and distinguishes unanswered, failed and negative checks", () => {
  assert.equal(assessAnswer([], "", "", "included").status, "included");
  assert.equal(assessAnswer(["甲"], " ", "").status, "pending");
  assert.equal(assessAnswer(["甲"], "乙", "").status, "not-found");
  assert.deepEqual(assessAnswer(["甲"], "甲", "超时"), { status: "pending", matchedWords: [] });
  assert.equal(assessAnswer(["甲"], "甲", "", "not-found").status, "included");
});

test("multi-platform plans produce one pending item per query and selected platform", () => {
  const rows = buildIndexBatch("第一行\r\n\n 第二行 ", plan);
  assert.deepEqual(rows.map(item => [item.query, item.platform]), [
    ["第一行", "豆包"], ["第一行", "Kimi"], ["第二行", "豆包"], ["第二行", "Kimi"],
  ]);
  assert.ok(rows.every(item => item.status === "pending" && !item.articleId && item.recommendation === "unknown"));
  assert.throws(() => buildIndexBatch("问题", { ...plan, platforms: [] }), /平台/);
  assert.throws(() => buildIndexBatch("问题", { ...plan, targets: " " }), /目标词/);
  assert.throws(() => buildIndexBatch("问题\n".repeat(51), plan), /100/);
});

test("parses BOM CSV with quoted commas, escaped quotes, newlines and reordered fields", () => {
  const raw = '\uFEFF回答,问题,目标词,平台,引用链接,是否推荐\r\n"品牌 A,\r\n""测试""",问题A,品牌A|品牌B,豆包,https://example.org/a,否';
  const [item] = buildIndexBatch(raw, table);
  assert.equal(item.evidenceText, '品牌 A,\n"测试"');
  assert.equal(item.status, "included");
  assert.deepEqual(item.matchedWords, ["品牌A"]);
  assert.equal(item.recommendation, "no");
  assert.equal(item.url, "https://example.org/a");
});

test("TSV provides defaults for empty columns but never assigns an answer to multiple platforms", () => {
  const rows = buildIndexBatch("问题\t回答\t平台\n问题1\t品牌甲\tKimi\n问题2\t\t", { ...plan, mode: "table" });
  assert.deepEqual(rows.map(row => row.status), ["included", "pending", "pending"]);
  assert.equal(rows[0].recommendation, "unknown");
  assert.throws(() => buildIndexBatch("问题\t回答\n问题1\t品牌乙", { ...plan, mode: "table" }), /指定一个平台/);
});

test("rejects malformed or contradictory imports with no partially returned batch", () => {
  const opts = { ...plan, mode: "table", platforms: ["豆包"] };
  assert.throws(() => buildIndexBatch("问题,回答\n问题1,正常\n问题2,\"异常", opts), /未闭合/);
  assert.throws(() => buildIndexBatch("问题,回答,回答\n问题1,1,2", opts), /重复列/);
  assert.throws(() => buildIndexBatch("问题,引用URL\n问题1,javascript:alert(1)", opts), /HTTP/);
  assert.throws(() => buildIndexBatch("问题,引用URL\n问题1,https://user:pw@example.com", opts), /登录信息/);
  assert.throws(() => buildIndexBatch("问题,失败原因,回答\n问题1,,品牌甲\n问题2,失败,品牌乙", opts), /第 3 行/);
  assert.throws(() => buildIndexBatch("问题,是否推荐\n问题1,是", opts), /回答原文/);
  assert.throws(() => buildIndexBatch("问题,是否推荐\n问题1,随意", opts), /是否推荐/);
});

test("counts legacy manual evidence, matches, links, recommendations and failures independently", () => {
  const rows = buildIndexBatch(indexingTemplate, table);
  rows.push({ status: "included" }, { status: "not-found" });
  rows.push(...buildIndexBatch("问题,目标词,回答,是否推荐,平台\n问题1,甲,推荐乙,是,Kimi", table));
  assert.deepEqual(summarizeIndexing(rows), {
    manualEvidence: 6, manualIncluded: 1, manualNotFound: 1, manualPending: 1,
    keywordHits: 1, keywordMisses: 1, citationLinks: 1, recommended: 1, notRecommended: 1, failedChecks: 1,
  });
});
