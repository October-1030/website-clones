import assert from "node:assert/strict";
import test from "node:test";
import { buildArticleBatchPlan, groupArticleBatches } from "../src/lib/article-batch.ts";

const input = { id: "batch-a", label: "测试批量计划", questionIds: ["q1", "q2"], questions: [{ id: "q1", text: "如何选择品牌服务？" }, { id: "q2", text: "服务具备哪些事实依据？" }], perQuestion: 2, promptId: "prompt-a", writingPrompt: "基于事实清晰写作", scopeContext: "公司甲 / 项目甲", knowledgeContext: "选中资料节选。" };
function task(index, status = "planned", id = `task-${index}`, minute = 0) { return { id, kind: "article", label: `文章${index}`, companyId: "a", projectId: "p", status, input: JSON.stringify({ batchPlanId: "batch-a", batchItemIndex: index, batchTotal: 2, batchLabel: "测试计划" }), createdAt: "2026-11-15T00:00:00Z", updatedAt: `2026-11-15T00:0${minute}:00Z` }; }

test("batch construction expands selected questions into ordered independent entries without executing requests", () => {
  const entries = buildArticleBatchPlan(input);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map((entry) => entry.questionId), ["q1", "q1", "q2", "q2"]);
  assert.deepEqual(entries.map((entry) => entry.batchItemIndex), [0, 1, 2, 3]);
  assert.equal(entries[3].batchTotal, 4);
  assert.match(entries[1].prompt, /第 2\/2 篇/);
  assert.ok(entries.every((entry) => entry.prompt.includes("选中资料节选。")));
});

test("batch validates caps, missing questions and incomplete inputs before saving anything", () => {
  assert.throws(() => buildArticleBatchPlan({ ...input, perQuestion: 11 }), /最多 20/);
  assert.throws(() => buildArticleBatchPlan({ ...input, perQuestion: 1.5 }), /整数/);
  assert.throws(() => buildArticleBatchPlan({ ...input, questionIds: ["outside"] }), /工作范围/);
  assert.throws(() => buildArticleBatchPlan({ ...input, knowledgeContext: "" }), /知识/);
  assert.throws(() => buildArticleBatchPlan({ ...input, label: "" }), /名称/);
});

test("batch exposes only one next item and failures block the rest until an explicit retry succeeds", () => {
  let group = groupArticleBatches([task(0), task(1)])[0];
  assert.equal(group.next.id, "task-0");
  group = groupArticleBatches([task(0, "running"), task(1)])[0];
  assert.equal(group.next, undefined);
  group = groupArticleBatches([task(0, "failed"), task(1)])[0];
  assert.equal(group.failed, 1);
  assert.equal(group.next, undefined);
  group = groupArticleBatches([task(0, "failed"), task(0, "completed", "retry-0", 1), task(1)])[0];
  assert.equal(group.completed, 1);
  assert.equal(group.failed, 0);
  assert.equal(group.next.id, "task-1");
});

test("canceled or incomplete plans cannot silently continue, and scopes never merge", () => {
  assert.equal(groupArticleBatches([task(0, "canceled"), task(1)])[0].next, undefined);
  const incomplete = groupArticleBatches([task(0)])[0];
  assert.equal(incomplete.missing, 1);
  assert.equal(incomplete.next, undefined);
  assert.equal(groupArticleBatches([task(0), { ...task(0), companyId: "other-company" }]).length, 2);
});
