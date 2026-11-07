import assert from "node:assert/strict";
import test from "node:test";
import { readWorkflowRunDraft, workflowRunDraftKey, writeWorkflowRunDraft } from "../src/lib/workflow-run-draft.ts";

function storageFixture() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
}

function draft(overrides = {}) {
  return {
    workflowId: "outline", input: "中文故事想法", context: "保留角色设定。",
    output: "第一轮全文\n\n第二轮尚未完成的段落……", rounds: ["第一轮全文"],
    roundCount: 3, savedRounds: 1, language: "zh", bookId: "book", chapterId: "chapter",
    error: "", interrupted: true, ...overrides,
  };
}

test("navigation recovery preserves exact Chinese and English partial prose, rounds and saved progress", () => {
  for (const original of [draft(), draft({ language: "en", output: "The final star dimmed.\n\nAn unfinished thought—", rounds: ["The final star dimmed."] })]) {
    const storage = storageFixture();
    writeWorkflowRunDraft(storage, "run:outline", original);
    assert.deepEqual(readWorkflowRunDraft(storage, "run:outline"), original);
    assert.equal(readWorkflowRunDraft(storage, "run:missing"), null);
  }
});

test("run drafts and individual historical entries remain isolated without touching works or history", () => {
  const storage = storageFixture();
  storage.setItem("xingyue-books", "existing works");
  storage.setItem("xingyue-workflow-history", "existing history");
  const fresh = draft(), historical = draft({ input: "历史输入", output: "历史结果", interrupted: false });
  writeWorkflowRunDraft(storage, "run:outline", fresh);
  writeWorkflowRunDraft(storage, "entry:one", historical);
  writeWorkflowRunDraft(storage, "run:outline", { ...fresh, output: "更新的部分正文" });
  assert.deepEqual(readWorkflowRunDraft(storage, "entry:one"), historical);
  assert.equal(readWorkflowRunDraft(storage, "run:outline").output, "更新的部分正文");
  assert.equal(storage.getItem("xingyue-books"), "existing works");
  assert.equal(storage.getItem("xingyue-workflow-history"), "existing history");
});

test("persisted recovery data excludes API keys and connection configuration", () => {
  const storage = storageFixture();
  writeWorkflowRunDraft(storage, "run:outline", { ...draft(), apiKey: "never-store-this-secret", connection: "deepseek", model: "private-model" });
  const raw = storage.getItem(workflowRunDraftKey);
  assert.doesNotMatch(raw, /never-store-this-secret|apiKey|connection|private-model/);
  assert.deepEqual(readWorkflowRunDraft(storage, "run:outline"), draft());
});

test("changing the next run length does not discard previously completed and saved rounds", () => {
  const storage = storageFixture();
  const changed = draft({ roundCount: 1, rounds: ["已保存的第一轮", "已完成的第二轮"], savedRounds: 1 });
  writeWorkflowRunDraft(storage, "run:outline", changed);
  assert.deepEqual(readWorkflowRunDraft(storage, "run:outline"), changed);
});

test("invalid drafts cannot replace recoverable text or saved-round progress", () => {
  const storage = storageFixture();
  writeWorkflowRunDraft(storage, "run:outline", draft());
  const previous = storage.getItem(workflowRunDraftKey);
  for (const invalid of [
    draft({ output: null }), draft({ roundCount: 0 }), draft({ roundCount: 11 }),
    draft({ rounds: [2] }), draft({ savedRounds: 2 }), draft({ savedRounds: -1 }),
    draft({ language: "unknown" }), draft({ interrupted: "yes" }),
  ]) {
    assert.throws(() => writeWorkflowRunDraft(storage, "run:outline", invalid));
    assert.equal(storage.getItem(workflowRunDraftKey), previous);
  }
});

test("malformed or unsupported stored drafts are not restored or silently overwritten", () => {
  const storage = storageFixture();
  for (const raw of ["{bad-json", JSON.stringify({ version: 2, drafts: {} }), JSON.stringify({ version: 1, drafts: { one: { output: "old text" } } })]) {
    storage.setItem(workflowRunDraftKey, raw);
    assert.equal(readWorkflowRunDraft(storage, "one"), null);
    assert.throws(() => writeWorkflowRunDraft(storage, "run:outline", draft()));
    assert.equal(storage.getItem(workflowRunDraftKey), raw);
  }
  assert.equal(readWorkflowRunDraft({ getItem() { throw new Error("blocked storage"); } }, "run:outline"), null);
});

test("quota failure leaves all previously saved drafts intact and reports failure", () => {
  const storage = storageFixture();
  writeWorkflowRunDraft(storage, "run:outline", draft());
  writeWorkflowRunDraft(storage, "entry:one", draft({ output: "另一个结果" }));
  const previous = storage.getItem(workflowRunDraftKey);
  const full = { getItem: storage.getItem, setItem() { throw new Error("quota exceeded"); } };
  assert.throws(() => writeWorkflowRunDraft(full, "run:outline", draft({ output: "新的正文" })), /quota exceeded/);
  assert.equal(storage.getItem(workflowRunDraftKey), previous);
  assert.equal(readWorkflowRunDraft(storage, "entry:one").output, "另一个结果");
});
