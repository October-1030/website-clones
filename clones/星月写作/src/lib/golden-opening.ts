export const openingPresets = [
  { id: "first", name: "黄金第一章", description: "人物登场 · 核心冲突 · 章末悬念", instruction: "写出完整第一章。开场即呈现具体困境，通过行动和对话建立主角性格，在章末留下明确的未解冲突。" },
  { id: "three", name: "黄金前三章", description: "按三章细纲推进 · 冲突升级 · 首次兑现", instruction: "只写连续的前三章。第一章让主角通过具体事件明确目标并遭遇冲突；第二章承接这个冲突，让主角的选择带来更高代价；第三章兑现一个开局承诺，并把剩下的矛盾交给下一章。每章都要有本章目标、关键冲突和能承接下一章的章末钩子。" },
  { id: "suspense", name: "悬疑开篇", description: "异常事件 · 可见线索 · 认知反转", instruction: "写出悬疑故事第一章。从一个异常事件开始，布置可回溯的具体线索，通过有限视角制造信息差，结尾用新事实改变读者判断。" },
  { id: "romance", name: "言情开篇", description: "人物关系 · 情感张力 · 命运交汇", instruction: "写出言情故事第一章。用有具体利益冲突的相遇呈现两位角色，展示各自欲望和边界，让感情张力从行为细节中产生。" },
] as const;

export type WritingLanguage = "zh" | "en";

export function formatWritingLength(count: number, language: WritingLanguage = "zh"): string {
  return `${count} ${language === "en" ? "words" : "字"}`;
}

export function countWritingUnits(text: string, language: WritingLanguage = "zh"): number {
  return language === "en" ? (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu)?.length ?? 0) : text.replace(/\s/g, "").length;
}

export function buildWritingSystemPrompt(task: "opening" | "tool", language: WritingLanguage): string {
  if (language === "en") return `${task === "opening" ? "You write original English fiction." : "You are an English-language creative writing assistant."} Follow the requested task and format. Write all prose, dialogue, headings and explanations in natural English, even when the source material or task template is in Chinese. Count target length in English words, not characters.`;
  return task === "tool" ? "你是一位中文创作助手，严格按用户提供的任务和输出格式处理内容。输出语言为中文。" : "你是一位中文小说写作助手，按用户提供的设定创作原创小说正文。输出语言为中文。";
}

export interface OpeningInput {
  title: string;
  theme: string;
  setting: string;
  tags: string;
  genre: string;
  ability: string;
  protagonist: string;
  extra: string;
  preset: string;
  customPrompt: string;
  useCustom: boolean;
  words: number;
  language: WritingLanguage;
  context: string;
  chapterPlans?: [string, string, string];
}

export const openingChapterPlanLimit = 1000;

export const defaultOpening: OpeningInput = {
  title: "", theme: "", setting: "", tags: "", genre: "", ability: "",
  protagonist: "", extra: "", preset: "first", customPrompt: "", useCustom: false,
  words: 2000, language: "zh", context: "",
};

