import test from "node:test";
import assert from "node:assert/strict";
import { filterArticles, filterQuestions, normalizeQuestionStage, parseContentTags, prepareArticleCopy, prepareArticleImport, selectedKnowledgeContext } from "../src/lib/content-management.ts";

const base = { id: "article-a", title: "品牌资料", content: "这是一份有事实依据的品牌资料。", companyId: "company-a", projectId: "project-a", questionId: "question-a", promptId: "prompt-a", createdAt: new Date(2026, 10, 15, 12).toISOString(), status: "approved", tags: ["GEO"], folder: "案例" };

test("question filters combine stage aliases, exact tags and case-insensitive text", () => {
  const items = [{ id: "a", text: "如何选择 GEO 工具？", type: "acquisition", stage: "比较", tags: ["SaaS"] }, { id: "b", text: "这个品牌口碑如何？", type: "reputation", stage: "", tags: ["品牌"] }];
  assert.deepEqual(filterQuestions(items, { query: "geo", stage: "comparison", tag: "saas", type: "acquisition" }).map((item) => item.id), ["a"]);
  assert.deepEqual(filterQuestions(items, { stage: "unclassified" }).map((item) => item.id), ["b"]);
  assert.equal(normalizeQuestionStage("探索"), "exploration");
  assert.deepEqual(parseContentTags("GEO， geo、品牌\n品牌"), ["GEO", "品牌"]);
  assert.throws(() => parseContentTags("长".repeat(41)), /40/);
});

test("article date filters include the entire local end date and reject reversed ranges", () => {
  const end = { ...base, id: "end", createdAt: new Date(2026, 10, 15, 23, 59, 59, 999).toISOString() };
  const next = { ...base, id: "next", createdAt: new Date(2026, 10, 16, 0).toISOString() };
  assert.deepEqual(filterArticles([base, end, next], [], { startDate: "2026-11-15", endDate: "2026-11-15", tag: "geo", folder: "案例" }).map((item) => item.id), ["article-a", "end"]);
  assert.deepEqual(filterArticles([base], [], { startDate: "2026-11-16", endDate: "2026-11-15" }), []);
});

test("article queue filters do not interpret drafts as published or count another scope", () => {
  const queue = { id: "queue", articleId: base.id, companyId: base.companyId, projectId: base.projectId, status: "draft" };
  assert.equal(filterArticles([base], [queue], { queue: "draft" }).length, 1);
  assert.equal(filterArticles([base], [queue], { queue: "queued" }).length, 0);
  assert.equal(filterArticles([base], [{ ...queue, companyId: "another-company" }], { queue: "none" }).length, 1);
});

test("text import preserves content and rejects unsupported, oversized, empty or binary files", () => {
  const content = "\uFEFF# 产品指南\n\n这是完整的产品资料，不会被截断。";
  assert.deepEqual(prepareArticleImport("source.MD", 100, content), { title: "产品指南", content: content.slice(1) });
  assert.equal(prepareArticleImport("document.docx", 100, content).title, "产品指南");
  assert.throws(() => prepareArticleImport("document.doc", 100, content), /DOC 和 PDF/);
  assert.throws(() => prepareArticleImport("document.txt", 11 * 1024 * 1024, content), /10 MiB/);
  assert.throws(() => prepareArticleImport("document.txt", 100, "短文"), /至少/);
  assert.throws(() => prepareArticleImport("document.txt", 100, "正文\0二进制的测试资料。"), /二进制/);
  assert.throws(() => prepareArticleImport("document.txt", 300000, "文".repeat(100001)), /不会自动截断/);
});

test("copying an approved article produces a new pending input without runtime or publication identity", () => {
  const copy = prepareArticleCopy(base);
  assert.equal(copy.status, "pending");
  assert.equal(copy.title, "品牌资料（副本）");
  assert.equal(copy.companyId, base.companyId);
  assert.equal(copy.questionId, base.questionId);
  assert.equal("id" in copy, false);
  assert.equal("createdAt" in copy, false);
  copy.tags.push("副本标签");
  assert.deepEqual(base.tags, ["GEO"]);
});

test("generation context contains only selected usable knowledge and has a bounded text budget", () => {
  const documents = [{ id: "selected", title: "选中的资料", content: "使用这份真实资料。", status: "ready" }, { id: "other", title: "未选资料", content: "不得混入生成请求。", status: "ready" }, { id: "failed", title: "失败资料", content: "失效文本", status: "failed" }];
  const context = selectedKnowledgeContext(documents, ["selected", "failed"]);
  assert.match(context, /选中的资料/);
  assert.doesNotMatch(context, /未选资料|失效文本|不得混入/);
  assert.throws(() => selectedKnowledgeContext(documents, ["failed"]), /至少选择/);
  const many = Array.from({ length: 11 }, (_, index) => ({ id: String(index), title: "标题".repeat(50), content: "资料".repeat(5000), status: "ready" }));
  assert.ok(selectedKnowledgeContext(many, many.map((item) => item.id)).length < 2500);
});
