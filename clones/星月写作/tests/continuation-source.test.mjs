import test from "node:test";
import assert from "node:assert/strict";
import { buildContinuationReference, buildContinuationSource, cutAtContinuationEnding } from "../src/lib/continuation-source.ts";

const chapters = Array.from({ length: 6 }, (_, index) => ({
  id: `c${index + 1}`,
  title: `第${index + 1}章`,
  content: index === 5 ? "" : String(index + 1).repeat(3000),
  summary: "",
  updatedAt: "now",
}));

test("an exact continuation ending spans streamed pieces and removes later text", () => {
  const ending = "林栖认出了封签上的刻号。";
  const firstPiece = "灯光从封签底下掠过。林栖认出了";
  assert.equal(cutAtContinuationEnding(firstPiece, ending), undefined);
  assert.equal(cutAtContinuationEnding(firstPiece + "封签上的刻号。她立即回头。" + ending, ending), `灯光从封签底下掠过。${ending}`);
});

test("a missing or differently punctuated continuation ending does not count", () => {
  assert.equal(cutAtContinuationEnding("The two marks matched!", "The two marks matched."), undefined);
  assert.equal(cutAtContinuationEnding("可以自由续写。", ""), undefined);
});

test("continuing an empty chapter carries the three immediately preceding chapters", () => {
  const text = buildContinuationSource(chapters, "c6", 5000);
  assert.doesNotMatch(text, /【第2章】/);
  assert.match(text, /【第3章】[\s\S]*【第4章】[\s\S]*【第5章】[\s\S]*【第6章】/);
  assert.match(text, /本章尚未写正文/);
  assert.ok(text.length <= 5000);
});

test("continuation source keeps the ending of long chapters", () => {
  const custom = [{ ...chapters[0], content: `开头${"中".repeat(4000)}关键悬念` }];
  const text = buildContinuationSource(custom, "c1", 1200);
  assert.doesNotMatch(text, /开头/);
  assert.match(text, /关键悬念/);
});

test("a selected recent range never includes chapters after the current one", () => {
  const longBook = Array.from({ length: 12 }, (_, index) => ({
    ...chapters[0], id: `c${index + 1}`, title: `第${index + 1}章`, content: `${"长".repeat(1000)}结尾${index + 1}`,
  }));
  const text = buildContinuationSource(longBook, "c11", 1000, 5);
  assert.doesNotMatch(text, /【第5章】|【第12章】/);
  assert.match(text, /【第6章】[\s\S]*【第11章】[\s\S]*结尾11$/);
  assert.ok(text.length <= 1000);
});

test("continuation references include only this work's cards and preceding summaries", () => {
  const source = { chapterId: "c4", chapters: chapters.map((chapter, index) => ({ ...chapter, summary: `历史事实${index + 1}` })) };
  const book = { id: "tide", description: "潮钟只报姓名" };
  const cards = [
    { type: "character", name: "林栖", background: "见习修钟师", bookId: "tide" },
    { type: "term", name: "潮钟", content: "无法指明位置", bookId: "tide" },
    { type: "character", name: "别的作品", background: "不应泄露", bookId: "other" },
    { type: "memo", name: "待写结局", content: "尚未发生", bookId: "tide" },
  ];
  const text = buildContinuationReference(book, source, cards);
  assert.match(text, /潮钟只报姓名[\s\S]*林栖：见习修钟师[\s\S]*潮钟：无法指明位置/);
  assert.match(text, /历史事实3[\s\S]*历史事实1/);
  assert.doesNotMatch(text, /历史事实[456]|别的作品|待写结局/);
  assert.ok(text.length <= 6000);
});