export function validateOpening(value: unknown): OpeningInput {
  if (!value || typeof value !== "object") throw new Error("请填写故事设定。");
  const source = value as Record<string, unknown>;
  const limits = { title: 30, theme: 500, setting: 500, tags: 500, genre: 500, ability: 500, protagonist: 500, extra: 1000, preset: 30, customPrompt: 30000, context: 6000 };
  const result = { ...defaultOpening };
  for (const [key, limit] of Object.entries(limits)) {
    const field = key as keyof typeof limits;
    const text = source[field];
    if (typeof text !== "string" || text.length > limit) throw new Error("故事设定格式有误，或内容超过字数限制。");
    result[field] = text.trim();
  }
  if (!result.theme) throw new Error("请填写故事主题。");
  if (!openingPresets.some(preset => preset.id === result.preset)) throw new Error("请选择开篇方案。");
  if (typeof source.useCustom !== "boolean") throw new Error("请选择提示词模式。");
  result.useCustom = source.useCustom;
  if (result.useCustom && !result.customPrompt) throw new Error("请填写自定义提示词。");
  if (typeof source.words !== "number" || ![1000, 2000, 3000, 6000].includes(source.words)) throw new Error("请选择有效的目标字数。");
  result.words = source.words;
  if (source.language !== undefined && source.language !== "zh" && source.language !== "en") throw new Error("请选择有效的输出语言。");
  result.language = source.language === "en" ? "en" : "zh";
  if (!result.useCustom && result.preset === "three" && source.chapterPlans !== undefined) {
    const plans = source.chapterPlans;
    if (!Array.isArray(plans) || plans.length !== 3 || ![...plans].every((plan): plan is string => typeof plan === "string" && plan.length <= openingChapterPlanLimit)) {
      throw new Error(`前三章细纲格式有误，每章最多 ${openingChapterPlanLimit} 字符。`);
    }
    result.chapterPlans = [plans[0].trim(), plans[1].trim(), plans[2].trim()];
  }
  return result;
}

