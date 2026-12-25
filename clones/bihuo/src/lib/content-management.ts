import type { GeneratedArticle, KnowledgeDocument, PublicationTask, SearchQuestion } from "./geo-workflow";

export const questionStages = [
  { value: "awareness", label: "认知" },
  { value: "exploration", label: "探索" },
  { value: "comparison", label: "比较" },
  { value: "decision", label: "决策" },
] as const;

const stageAliases: Record<string, string> = { 认知: "awareness", 探索: "exploration", 比较: "comparison", 决策: "decision", 未分类: "" };
const normalized = (value: string) => value.trim().toLocaleLowerCase();
export function normalizeQuestionStage(stage = "") { return stageAliases[stage] ?? normalized(stage); }
export function questionStageLabel(stage = "") { return questionStages.find((item) => item.value === normalizeQuestionStage(stage))?.label || stage || "未分类"; }

export function parseContentTags(value: string) {
  const tags: string[] = [];
  for (const raw of value.split(/[、,，\n]/)) {
    const tag = raw.trim();
    if (!tag || tags.some((item) => normalized(item) === normalized(tag))) continue;
    if (tag.length > 40) throw new Error("单个标签最多 40 个字符。");
    tags.push(tag);
  }
  if (tags.length > 20) throw new Error("最多可保存 20 个标签。");
  return tags;
}

export function filterQuestions(items: SearchQuestion[], filter: { query?: string; type?: string; stage?: string; tag?: string }) {
  return items.filter((item) => (!filter.query || normalized(`${item.text} ${(item.tags || []).join(" ")}`).includes(normalized(filter.query)))
    && (!filter.type || (item.type || "acquisition") === filter.type)
    && (!filter.stage || (filter.stage === "unclassified" ? !normalizeQuestionStage(item.stage) : normalizeQuestionStage(item.stage) === filter.stage))
    && (!filter.tag || (item.tags || []).some((tag) => normalized(tag) === normalized(filter.tag || ""))));
}

export interface ArticleFilter { query?: string; folder?: string; status?: string; tag?: string; startDate?: string; endDate?: string; queue?: string }
export function filterArticles(items: GeneratedArticle[], publications: PublicationTask[], filter: ArticleFilter) {
  const first = filter.startDate ? new Date(`${filter.startDate}T00:00:00`).getTime() : -Infinity;
  const last = filter.endDate ? new Date(`${filter.endDate}T23:59:59.999`).getTime() : Infinity;
  if (Number.isNaN(first) || Number.isNaN(last) || first > last) return [];
  return items.filter((item) => {
    const created = new Date(item.createdAt).getTime();
    const queues = publications.filter((entry) => entry.articleId === item.id && entry.companyId === item.companyId && entry.projectId === item.projectId);
    return (!filter.query || normalized(`${item.title} ${item.content} ${(item.tags || []).join(" ")}`).includes(normalized(filter.query)))
      && (!filter.folder || (item.folder || "未分组") === filter.folder)
      && (!filter.status || (item.status || "pending") === filter.status)
      && (!filter.tag || (item.tags || []).some((tag) => normalized(tag) === normalized(filter.tag || "")))
      && created >= first && created <= last
      && (!filter.queue || (filter.queue === "none" ? queues.length === 0 : queues.some((entry) => entry.status === filter.queue)));
  });
}

export const articleImportAccept = ".txt,.md,.markdown,.docx";
export function selectedKnowledgeContext(documents: KnowledgeDocument[], ids: string[]) {
  const selected = new Set(ids.slice(0, 10));
  const usable = documents.filter((item) => selected.has(item.id) && (item.status === undefined || item.status === "ready") && item.content.trim()).slice(0, 10);
  if (!usable.length) throw new Error("请至少选择一份可用于生成的知识资料。");
  // Reserve room for the title, question, writing prompt and company/project context.
  const perDocument = Math.floor(1600 / usable.length);
  return `本次所选知识资料（共 ${usable.length} 份，正文节选）：\n${usable.map((item) => `【${item.title.slice(0, 50)}】${item.content.slice(0, perDocument)}`).join("\n")}`;
}
export function prepareArticleImport(fileName: string, byteLength: number, content: string) {
  if (!/\.(txt|md|markdown|docx)$/i.test(fileName)) throw new Error("支持 TXT / Markdown / DOCX 导入；DOC 和 PDF 请先转为支持格式。");
  if (!Number.isFinite(byteLength) || byteLength < 0 || byteLength > 10 * 1024 * 1024) throw new Error("单文件最大 10 MiB。");
  if (content.includes("\0")) throw new Error("文件包含二进制内容，无法作为文本导入。");
  const body = content.replace(/^\uFEFF/, "");
  if (body.trim().length < 10) throw new Error("文章正文至少 10 个字符。");
  if (body.length > 100000) throw new Error("本机文章最多 100000 字符，请拆分后导入；不会自动截断。");
  const heading = body.split(/\r?\n/).find((line) => /^\s{0,3}#\s+\S/.test(line));
  const stem = fileName.replace(/\.[^.]+$/, "").trim();
  const title = (heading?.replace(/^\s{0,3}#\s+/, "").replace(/\s+#+\s*$/, "").trim() || (stem.length < 2 ? `导入：${stem}` : stem)).slice(0, 200);
  return { title, content: body };
}

export function prepareArticleCopy(item: GeneratedArticle): Omit<GeneratedArticle, "id" | "createdAt" | "updatedAt"> {
  return { title: `${item.title.slice(0, 196)}（副本）`, content: item.content, companyId: item.companyId, projectId: item.projectId, questionId: item.questionId, promptId: item.promptId, folder: item.folder || "未分组", tags: [...(item.tags || [])], status: "pending" };
}
