import type { GenerationTask, SearchQuestion } from "./geo-workflow";

export interface ArticleBatchEntry {
  kind: "article";
  label: string;
  title: string;
  prompt: string;
  questionId: string;
  promptId: string;
  batchPlanId: string;
  batchItemIndex: number;
  batchTotal: number;
  batchLabel: string;
}

export function buildArticleBatchPlan(input: { id: string; label: string; questionIds: string[]; questions: SearchQuestion[]; perQuestion: number; promptId: string; writingPrompt: string; scopeContext: string; knowledgeContext: string }): ArticleBatchEntry[] {
  const label = input.label.trim();
  if (!label || label.length > 60) throw new Error("批量计划名称不能为空，且最多 60 个字符。");
  const ids = [...new Set(input.questionIds)];
  if (!ids.length) throw new Error("请至少选择一个搜索问题。");
  if (!Number.isInteger(input.perQuestion) || input.perQuestion < 1 || input.perQuestion > 20) throw new Error("每个问题的篇数必须为 1～20 的整数。");
  if (ids.length * input.perQuestion > 20) throw new Error("一个批量计划最多 20 篇，请减少问题或每题篇数。");
  const questions = ids.map((id) => {
    const question = input.questions.find((item) => item.id === id);
    if (!question) throw new Error("所选问题已不在当前工作范围，请重新选择。");
    return question;
  });
  if (!input.knowledgeContext.trim()) throw new Error("请至少选择一份可用知识资料。");
  const total = questions.length * input.perQuestion;
  return questions.flatMap((question, questionIndex) => Array.from({ length: input.perQuestion }, (_, variant) => {
    const title = `${question.text.slice(0, 185)}${input.perQuestion > 1 ? `（第 ${variant + 1} 篇）` : ""}`;
    return {
      kind: "article" as const, label: `${label} · ${questionIndex * input.perQuestion + variant + 1}/${total}`, title,
      questionId: question.id, promptId: input.promptId,
      batchPlanId: input.id, batchItemIndex: questionIndex * input.perQuestion + variant, batchTotal: total, batchLabel: label,
      prompt: `根据真实资料写一篇中文 GEO 文章，直接输出完整标题和正文，不输出内部思考，不编造事实。资料不足需说明。\n搜索问题：${question.text.slice(0, 200)}\n这是该问题的第 ${variant + 1}/${input.perQuestion} 篇，请采用明确的独立侧重点，避免凭空补充事实。\n写作要求：${input.writingPrompt.slice(0, 650)}\n${input.scopeContext.slice(0, 500)}\n${input.knowledgeContext}`,
    };
  }));
}

interface BatchMetadata { id: string; index: number; total: number; label: string }
export function taskBatchMetadata(task: GenerationTask): BatchMetadata | null {
  let input: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(task.input); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) input = parsed as Record<string, unknown>; } catch { /* Non-batch legacy tasks have no metadata. */ }
  const fields = task as GenerationTask & { batchPlanId?: string; batchItemIndex?: number; batchTotal?: number };
  const id = fields.batchPlanId || input.batchPlanId;
  const index = fields.batchItemIndex ?? input.batchItemIndex;
  const total = fields.batchTotal ?? input.batchTotal;
  if (typeof id !== "string" || !id || !Number.isInteger(index) || !Number.isInteger(total) || typeof index !== "number" || typeof total !== "number" || total < 1 || total > 20 || index < 0 || index >= total) return null;
  return { id, index, total, label: typeof input.batchLabel === "string" && input.batchLabel ? input.batchLabel : "文章批量计划" };
}

export interface ArticleBatchGroup {
  id: string;
  label: string;
  total: number;
  tasks: GenerationTask[];
  items: { index: number; task: GenerationTask }[];
  completed: number;
  failed: number;
  canceled: number;
  planned: number;
  running: number;
  missing: number;
  next: GenerationTask | undefined;
}

export function groupArticleBatches(tasks: GenerationTask[]): ArticleBatchGroup[] {
  const groups = new Map<string, { label: string; total: number; tasks: GenerationTask[]; slots: Map<number, GenerationTask[]> }>();
  for (const task of tasks) {
    if (task.kind !== "article") continue;
    const metadata = taskBatchMetadata(task);
    if (!metadata) continue;
    const key = `${task.companyId}:${task.projectId}:${metadata.id}`;
    let group = groups.get(key);
    if (!group) { group = { label: metadata.label, total: metadata.total, tasks: [], slots: new Map() }; groups.set(key, group); }
    group.tasks.push(task);
    group.slots.set(metadata.index, [...(group.slots.get(metadata.index) || []), task]);
  }
  return [...groups.entries()].map(([id, group]) => {
    const items = [...group.slots.entries()].map(([index, candidates]) => {
      const newest = [...candidates].sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
      const task = newest.find((item) => item.status === "completed") || newest.find((item) => item.status === "running") || newest[0];
      return { index, task };
    }).sort((a, b) => a.index - b.index);
    const count = (status: string) => items.filter((item) => item.task.status === status).length;
    const failed = count("failed") + count("interrupted");
    const canceled = count("canceled");
    const running = count("running");
    const missing = Math.max(0, group.total - items.length);
    return { id, label: group.label, total: group.total, tasks: group.tasks, items, completed: count("completed"), failed, canceled, planned: count("planned"), running, missing, next: !failed && !canceled && !running && !missing ? items.find((item) => item.task.status === "planned")?.task : undefined };
  });
}