export function buildOpeningPrompt(input: OpeningInput): string {
  const preset = openingPresets.find(item => item.id === input.preset) ?? openingPresets[0];
  const writeThreeChapters = !input.useCustom && preset.id === "three";
  const planLines = writeThreeChapters && Array.isArray(input.chapterPlans) ? input.chapterPlans.slice(0, 3).flatMap((plan, index) =>
    typeof plan === "string" && plan.trim() ? [input.language === "en" ? `Chapter ${index + 1} plan: ${plan.trim()}` : `第${index + 1}章细纲：${plan.trim()}`] : [],
  ) : [];
  if (input.language === "en") {
    const instructions: Record<string, string> = {
      first: "Write a complete first chapter. Open with a concrete predicament, establish the protagonist through action and dialogue, and end with an unresolved conflict.",
      three: "Write only the first three consecutive chapters. In chapter one a concrete event establishes the protagonist's goal and first conflict. In chapter two the protagonist's choice raises the cost. In chapter three deliver on one promise of the opening and leave the remaining conflict for the next chapter. Give each chapter its own goal, conflict, and closing hook.",
      suspense: "Write the first chapter of a mystery. Start with an unusual incident, plant specific fair-play clues, use a limited viewpoint to create tension, and end with a discovery that changes the reader's interpretation.",
      romance: "Write the first chapter of a romance. Bring the two leads together through a concrete clash of interests, establish their desires and boundaries, and build emotional tension through behavior and subtext.",
    };
    const fields = [
      ["Working title", input.title], ["Theme", input.theme], ["Setting", input.setting],
      ["Tags", input.tags], ["Genre", input.genre], ["Special abilities and limits", input.ability],
      ["Protagonist and core conflict", input.protagonist], ["Additional requirements", input.extra],
    ].filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value}`).join("\n");
    const chapterScope = writeThreeChapters
      ? "\nFollow explicit chapter plans in order. If a plan is missing, use the corresponding opening outline from the linked notes, or infer the opening beat from the brief when no plan is available. Explicit character and world constraints take precedence over a conflicting plan or note. Do not invent new triggers, targets, timing, scope, effects or exceptions for a limited ability. Leave later plot beats and reveals for their intended chapters. Divide the total word target across all three chapters; shorten scenes if needed, but include all three chapters with prose. Start each chapter on a separate line using Chapter 1: Title, Chapter 2: Title, and Chapter 3: Title."
      : "";
    const referenceLabel = writeThreeChapters ? "Linked notes, character profiles, and world rules" : "Reference material for continuity only; do not copy it";
    return `Write an original novel opening in English based on the following brief.\n\n${input.useCustom ? input.customPrompt : instructions[preset.id]}\n\n${[fields, ...planLines].join("\n")}\n\nTarget total length: approximately ${input.words} English words across all chapters.${chapterScope}\nKeep character motivations, world rules and cause and effect consistent. Advance the story through action, dialogue and sensory detail instead of exposition. Use idiomatic English narration and dialogue. Output only English chapter titles and novel prose, without analysis, writing advice or a Chinese translation.${input.context ? `\n\n${referenceLabel}:\n<reference>\n${input.context}\n</reference>` : ""}`;
  }
  const fields = [
    ["书名", input.title], ["主题", input.theme], ["故事背景", input.setting],
    ["标签", input.tags], ["流派", input.genre], ["金手指或特殊能力", input.ability],
    ["主角人设与核心情节", input.protagonist], ["补充信息", input.extra],
  ].filter(([, value]) => value.trim()).map(([label, value]) => `${label}：${value}`).join("\n");
  const chapterScope = writeThreeChapters
    ? "\n按明确给出的细纲依次写作。没单独填写的章节，从关联备忘录中取用对应章纲，缺少章纲时根据故事设定安排本章。细纲或备忘录与明确的人设和世界规则冲突时，以明确设定为准。禁止为受限能力增加触发条件、对象、时机、范围、效果或例外。后续章节的情节和揭示保留到原定章节。将总字数分给三章；字数紧张时缩短单章场景，三章都必须有正文。每章标题单独一行，格式依次为「第1章 章名」「第2章 章名」「第3章 章名」。"
    : "";
  const referenceLabel = writeThreeChapters ? "关联备忘录、人物与世界设定" : "以下是参考资料，仅用于保持设定一致，请勿照抄";
  return `请根据以下设定创作中文小说开篇。\n\n${input.useCustom ? input.customPrompt : preset.instruction}\n\n${[fields, ...planLines].join("\n")}\n\n目标总字数：约 ${input.words} 字（所有章节合计）。${chapterScope}\n保持人物动机、世界规则和因果关系一致。避免用设定说明代替情节；用具体动作、对话和感官细节推进。只输出章节标题与小说正文，不输出分析、写作建议或说明。${input.context ? `\n\n${referenceLabel}：\n<reference>\n${input.context}\n</reference>` : ""}`;
}

export interface OpeningChapter {
  title: string;
  content: string;
}

export function splitOpeningChapters(text: string): OpeningChapter[] | undefined {
  const source = text.trim();
  const headings = [...source.matchAll(/^[ \t]*(?:#{1,6}[ \t]+)?(?:第[ \t]*([0-9一二三四五六七八九十]+)[ \t]*章|Chapter[ \t]+(\d+)\b)[^\r\n]*$/gim)];
  const chineseOrder = ["一", "二", "三"];
  if (headings.length !== 3 || headings[0].index !== 0) return;
  const chapters: OpeningChapter[] = [];
  for (const [index, heading] of headings.entries()) {
    const number = heading[1] || heading[2];
    if (number !== String(index + 1) && number !== chineseOrder[index]) return;
    const content = source.slice((heading.index ?? 0) + heading[0].length, headings[index + 1]?.index).trim();
    if (!content) return;
    chapters.push({ title: heading[0].trim().replace(/^#{1,6}\s+/, ""), content });
  }
  return chapters;
}

export function buildToolPrompt(input: OpeningInput): string {
  if (input.language === "en") return `${input.customPrompt}\n\nOutput language: English. Write every part of the requested result in natural English, including headings and dialogue, even if the task template or source material uses another language.\nTarget length: approximately ${input.words} English words. Follow the requested task format and do not repeat the instructions.${input.context ? `\n\nRelated work, for context only:\n<reference>\n${input.context}\n</reference>` : ""}`;
  return `${input.customPrompt}\n\n目标输出长度：约 ${input.words} 字。以任务要求的格式输出，不要复述指令。${input.context ? `\n\n以下是关联作品的参考资料，请仅用作上下文：\n<reference>\n${input.context}\n</reference>` : ""}`;
}
