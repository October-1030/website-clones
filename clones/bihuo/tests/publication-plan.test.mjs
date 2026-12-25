import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingInput, buildPublicationPlan, publicationChange, publicationReceipt, publicationRows, publicationStart,
} from "../src/lib/publication-plan.ts";

const now = Date.parse("2026-12-12T00:00:00Z");
const accounts = [{ platform: "知乎", account: "A" }, { platform: "头条号", account: "乙" }];
const plan = { accounts, articleIds: ["a1", "a2", "a3"], start: "2026-12-12T09:00", assignment: "broadcast", interval: 2, unit: "hour" };

test("broadcast expands each selected article across every account in selection order and preserves skipped slots", () => {
  const rows = buildPublicationPlan(plan, now);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((item) => item.account), ["A", "乙", "A", "乙", "A", "乙"]);
  const entries = publicationRows(rows, [rows[1].key]);
  assert.deepEqual(entries.map((item) => item.articleId), ["a1", "a2", "a2", "a3", "a3"]);
  assert.equal(entries[1].scheduledAt, "2026-12-12T03:00:00.000Z");
  assert.ok(entries.every((item) => item.status === "queued" && !("key" in item)));
  assert.throws(() => publicationRows(rows, [rows[0].key, rows[1].key]), /未分配/);
  assert.throws(() => publicationRows(rows, rows.map((item) => item.key)), /保留/);
});

test("round robin advances the interval per round, and immediate scheduling uses confirmation time", () => {
  const rows = buildPublicationPlan({ ...plan, start: "", assignment: "balanced", unit: "minute", interval: 15 }, now);
  assert.deepEqual(rows.map((item) => item.account), ["A", "乙", "A"]);
  assert.deepEqual(rows.map((item) => beijingInput(item.scheduledAt)), ["2026-12-12T08:00", "2026-12-12T08:00", "2026-12-12T08:15"]);
  assert.equal(publicationStart("", now), now);
  assert.throws(() => publicationStart("2026-12-12T08:00", now), /未来/);
  assert.throws(() => publicationStart("2027-02-29T08:00", now), /有效/);
  assert.throws(() => publicationStart("nonsense", now), /有效/);
});

test("batch validation rejects duplicate targets, empty inputs, noninteger intervals and oversized batches", () => {
  for (const patch of [
    { accounts: [] }, { accounts: [{ platform: "知乎", account: " " }] },
    { accounts: [...accounts, { platform: "知乎", account: " ａ " }] },
    { articleIds: ["a1", "a1"] }, { articleIds: [] }, { interval: -1 }, { interval: 1000 }, { interval: 1.5 },
    { articleIds: Array.from({ length: 51 }, (_, index) => String(index)) },
  ]) assert.throws(() => buildPublicationPlan({ ...plan, ...patch }, now));
  assert.equal(buildPublicationPlan({ ...plan, interval: 999, unit: "day", articleIds: Array.from({ length: 50 }, (_, index) => String(index)) }, now).length, 100);
});

test("only explicit local queue transitions are permitted and retry requeues without inventing a receipt", () => {
  const item = { status: "draft", scheduledAt: "" };
  const updated = (action, reason) => Object.assign(item, publicationChange(item, action, now, reason));
  assert.throws(() => updated("review"));
  updated("queue");
  updated("pause");
  assert.equal(item.status, "paused");
  assert.throws(() => updated("review"));
  updated("resume");
  updated("review");
  assert.throws(() => updated("fail", " "));
  updated("fail", " 未通过审核 ");
  assert.equal(item.failureReason, "未通过审核");
  updated("retry");
  assert.equal(item.status, "queued");
  assert.equal(item.retries, 1);
  assert.equal(item.resultUrl, undefined);
  updated("cancel");
  assert.throws(() => updated("resume"));
  assert.throws(() => updated("retry"));
});

test("receipts require a real HTTP(S) URL and distinguish unknown metrics from zero", () => {
  const item = publicationReceipt("https://example.com/1", "0", "");
  assert.equal(item.status, "published");
  assert.equal(item.views, 0);
  assert.equal(item.interactions, undefined);
  for (const link of ["", "not a link", "file:///a", "javascript:void(0)", "https://user:pass@example.com/"]) {
    assert.throws(() => publicationReceipt(link, "1", "2"));
  }
  for (const count of ["1.2", "-1", "1e2", "9007199254740992"]) {
    assert.throws(() => publicationReceipt("https://example.com/", "0", count));
  }
});

test("retry, publication and later edits keep the most recent 100 failure entries", () => {
  const item = { status: "queued", scheduledAt: "" };
  for (let index = 1; index <= 101; index++) {
    Object.assign(item, publicationChange(item, "fail", now + index * 1000, "失败 " + index));
    Object.assign(item, publicationChange(item, "retry", now + index * 1000));
  }
  Object.assign(item, publicationReceipt("https://example.com/1", "5", ""));
  Object.assign(item, publicationReceipt("https://example.com/1", "20", "3"));
  assert.equal(item.failureHistory.length, 100);
  assert.equal(item.failureHistory[0].reason, "失败 2");
  assert.deepEqual(item.failureHistory.at(-1), { at: "2026-12-12T00:01:41.000Z", reason: "失败 101" });
  assert.equal(item.retries, 101);
  assert.equal(item.failureReason, undefined);
  assert.equal(item.views, 20);
  assert.equal(item.interactions, 3);
  assert.equal(item.status, "published");
});
