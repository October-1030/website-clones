import assert from "node:assert/strict";
import test from "node:test";
import { buildAIToolInstruction, findAITool } from "../src/lib/ai-tools.ts";

test("whole-book and chapter outline tools keep distinct scope and outputs", () => {
  const wholeBook = findAITool("大纲生成器");
  const detailed = findAITool("细纲生成器");
  assert.equal(wholeBook.chapterRange, undefined);
  assert.match(buildAIToolInstruction(wholeBook, "zh"), /全书总纲.*把场景和具体章序留给细纲/);
  assert.equal(detailed.chapterRange, true);
  assert.match(buildAIToolInstruction(detailed, "zh"), /至多十章/);
  assert.match(buildAIToolInstruction(detailed, "zh"), /不扩张世界观，不提前写后续事件/);
});

test("chapter outline limits the task to the chosen inclusive range", () => {
  const detailed = findAITool("细纲生成器");
  const chapter = findAITool("章纲");
  assert.match(buildAIToolInstruction(detailed, "zh", "第７章至第１０章"), /第 7 章到第 10 章，共 4 章/);
  assert.match(buildAIToolInstruction(chapter, "en", "7"), /range: 7–7, inclusive\. Output exactly 1/);
  assert.throws(() => buildAIToolInstruction(chapter, "zh", "10–7"), /有效章号范围/);
  assert.throws(() => buildAIToolInstruction(chapter, "zh", "0"), /有效章号范围/);
});
