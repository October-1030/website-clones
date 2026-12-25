export interface KnowledgeDocument {
  id: string;
  title: string;
  content: string;
  sourceName: string;
  companyId: string;
  projectId: string;
  createdAt: string;
  updatedAt?: string;
  status?: "ready" | "pending" | "processing" | "failed";
  error?: string;
  collection?: string;
  tags?: string[];
}

export interface SearchQuestion {
  id: string;
  text: string;
  source: "ai" | "manual";
  companyId: string;
  projectId: string;
  createdAt: string;
  updatedAt?: string;
  type?: "acquisition" | "reputation";
  stage?: string;
  knowledgeIds?: string[];
  tags?: string[];
  intent?: string;
  reasoning?: string;
}

export type QuestionCandidate = Pick<SearchQuestion, "text" | "type" | "stage" | "knowledgeIds" | "tags" | "intent" | "reasoning">;

export interface WritingPrompt {
  id: string;
  name: string;
  content: string;
  createdAt: string;
  updatedAt?: string;
}

export interface GeneratedArticle {
  id: string;
  title: string;
  content: string;
  questionId: string;
  promptId: string;
  companyId: string;
  projectId: string;
  createdAt: string;
  updatedAt?: string;
  status?: "pending" | "approved" | "rejected";
  folder?: string;
  tags?: string[];
}

export interface PublicationTask {
  id: string;
  articleId: string;
  platform: string;
  scheduledAt: string;
  status: "draft" | "queued" | "paused" | "canceled" | "failed" | "published" | "reviewing";
  account?: string;
  batchId?: string;
  failureReason?: string;
  failureHistory?: { reason: string; at: string }[];
  resultUrl?: string;
  views?: number;
  interactions?: number;
  retries?: number;
  createdAt: string;
  updatedAt?: string;
  companyId?: string;
  projectId?: string;
}

export interface IndexRecord {
  id: string;
  articleId: string;
  platform: string;
  query: string;
  url: string;
  status: "included" | "not-found" | "pending";
  createdAt: string;
  updatedAt?: string;
  companyId?: string;
  projectId?: string;
  evidenceText?: string;
  targetWords?: string[];
  matchedWords?: string[];
  batchId?: string;
  recommendation?: "yes" | "no" | "unknown";
  failureReason?: string;
  screenshot?: string;
  checkingAt?: string;
  requeryRoot?: string;
  originalPlatforms?: string[];
}

export interface GeoReport {
  id: string;
  type: "diagnosis" | "monitor";
  title: string;
  content: string;
  createdAt: string;
  updatedAt?: string;
  companyId?: string;
  projectId?: string;
  periodStart?: string;
  periodEnd?: string;
  evidenceIds?: string[];
  evidenceSnapshot?: IndexRecord[];
  snapshot?: Record<string, number>;
}

export interface GenerationTask {
  id: string;
  kind: "questions" | "article" | "report";
  label: string;
  companyId: string;
  projectId: string;
  status: "planned" | "running" | "completed" | "failed" | "canceled" | "interrupted";
  input: string;
  result: string;
  error: string;
  candidates: string[];
  importedCandidates: string[];
  resultIds: string[];
  createdAt: string;
  updatedAt: string;
  /** Identifies the page executing a request, so another tab does not interrupt it. */
  ownerId?: string;
  source?: "ai" | "manual";
  candidateMetadata?: QuestionCandidate[];
  batchPlanId?: string;
  /** Zero-based index within the original batch plan. */
  batchItemIndex?: number;
  batchTotal?: number;
}

export type GenerationTaskInput = Pick<GenerationTask, "kind" | "label" | "companyId" | "projectId" | "input"> & Partial<Omit<GenerationTask, "id" | "createdAt" | "updatedAt">>;

export interface GeoWorkflowData {
  knowledge: KnowledgeDocument[];
  questions: SearchQuestion[];
  prompts: WritingPrompt[];
  articles: GeneratedArticle[];
  publications: PublicationTask[];
  indexing: IndexRecord[];
  reports: GeoReport[];
  tasks: GenerationTask[];
}

export const emptyGeoWorkflow: GeoWorkflowData = {
  knowledge: [],
  questions: [],
  prompts: [],
  articles: [],
  publications: [],
  indexing: [],
  reports: [],
  tasks: [],
};

/** Empty scope means all records; unassigned legacy records never leak into a selected company. */
export function selectWorkflow(data: GeoWorkflowData, companyId = "", projectId = ""): GeoWorkflowData {
  const matches = (item: { companyId?: string; projectId?: string }) => (!companyId || item.companyId === companyId) && (!projectId || item.projectId === projectId);
  return {
    knowledge: data.knowledge.filter((item) => (!companyId || item.companyId === companyId) && (!projectId || item.projectId === projectId || (Boolean(companyId) && !item.projectId))),
    questions: data.questions.filter(matches),
    prompts: data.prompts,
    articles: data.articles.filter(matches),
    publications: data.publications.filter(matches),
    indexing: data.indexing.filter(matches),
    reports: data.reports.filter(matches),
    tasks: data.tasks.filter(matches),
  };
}

/** Legacy documents without a status were already imported as plain text. */
export function isKnowledgeReady(document: KnowledgeDocument) {
  return (document.status === undefined || document.status === "ready") && document.content.trim().length > 0;
}

export interface KnowledgeFilters {
  search?: string;
  collection?: string;
  tags?: string[];
  status?: NonNullable<KnowledgeDocument["status"]> | "all";
  readyOnly?: boolean;
}

function normalizeFilter(value: string) { return value.normalize("NFKC").trim().toLocaleLowerCase(); }
function matchesTags(tags: string[] | undefined, selected: string[] | undefined) {
  const existing = new Set((tags || []).map(normalizeFilter));
  return (selected || []).every((tag) => existing.has(normalizeFilter(tag)));
}

/** Pass the knowledge list returned by selectWorkflow so filtering retains its company/project scope. */
export function filterKnowledgeDocuments(items: KnowledgeDocument[], filters: KnowledgeFilters = {}) {
  const search = normalizeFilter(filters.search || "");
  return items.filter((item) => (!filters.readyOnly || isKnowledgeReady(item))
    && (!filters.status || filters.status === "all" || (item.status || "ready") === filters.status)
    && (filters.collection === undefined || normalizeFilter(item.collection || "") === normalizeFilter(filters.collection))
    && matchesTags(item.tags, filters.tags)
    && (!search || [item.title, item.sourceName, item.collection || "", ...(item.tags || [])].some((value) => normalizeFilter(value).includes(search))));
}

export interface QuestionFilters {
  search?: string;
  type?: NonNullable<SearchQuestion["type"]> | "all";
  stage?: string;
  tags?: string[];
  knowledgeId?: string;
  unlinkedOnly?: boolean;
}

/** Pass a scoped question list; selected tags use intersection (all requested tags). */
export function filterSearchQuestions(items: SearchQuestion[], filters: QuestionFilters = {}) {
  const search = normalizeFilter(filters.search || "");
  return items.filter((item) => (!filters.type || filters.type === "all" || item.type === filters.type)
    && (!filters.stage || filters.stage === "all" || item.stage === filters.stage)
    && matchesTags(item.tags, filters.tags)
    && (!filters.knowledgeId || item.knowledgeIds?.includes(filters.knowledgeId))
    && (!filters.unlinkedOnly || !item.knowledgeIds?.length)
    && (!search || [item.text, item.intent || "", item.reasoning || "", ...(item.tags || [])].some((value) => normalizeFilter(value).includes(search))));
}

export function parseGeneratedQuestions(reply: string, limit: number) {
  const lines = reply
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "").trim())
    .filter((line) => line.length >= 4 && line.length <= 180);
  return [...new Set(lines)].slice(0, limit);
}

export async function requestWorkflowGeneration(prompt: string, signal?: AbortSignal) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: prompt }] }),
    signal,
  });
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new Error(`本机生成接口未返回有效数据（HTTP ${response.status}），请检查服务是否正常启动后重试。已保留任务输入。`); }
  if (!response.ok || typeof payload !== "object" || payload === null || !("reply" in payload) || typeof payload.reply !== "string") {
    const message = typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "object" && payload.error !== null && "message" in payload.error && typeof payload.error.message === "string" ? payload.error.message : "MiniMax 生成失败，请稍后再试。";
    throw new Error(message);
  }
  return payload.reply.trim();
}
