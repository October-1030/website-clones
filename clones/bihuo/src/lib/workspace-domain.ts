import { emptyGeoWorkflow, isKnowledgeReady, type GenerationTask, type GenerationTaskInput, type GeoWorkflowData, type QuestionCandidate, type SearchQuestion } from "./geo-workflow";
import { accountKey } from "./publication-plan";
import { buildIndexRequery, checkIndexQueue, indexHistoryKey, isIndexPending, type RequeryMode } from "./indexing-import";
import { isIndexScreenshot } from "./index-screenshot";
import type { Company, CompanyInput, GeoProject, ProjectInput } from "./workspace-data";

export interface WorkspaceSnapshot {
  version: 2;
  revision: number;
  updatedAt: string;
  companies: Company[];
  selectedCompanyId: string;
  selectedProjectId: string;
  workflow: GeoWorkflowData;
  recoveryRecords?: { collection: WorkflowCollection; record: Record<string, unknown>; reason: string }[];
}

export type WorkflowCollection = keyof GeoWorkflowData;
export type WorkflowItem<K extends WorkflowCollection> = GeoWorkflowData[K][number];
export type WorkflowInput<K extends WorkflowCollection> = Omit<WorkflowItem<K>, "id" | "createdAt">;
type Scoped = { companyId?: string; projectId?: string };
type RecordValue = Record<string, unknown>;
const collectionNames: Record<WorkflowCollection, string> = { knowledge: "知识资料", questions: "搜索问题", prompts: "提示词", articles: "文章", publications: "发布任务", indexing: "收录记录", reports: "报告", tasks: "生成任务" };
export const workflowCollections = Object.keys(collectionNames) as WorkflowCollection[];

export function freshSnapshot(): WorkspaceSnapshot {
  return { version: 2, revision: 0, updatedAt: new Date().toISOString(), companies: [], selectedCompanyId: "", selectedProjectId: "", workflow: structuredClone(emptyGeoWorkflow) };
}

function fail(message: string): never { throw new Error(message); }
function isRecord(value: unknown): value is RecordValue { return typeof value === "object" && value !== null && !Array.isArray(value); }
function record(value: unknown, label: string): RecordValue { return isRecord(value) ? value : fail(`${label}必须是对象。`); }
function text(item: RecordValue, key: string, label: string, optional = false) {
  const value = item[key];
  if (optional && value === undefined) return;
  if (typeof value !== "string" || value.length > 2_000_000) fail(`${label}.${key}必须是有效文本。`);
}
function texts(item: RecordValue, key: string, label: string, optional = false) {
  const value = item[key];
  if (optional && value === undefined) return;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.length > 2_000_000)) fail(`${label}.${key}必须是文本数组。`);
}
function boundedText(item: RecordValue, key: string, label: string, max: number) {
  text(item, key, label, true);
  if (typeof item[key] === "string" && item[key].length > max) fail(`${label}.${key}不能超过 ${max} 个字符。`);
}
function validateWebLink(value: string, label: string) {
  let url: URL;
  try { url = new URL(value); } catch { fail(`${label}必须是完整的 HTTP 或 HTTPS 地址。`); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) fail(`${label}必须是 HTTP 或 HTTPS 地址且不能包含登录凭据。`);
}
function operationMetadata(item: RecordValue, label: string) {
  boundedText(item, "batchId", label, 128);
  if (typeof item.batchId === "string" && !item.batchId.trim()) fail(`${label}批次编号不能为空。`);
  boundedText(item, "failureReason", label, 1000);
}
function indexWords(item: RecordValue, key: string, label: string) {
  texts(item, key, label, true);
  const words = (item[key] ?? []) as string[];
  if (words.length > 100 || words.some((word) => !word.trim() || word.length > 100)) fail(`${label}.${key}最多 100 项，每项需为 1–100 个字符。`);
  if (new Set(words).size !== words.length) fail(`${label}.${key}不能重复。`);
  return words;
}
function metadataTags(item: RecordValue, label: string) {
  texts(item, "tags", label, true);
  if (item.tags === undefined) return;
  const tags = item.tags as string[];
  if (tags.length > 50 || tags.some((tag) => !tag.trim() || tag.length > 50)) fail(`${label}标签最多 50 项，每项需为 1–50 个字符。`);
  if (new Set(tags.map((tag) => tag.normalize("NFKC").trim().toLocaleLowerCase())).size !== tags.length) fail(`${label}标签不能重复。`);
}
function questionMetadata(item: RecordValue, label: string) {
  enumeration(item, "type", ["acquisition", "reputation"], label, true);
  boundedText(item, "stage", label, 100);
  boundedText(item, "intent", label, 500);
  boundedText(item, "reasoning", label, 5000);
  metadataTags(item, label);
  texts(item, "knowledgeIds", label, true);
  if (Array.isArray(item.knowledgeIds) && (item.knowledgeIds.some((id) => !id.trim()) || new Set(item.knowledgeIds).size !== item.knowledgeIds.length)) fail(`${label}知识资料关联不能包含空值或重复 ID。`);
}
function date(item: RecordValue, key: string, label: string, optional = false) {
  text(item, key, label, optional);
  if (item[key] !== undefined && !Number.isFinite(Date.parse(item[key] as string))) fail(`${label}.${key}日期无效。`);
}
function enumeration(item: RecordValue, key: string, options: string[], label: string, optional = false) {
  if (optional && item[key] === undefined) return;
  if (!options.includes(item[key] as string)) fail(`${label}.${key}状态无效。`);
}
function base(item: RecordValue, label: string) {
  text(item, "id", label);
  if (!(item.id as string).trim()) fail(`${label}缺少 ID。`);
  date(item, "createdAt", label);
  date(item, "updatedAt", label, true);
}
function list(value: unknown, label: string): unknown[] { return Array.isArray(value) ? value : fail(`${label}必须是数组。`); }

function checkedAccountRoster(value: unknown): NonNullable<GeoProject["accountRoster"]> {
  const rows = list(value, "项目账号名册");
  if (rows.length > 200) fail("每个项目的账号名册最多保存 200 项。");
  const seen = new Set<string>();
  return rows.map((entry) => {
    const row = record(entry, "名册账号");
    if (Object.keys(row).some((key) => key !== "platform" && key !== "account")) fail("名册仅允许保存平台和账号名称。");
    requiredText(row.platform, "平台名称", 1, 50);
    requiredText(row.account, "账号名称", 1, 100);
    const item = { platform: row.platform.trim(), account: row.account.trim() };
    const key = accountKey(item);
    if (seen.has(key)) fail("同一平台内的名册账号不能重复。");
    seen.add(key);
    return item;
  });
}

export function validateCompanies(value: unknown): asserts value is Company[] {
  const ids = new Set<string>();
  const projectIds = new Set<string>();
  for (const entry of list(value, "公司列表")) {
    const company = record(entry, "公司");
    base(company, "公司");
    for (const key of ["name", "description"]) text(company, key, "公司");
    texts(company, "aliases", "公司");
    date(company, "updatedAt", "公司");
    if (ids.has(company.id as string)) fail(`公司 ID 重复：${company.id}`);
    ids.add(company.id as string);
    for (const entry of list(company.projects, "项目列表")) {
      const project = record(entry, "项目");
      base(project, "项目");
      text(project, "name", "项目");
      enumeration(project, "type", ["product", "ip"], "项目");
      texts(project, "keywords", "项目");
      texts(project, "targetWords", "项目");
      if (project.accountRoster !== undefined) checkedAccountRoster(project.accountRoster);
      date(project, "updatedAt", "项目");
      if (projectIds.has(project.id as string)) fail(`项目 ID 重复：${project.id}`);
      projectIds.add(project.id as string);
    }
  }
}

export function validateWorkflow(value: unknown, legacy = false): asserts value is GeoWorkflowData {
  const workflow = record(value, "业务数据");
  const ids = new Set<string>();
  for (const collection of workflowCollections) {
    if (legacy && collection === "tasks" && workflow.tasks === undefined) continue;
    for (const entry of list(workflow[collection], collectionNames[collection])) {
      const label = collectionNames[collection];
      const item = record(entry, label);
      base(item, label);
      if (ids.has(item.id as string)) fail(`业务记录 ID 重复：${item.id}`);
      ids.add(item.id as string);
      const scoped = ["knowledge", "questions", "articles", "tasks"].includes(collection);
      if (collection !== "prompts") { text(item, "companyId", label, !scoped); text(item, "projectId", label, !scoped); }
      switch (collection) {
        case "knowledge":
          for (const key of ["title", "content", "sourceName"]) text(item, key, label);
          enumeration(item, "status", ["ready", "pending", "processing", "failed"], label, true);
          text(item, "error", label, true);
          boundedText(item, "collection", label, 100);
          metadataTags(item, label);
          break;
        case "questions":
          text(item, "text", label);
          enumeration(item, "source", ["ai", "manual"], label);
          questionMetadata(item, label);
          break;
        case "prompts":
          text(item, "name", label); text(item, "content", label);
          break;
        case "articles":
          for (const key of ["title", "content", "questionId", "promptId"]) text(item, key, label);
          enumeration(item, "status", ["pending", "approved", "rejected"], label, true);
          text(item, "folder", label, true); texts(item, "tags", label, true);
          break;
        case "publications":
          for (const key of ["articleId", "platform", "scheduledAt"]) text(item, key, label);
          if (item.scheduledAt && !Number.isFinite(Date.parse(item.scheduledAt as string))) fail("发布计划时间无效。");
          enumeration(item, "status", ["draft", "queued", "paused", "canceled", "failed", "published", "reviewing"], label);
          operationMetadata(item, label);
          boundedText(item, "account", label, 100);
          if (item.failureHistory !== undefined) {
            const history = list(item.failureHistory, "发布失败历史");
            if (history.length > 100) fail("每条发布任务最多保留 100 次失败历史。");
            for (const entry of history) {
              const event = record(entry, "发布失败历史");
              requiredText(event.reason, "发布失败原因", 1, 1000);
              date(event, "at", "发布失败历史");
              if (new Date(event.at as string).toISOString() !== event.at) fail("发布失败历史需使用 ISO 格式的 UTC 时间。");
            }
          }
          boundedText(item, "resultUrl", label, 2048);
          if (item.status === "published" && !item.resultUrl) fail("登记已发布时必须提供发布结果链接。");
          if (item.resultUrl) validateWebLink(item.resultUrl as string, "发布结果链接");
          for (const key of ["views", "interactions", "retries"]) {
            const count = item[key];
            if (count !== undefined && (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)) fail(`${label}.${key}必须是非负安全整数。`);
          }
          break;
        case "indexing": {
          for (const key of ["articleId", "platform", "query", "url"]) text(item, key, label);
          text(item, "evidenceText", label, true);
          if (item.url) validateWebLink(item.url as string, "收录链接");
          enumeration(item, "status", ["included", "not-found", "pending"], label);
          enumeration(item, "recommendation", ["yes", "no", "unknown"], label, true);
          operationMetadata(item, label);
          if (item.failureReason && item.status !== "pending") fail("仅待核验的收录记录可以登记失败原因。");
          date(item, "checkingAt", label, true);
          if (item.checkingAt && (item.status !== "pending" || item.failureReason)) fail("只有待核验的记录可以标记正在核验。");
          if (item.screenshot !== undefined && !isIndexScreenshot(item.screenshot)) fail("收录截图格式无效或文件过大。");
          if (item.requeryRoot !== undefined || item.originalPlatforms !== undefined) {
            requiredText(item.requeryRoot, "原始核验标识", 1, 256);
            texts(item, "originalPlatforms", label);
            const platforms = item.originalPlatforms as string[];
            if (!platforms.includes(item.platform as string) || platforms.length > 100 ||
              platforms.some(name => !name.trim() || name.length > 50) || new Set(platforms).size !== platforms.length) {
              fail("复测的原始平台列表无效。");
            }
          }
          const targets = new Set(indexWords(item, "targetWords", label));
          if (indexWords(item, "matchedWords", label).some((word) => !targets.has(word))) fail("命中词必须来自目标词列表。");
          break;
        }
        case "reports":
          text(item, "title", label); text(item, "content", label);
          enumeration(item, "type", ["diagnosis", "monitor"], label);
          date(item, "periodStart", label, true); date(item, "periodEnd", label, true);
          if (item.periodStart && item.periodEnd && Date.parse(item.periodStart as string) > Date.parse(item.periodEnd as string)) fail("报告开始时间不能晚于结束时间。");
          texts(item, "evidenceIds", label, true);
          if (item.evidenceSnapshot !== undefined) {
            const evidence = list(item.evidenceSnapshot, "报告证据快照");
            if (evidence.length > 5000) fail("每份报告证据快照最多保留 5000 条记录。");
            validateWorkflow({ ...structuredClone(emptyGeoWorkflow), indexing: evidence });
            if (evidence.some((entry) => {
              const frozen = entry as RecordValue;
              return (frozen.companyId || "") !== (item.companyId || "") || (frozen.projectId || "") !== (item.projectId || "");
            })) fail("报告证据快照不能跨公司或项目。");
          }
          if (item.snapshot !== undefined && (!isRecord(item.snapshot) || Object.values(item.snapshot).some((count) => typeof count !== "number" || !Number.isFinite(count) || count < 0))) fail("报告统计快照必须包含有效的非负数字。");
          break;
        case "tasks":
          for (const key of ["label", "input", "result", "error"]) text(item, key, label);
          for (const key of ["candidates", "importedCandidates", "resultIds"]) texts(item, key, label);
          enumeration(item, "kind", ["questions", "article", "report"], label);
          enumeration(item, "status", ["planned", "running", "completed", "failed", "canceled", "interrupted"], label);
          date(item, "updatedAt", label);
          text(item, "ownerId", label, true);
          enumeration(item, "source", ["ai", "manual"], label, true);
          if (item.status === "planned" || item.batchPlanId !== undefined || item.batchItemIndex !== undefined || item.batchTotal !== undefined) {
            boundedText(item, "batchPlanId", label, 128);
            if (item.kind !== "article" || typeof item.batchPlanId !== "string" || !item.batchPlanId.trim() || !Number.isInteger(item.batchTotal) || (item.batchTotal as number) < 1 || (item.batchTotal as number) > 20 || !Number.isInteger(item.batchItemIndex) || (item.batchItemIndex as number) < 0 || (item.batchItemIndex as number) >= (item.batchTotal as number)) fail("文章计划批次编号、篇数或序号无效；每批最多 20 篇，序号从 0 开始。");
          }
          if (item.status === "planned" && (item.result !== "" || (item.resultIds as string[]).length || (item.candidates as string[]).length || (item.importedCandidates as string[]).length)) fail("待执行计划不能包含生成结果。");
          if ((item.importedCandidates as string[]).some((candidate) => !(item.candidates as string[]).includes(candidate))) fail("任务已入库候选项必须来自候选列表。");
          if (item.candidateMetadata !== undefined) {
            const seen = new Set<string>();
            for (const entry of list(item.candidateMetadata, "候选问题信息")) {
              const candidate = record(entry, "候选问题信息");
              text(candidate, "text", "候选问题信息");
              if (item.kind !== "questions" || !(item.candidates as string[]).includes(candidate.text as string) || seen.has(candidate.text as string)) fail("候选问题信息必须唯一对应此问题任务的候选文本。");
              seen.add(candidate.text as string);
              questionMetadata(candidate, "候选问题信息");
            }
          }
      }
    }
  }
}

export function validateSnapshot(value: unknown): asserts value is WorkspaceSnapshot {
  const snapshot = record(value, "工作区备份");
  if (snapshot.version !== 2 || !Number.isSafeInteger(snapshot.revision) || (snapshot.revision as number) < 0) fail("不支持此工作区版本或版本号无效。");
  date(snapshot, "updatedAt", "工作区");
  text(snapshot, "selectedCompanyId", "工作区"); text(snapshot, "selectedProjectId", "工作区");
  validateCompanies(snapshot.companies);
  validateWorkflow(snapshot.workflow);
  const companies = snapshot.companies as Company[];
  const company = companies.find((item) => item.id === snapshot.selectedCompanyId);
  if (snapshot.selectedCompanyId && !company) fail("选中的公司已不存在。");
  if (snapshot.selectedProjectId && !company?.projects.some((project) => project.id === snapshot.selectedProjectId)) fail("选中的项目不属于选中的公司。");
  if (snapshot.recoveryRecords !== undefined) for (const entry of list(snapshot.recoveryRecords, "待恢复记录")) {
    const recovery = record(entry, "待恢复记录");
    if (!workflowCollections.includes(recovery.collection as WorkflowCollection)) fail("待恢复记录集合无效。");
    text(recovery, "reason", "待恢复记录");
    const original = record(recovery.record, "待恢复原始记录");
    validateWorkflow({ ...structuredClone(emptyGeoWorkflow), [recovery.collection as string]: [original] });
  }
}

export function scopeIssue(snapshot: WorkspaceSnapshot, item: Scoped): string {
  if (!item.companyId) return item.projectId ? "项目缺少所属公司" : "";
  const company = snapshot.companies.find((candidate) => candidate.id === item.companyId);
  if (!company) return "所属公司已不存在";
  if (item.projectId && !company.projects.some((project) => project.id === item.projectId)) return "项目不存在或不属于该公司";
  return "";
}

export function assertScope(snapshot: WorkspaceSnapshot, item: Scoped) {
  if (!item.companyId) fail("请先选择有效的公司再保存。");
  const issue = scopeIssue(snapshot, item);
  if (issue) fail(`${issue}，请重新选择公司和项目。`);
}

function sameScope(a: Scoped, b: Scoped, allowCompanyLevel = false) {
  return a.companyId === b.companyId && ((a.projectId || "") === (b.projectId || "") || (allowCompanyLevel && !b.projectId));
}

export function referenceIssues(snapshot: WorkspaceSnapshot) {
  const issues: { key: string; recordId: string; message: string }[] = [];
  const data = snapshot.workflow;
  for (const collection of workflowCollections) {
    if (collection === "prompts") continue;
    for (const value of data[collection]) {
      const item = value as typeof value & Scoped;
      const issue = scopeIssue(snapshot, item);
      if (issue) issues.push({ key: `${collection}:${item.id}:scope`, recordId: item.id, message: `${collectionNames[collection]}“${item.id}”：${issue}` });
    }
  }
  const link = (owner: { id: string } & Scoped, field: string, id: string | undefined, target: ({ id: string } & Scoped) | undefined, allowCompanyLevel = false, global = false) => {
    if (!id) return;
    if (!target || (!global && !sameScope(owner, target, allowCompanyLevel))) issues.push({ key: `${owner.id}:${field}:${id}`, recordId: owner.id, message: `记录“${owner.id}”的 ${field} ${!target ? "引用不存在" : "引用跨越了公司或项目"}。` });
  };
  for (const question of data.questions) for (const id of question.knowledgeIds || []) link(question, "知识资料", id, data.knowledge.find((item) => item.id === id), true);
  for (const article of data.articles) {
    link(article, "搜索问题", article.questionId, data.questions.find((item) => item.id === article.questionId));
    link(article, "提示词", article.promptId, data.prompts.find((item) => item.id === article.promptId), false, true);
  }
  for (const publication of data.publications) {
    if (!publication.articleId) issues.push({ key: `${publication.id}:article-required`, recordId: publication.id, message: "发布任务必须关联文章。" });
    link(publication, "文章", publication.articleId, data.articles.find((item) => item.id === publication.articleId));
  }
  for (const entry of data.indexing) link(entry, "文章", entry.articleId, data.articles.find((item) => item.id === entry.articleId));
  for (const report of data.reports) for (const id of report.evidenceIds || []) link(report, "收录证据", id, data.indexing.find((item) => item.id === id));
  for (const task of data.tasks) {
    const results = task.kind === "questions" ? data.questions : task.kind === "article" ? data.articles : data.reports;
    for (const id of task.resultIds) link(task, "生成结果", id, results.find((item) => item.id === id));
    for (const candidate of task.candidateMetadata || []) for (const id of candidate.knowledgeIds || []) link(task, "候选知识资料", id, data.knowledge.find((item) => item.id === id), true);
  }
  return issues;
}

export function workspaceWarnings(snapshot: WorkspaceSnapshot) {
  const warnings = referenceIssues(snapshot).map((issue) => issue.message);
  if (snapshot.recoveryRecords?.length) warnings.push(`${snapshot.recoveryRecords.length} 条旧记录的关联失效，完整原文已保存到待恢复区；修复关联后可恢复，备份也会包含它们。`);
  for (const collection of workflowCollections) {
    if (collection === "prompts") continue;
    const count = snapshot.workflow[collection].filter((item) => !(item as Scoped).companyId).length;
    if (count) warnings.push(`${count} 条旧${collectionNames[collection]}未归属公司，已保留，仅在全部公司视图显示。`);
  }
  return warnings;
}

export function isolateLegacyReferences(snapshot: WorkspaceSnapshot) {
  for (;;) {
    const issues = referenceIssues(snapshot);
    if (!issues.length) return;
    const ids = new Set(issues.map((issue) => issue.recordId));
    for (const collection of workflowCollections) {
      const items = snapshot.workflow[collection] as { id: string }[];
      for (let index = items.length - 1; index >= 0; index--) if (ids.has(items[index].id)) {
        const item = items[index];
        snapshot.recoveryRecords ||= [];
        snapshot.recoveryRecords.push({ collection, record: structuredClone(item) as Record<string, unknown>, reason: issues.filter((issue) => issue.recordId === item.id).map((issue) => issue.message).join(" ") });
        items.splice(index, 1);
      }
    }
  }
}

export function restoreRecoveryRecord(snapshot: WorkspaceSnapshot, index: number, patch: Record<string, unknown>) {
  const recovery = snapshot.recoveryRecords?.[index];
  if (!recovery) fail("待恢复记录已不存在。");
  if ("id" in patch || "createdAt" in patch || "ownerId" in patch) fail("不能修改原始标识或创建时间。");
  if (recovery.collection === "reports") assertReportEvidenceUnchanged(patch);
  const item = { ...structuredClone(recovery.record), ...patch } as unknown as WorkflowItem<WorkflowCollection>;
  normalizeScope(snapshot, recovery.collection, item);
  (snapshot.workflow[recovery.collection] as WorkflowItem<WorkflowCollection>[]).unshift(item);
  snapshot.recoveryRecords!.splice(index, 1);
}

/** Explicit destructive cleanup only; the UI must request confirmation and offer a backup first. */
export function removeRecoveryRecord(snapshot: WorkspaceSnapshot, index: number) {
  if (!Number.isInteger(index) || index < 0 || !snapshot.recoveryRecords?.[index]) fail("待恢复记录已不存在，请刷新后重试。");
  return snapshot.recoveryRecords.splice(index, 1)[0];
}

export function validateMutation(before: WorkspaceSnapshot, after: WorkspaceSnapshot) {
  validateSnapshot(after);
  const previous = new Set(referenceIssues(before).map((issue) => issue.key));
  const added = referenceIssues(after).filter((issue) => !previous.has(issue.key));
  if (added.length) fail(added.map((issue) => issue.message).join(" "));
}

export function makeId(prefix: string) { return `${prefix}-${crypto.randomUUID()}`; }
function requiredText(value: unknown, label: string, min = 1, max = 2_000_000): asserts value is string {
  if (typeof value !== "string" || value.trim().length < min || value.length > max) fail(`${label}需填写 ${min}–${max} 个字符。`);
}

export function saveCompany(snapshot: WorkspaceSnapshot, input: CompanyInput, id?: string): Company {
  requiredText(input.name, "公司名称", 2, 50); requiredText(input.description, "公司简介", 1, 200);
  if (snapshot.companies.some((company) => company.id !== id && company.name.trim().toLocaleLowerCase() === input.name.trim().toLocaleLowerCase())) fail("同名公司已经存在。");
  const current = id ? snapshot.companies.find((company) => company.id === id) : undefined;
  if (id && !current) fail("公司已不存在，请刷新后重试。");
  const now = new Date().toISOString();
  const result: Company = { id: id || makeId("company"), ...input, name: input.name.trim(), description: input.description.trim(), aliases: [...input.aliases], projects: current?.projects || [], createdAt: current?.createdAt || now, updatedAt: now };
  snapshot.companies = current ? snapshot.companies.map((company) => company.id === id ? result : company) : [result, ...snapshot.companies];
  if (!current) { snapshot.selectedCompanyId = result.id; snapshot.selectedProjectId = ""; }
  return result;
}

export function saveProject(snapshot: WorkspaceSnapshot, companyId: string, input: ProjectInput, id?: string): GeoProject {
  const company = snapshot.companies.find((item) => item.id === companyId);
  if (!company) fail("公司已不存在，请刷新后重试。");
  requiredText(input.name, "项目名称", 2, 50);
  if (!input.keywords.length || !input.targetWords.length || [...input.keywords, ...input.targetWords].some((item) => !item.trim())) fail("请填写项目关键词和目标词。");
  if (company.projects.some((project) => project.id !== id && project.name.trim().toLocaleLowerCase() === input.name.trim().toLocaleLowerCase())) fail("该公司已存在同名项目。");
  const current = id ? company.projects.find((project) => project.id === id) : undefined;
  if (id && !current) fail("项目已不存在或不属于该公司。");
  const now = new Date().toISOString();
  const result: GeoProject = { id: id || makeId("project"), type: input.type, name: input.name.trim(), keywords: [...input.keywords], targetWords: [...input.targetWords], createdAt: current?.createdAt || now, updatedAt: now };
  if (current?.accountRoster) result.accountRoster = structuredClone(current.accountRoster);
  company.projects = current ? company.projects.map((project) => project.id === id ? result : project) : [result, ...company.projects];
  company.updatedAt = now;
  if (!current) { snapshot.selectedCompanyId = companyId; snapshot.selectedProjectId = result.id; }
  return result;
}

export function setAccountRoster(snapshot: WorkspaceSnapshot, companyId: string, projectId: string, items: NonNullable<GeoProject["accountRoster"]>) {
  const company = snapshot.companies.find((entry) => entry.id === companyId);
  if (!company) fail("公司已不存在，请刷新后重试。");
  const project = company.projects.find((entry) => entry.id === projectId);
  if (!project) fail("项目已不存在或不属于该公司。");
  project.accountRoster = checkedAccountRoster(items);
  const now = new Date().toISOString();
  project.updatedAt = now;
  company.updatedAt = now;
  return project.accountRoster;
}

function blockReferences(counts: Partial<Record<WorkflowCollection, number>>, label: string) {
  const details = workflowCollections.filter((key) => counts[key]).map((key) => `${counts[key]} 条${collectionNames[key]}`);
  if (details.length) fail(`无法删除${label}：仍关联 ${details.join("、")}。请先处理关联记录。`);
}

export function removeCompanyOrProject(snapshot: WorkspaceSnapshot, companyId: string, projectId?: string) {
  const company = snapshot.companies.find((item) => item.id === companyId);
  if (!company) fail("公司已不存在。");
  if (projectId && !company.projects.some((project) => project.id === projectId)) fail("项目已不存在或不属于该公司。");
  const counts: Partial<Record<WorkflowCollection, number>> = {};
  for (const collection of workflowCollections) {
    if (collection !== "prompts") counts[collection] = snapshot.workflow[collection].filter((item) => (item as Scoped).companyId === companyId && (!projectId || (item as Scoped).projectId === projectId)).length;
  }
  for (const recovery of snapshot.recoveryRecords || []) if (recovery.record.companyId === companyId && (!projectId || recovery.record.projectId === projectId)) counts[recovery.collection] = (counts[recovery.collection] || 0) + 1;
  blockReferences(counts, projectId ? "项目" : "公司");
  if (projectId) {
    company.projects = company.projects.filter((project) => project.id !== projectId);
    company.updatedAt = new Date().toISOString();
    if (snapshot.selectedCompanyId === companyId && snapshot.selectedProjectId === projectId) snapshot.selectedProjectId = "";
  } else {
    snapshot.companies = snapshot.companies.filter((item) => item.id !== companyId);
    if (snapshot.selectedCompanyId === companyId) { snapshot.selectedCompanyId = ""; snapshot.selectedProjectId = ""; }
  }
}

function normalizeScope<K extends WorkflowCollection>(snapshot: WorkspaceSnapshot, collection: K, item: WorkflowItem<K>) {
  if (collection === "prompts") return;
  const value = item as WorkflowItem<K> & Scoped & { articleId?: string };
  if ((collection === "publications" || collection === "indexing") && value.articleId) {
    const article = snapshot.workflow.articles.find((candidate) => candidate.id === value.articleId);
    if (!article) fail("关联文章已不存在，请重新选择。");
    if (value.companyId !== undefined && value.companyId !== article.companyId) fail("文章不属于所选公司。");
    if (value.projectId !== undefined && value.projectId !== article.projectId) fail("文章不属于所选项目。");
    value.companyId = article.companyId;
    value.projectId = article.projectId;
  }
  assertScope(snapshot, value);
  value.projectId ||= "";
}

function assertReportEvidenceUnchanged(patch: object) {
  if (["snapshot", "evidenceSnapshot", "periodStart", "periodEnd", "evidenceIds"].some((key) => key in patch)) fail("报告统计、证据快照与统计时间范围已冻结，不能修改；请保留原报告并新建更正报告。");
}

function normalizeQuestionMetadata(item: QuestionCandidate) {
  if (item.tags !== undefined) {
    if (!Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== "string")) fail("标签必须是文本数组。");
    const seen = new Set<string>();
    item.tags = item.tags.map((tag) => tag.trim()).filter((tag) => {
      const key = tag.normalize("NFKC").toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  if (item.knowledgeIds !== undefined) {
    if (!Array.isArray(item.knowledgeIds) || item.knowledgeIds.some((id) => typeof id !== "string")) fail("知识资料关联必须是 ID 数组。");
    item.knowledgeIds = [...new Set(item.knowledgeIds)];
  }
}

function normalizeMetadata<K extends WorkflowCollection>(collection: K, item: WorkflowItem<K>) {
  if (collection === "knowledge" || collection === "questions") normalizeQuestionMetadata(item as QuestionCandidate);
  if (collection === "tasks") for (const candidate of (item as GenerationTask).candidateMetadata || []) normalizeQuestionMetadata(candidate);
}

function assertNewKnowledgeLinks(snapshot: WorkspaceSnapshot, next: QuestionCandidate, previous: string[] = []) {
  for (const id of next.knowledgeIds || []) if (!previous.includes(id)) {
    const knowledge = snapshot.workflow.knowledge.find((item) => item.id === id);
    if (!knowledge || !isKnowledgeReady(knowledge)) fail("只能新增关联已就绪且正文非空的知识资料，请先完成资料解析或重试。");
  }
}

function prepareWorkflowItem<K extends WorkflowCollection>(snapshot: WorkspaceSnapshot, collection: K, input: WorkflowInput<K>): WorkflowItem<K> {
  const now = new Date().toISOString();
  const item = { ...structuredClone(input), id: makeId(collection), createdAt: now, updatedAt: now } as WorkflowItem<K>;
  normalizeScope(snapshot, collection, item);
  normalizeMetadata(collection, item);
  if (collection === "questions") assertNewKnowledgeLinks(snapshot, item as SearchQuestion);
  if (collection === "tasks") for (const candidate of (item as GenerationTask).candidateMetadata || []) assertNewKnowledgeLinks(snapshot, candidate);
  if (collection === "questions") requiredText((item as SearchQuestion).text, "搜索问题", 1, 500);
  return item;
}

export function addWorkflowItem<K extends WorkflowCollection>(snapshot: WorkspaceSnapshot, collection: K, input: WorkflowInput<K>): WorkflowItem<K> {
  const item = prepareWorkflowItem(snapshot, collection, input);
  if (collection === "indexing") checkIndexQueue(snapshot.workflow.indexing, [item as WorkflowItem<"indexing">]);
  (snapshot.workflow[collection] as WorkflowItem<K>[]).unshift(item);
  return item;
}

function addOperationBatch<K extends "publications" | "indexing">(snapshot: WorkspaceSnapshot, collection: K, inputs: WorkflowInput<K>[]): WorkflowItem<K>[] {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 100) fail(`每批${collectionNames[collection]}必须包含 1–100 条记录。`);
  const items = inputs.map((input) => prepareWorkflowItem(snapshot, collection, input));
  if (items.some((item) => !sameScope(items[0], item))) fail("同一批记录必须属于同一公司和项目。");
  if (collection === "publications" && items.some((item) => !item.articleId)) fail("发布任务必须关联文章。");
  validateWorkflow({ ...emptyGeoWorkflow, [collection]: items });
  if (collection === "indexing") checkIndexQueue(snapshot.workflow.indexing, items as WorkflowItem<"indexing">[]);
  (snapshot.workflow[collection] as WorkflowItem<K>[]).unshift(...items);
  return items;
}

export function addPublications(snapshot: WorkspaceSnapshot, inputs: WorkflowInput<"publications">[]) {
  return addOperationBatch(snapshot, "publications", inputs);
}

export function addIndexRecords(snapshot: WorkspaceSnapshot, inputs: WorkflowInput<"indexing">[]) {
  return addOperationBatch(snapshot, "indexing", inputs);
}

export function requeryIndexRecords(snapshot: WorkspaceSnapshot, source: WorkflowItem<"indexing">, mode: RequeryMode, expectedPlatforms: string[]) {
  const rows = snapshot.workflow.indexing;
  const current = rows.find(row => row.id === source.id);
  if (!current || !source.projectId || !sameScope(source, current) || current.updatedAt !== source.updatedAt ||
      current.platform !== source.platform || indexHistoryKey(source) !== indexHistoryKey(current)) {
    fail("原核验记录已变更，请重新选择。");
  }
  const inputs = buildIndexRequery(rows, current, mode, crypto.randomUUID());
  if (JSON.stringify(inputs.map(input => input.platform)) !== JSON.stringify(expectedPlatforms)) {
    fail("原平台组合已变化，请重新确认复测范围。");
  }
  return addIndexRecords(snapshot, inputs);
}

export function addQuestions(snapshot: WorkspaceSnapshot, inputs: WorkflowInput<"questions">[]): SearchQuestion[] {
  const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const results: SearchQuestion[] = [];
  for (const input of inputs) {
    assertScope(snapshot, input);
    requiredText(input.text, "搜索问题", 1, 500);
    if (snapshot.workflow.questions.some((item) => sameScope(item, input) && normalize(item.text) === normalize(input.text))) continue;
    results.push(addWorkflowItem(snapshot, "questions", { ...input, text: input.text.trim() }));
  }
  return results;
}

export function updateWorkflowItems<K extends WorkflowCollection>(snapshot: WorkspaceSnapshot, collection: K, ids: string[], patch: Partial<WorkflowItem<K>>) {
  if (!ids.length) fail("请先选择记录。");
  if ("id" in patch || "createdAt" in patch || "ownerId" in patch) fail("不能修改记录标识、创建时间或执行标识。");
  if (collection === "reports") assertReportEvidenceUnchanged(patch);
  const results: WorkflowItem<K>[] = [];
  for (const id of new Set(ids)) {
    const items = snapshot.workflow[collection] as WorkflowItem<K>[];
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) fail("记录已不存在，请刷新后重试。");
    if (collection === "tasks" && "status" in patch && patch.status !== undefined) {
      const task = items[index] as GenerationTask;
      if (task.status === "planned") {
        const plannedPatch = patch as Partial<GenerationTask>;
        if (plannedPatch.result || plannedPatch.resultIds?.length || plannedPatch.candidates?.length || plannedPatch.importedCandidates?.length) fail("尚未执行的计划不能写入生成结果。");
        if (patch.status === "running") fail("请通过启动计划任务操作开始执行，以更新当前页面的执行标识。");
        if (patch.status !== "planned" && patch.status !== "canceled") fail("待执行计划只能启动或取消，不能直接写入生成结果。");
      } else if (patch.status === "planned" || (task.status !== "running" && patch.status !== task.status)) fail("任务已结束，不能覆盖其结果；请新建重试任务。");
    }
    if (collection === "tasks" && ["batchPlanId", "batchItemIndex", "batchTotal"].some((key) => key in patch)) fail("创建后的文章计划批次和序号不能修改。");
    const next = { ...items[index], ...structuredClone(patch), updatedAt: new Date().toISOString() };
    normalizeScope(snapshot, collection, next);
    if (collection === "publications" || collection === "indexing") {
      const previous = items[index] as Scoped;
      if (previous.companyId && !sameScope(previous, next as Scoped)) fail("不能跨公司或项目移动发布任务或收录记录。");
      if (results.length && !sameScope(results[0] as Scoped, next as Scoped)) fail("同一批记录必须属于同一公司和项目。");
    }
    normalizeMetadata(collection, next);
    if (collection === "indexing") {
      const prior = items[index] as WorkflowItem<"indexing">;
      const row = next as WorkflowItem<"indexing">;
      if (!isIndexPending(row)) delete row.checkingAt;
      if (prior.platform !== row.platform || indexHistoryKey(prior) !== indexHistoryKey(row)) {
        delete row.requeryRoot;
        delete row.originalPlatforms;
        delete row.batchId;
      }
      checkIndexQueue(snapshot.workflow.indexing.filter(entry => entry.id !== id), [row]);
    }
    if (collection === "questions") assertNewKnowledgeLinks(snapshot, next as SearchQuestion, (items[index] as SearchQuestion).knowledgeIds);
    if (collection === "tasks") for (const candidate of (next as GenerationTask).candidateMetadata || []) assertNewKnowledgeLinks(snapshot, candidate, (items[index] as GenerationTask).candidateMetadata?.find((existing) => existing.text === candidate.text)?.knowledgeIds);
    items[index] = next;
    results.push(next);
  }
  return results;
}

export function appendQuestionTags(snapshot: WorkspaceSnapshot, ids: string[], tags: string[]): SearchQuestion[] {
  if (!Array.isArray(tags) || !tags.length || tags.some((tag) => typeof tag !== "string" || !tag.trim())) fail("请填写至少一个有效的问题标签。");
  if (!ids.length) fail("请先选择问题。");
  const selected = [...new Set(ids)].map((id) => {
    const question = snapshot.workflow.questions.find((item) => item.id === id);
    if (!question) fail("部分问题已不存在，请刷新后重试。");
    return question;
  });
  return selected.map((question) => updateWorkflowItems(snapshot, "questions", [question.id], { tags: [...(question.tags || []), ...tags] })[0]);
}

export function removeWorkflowItems(snapshot: WorkspaceSnapshot, collection: WorkflowCollection, ids: string[]) {
  const selected = new Set(ids);
  if (!selected.size) fail("请先选择记录。");
  if ([...selected].some((id) => !snapshot.workflow[collection].some((item) => item.id === id))) fail("部分记录已不存在，请刷新后重试。");
  const data = snapshot.workflow;
  const counts: Partial<Record<WorkflowCollection, number>> = {};
  if (collection === "knowledge") {
    counts.questions = data.questions.filter((question) => question.knowledgeIds?.some((id) => selected.has(id))).length;
    counts.tasks = data.tasks.filter((task) => task.candidateMetadata?.some((candidate) => candidate.knowledgeIds?.some((id) => selected.has(id)))).length;
  }
  if (collection === "questions") counts.articles = data.articles.filter((article) => selected.has(article.questionId)).length;
  if (collection === "prompts") counts.articles = data.articles.filter((article) => selected.has(article.promptId)).length;
  if (collection === "articles") {
    counts.publications = data.publications.filter((item) => selected.has(item.articleId)).length;
    counts.indexing = data.indexing.filter((item) => selected.has(item.articleId)).length;
  }
  if (collection === "indexing") counts.reports = data.reports.filter((report) => report.evidenceIds?.some((id) => selected.has(id))).length;
  if (["questions", "articles", "reports"].includes(collection)) counts.tasks = data.tasks.filter((task) => task.resultIds.some((id) => selected.has(id))).length;
  blockReferences(counts, collectionNames[collection]);
  if (collection === "tasks" && data.tasks.some((task) => selected.has(task.id) && task.status === "running")) fail("请先取消运行中的任务，再删除任务记录。");
  const items = data[collection] as { id: string }[];
  for (let index = items.length - 1; index >= 0; index--) if (selected.has(items[index].id)) items.splice(index, 1);
}

export function addGenerationTask(snapshot: WorkspaceSnapshot, input: GenerationTaskInput, ownerId: string): GenerationTask {
  if (input.status === "planned") fail("请通过批量文章计划入口创建待执行任务。");
  return addWorkflowItem(snapshot, "tasks", { status: "running", result: "", error: "", candidates: [], importedCandidates: [], resultIds: [], ...input, ownerId, updatedAt: new Date().toISOString() });
}

export function addPlannedArticleTasks(snapshot: WorkspaceSnapshot, inputs: GenerationTaskInput[]): GenerationTask[] {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 20) fail("每批文章计划必须包含 1–20 篇。");
  const first = inputs[0];
  if (typeof first.batchPlanId !== "string" || !first.batchPlanId.trim() || first.batchPlanId.length > 128) fail("文章计划缺少有效的批次编号。");
  if (snapshot.workflow.tasks.some((task) => task.batchPlanId === first.batchPlanId)) fail("该批次计划已经存在，请勿重复创建。");
  const indexes = new Set<number>();
  for (const input of inputs) {
    assertScope(snapshot, input);
    if (input.kind !== "article" || !sameScope(first, input) || input.batchPlanId !== first.batchPlanId || input.batchTotal !== inputs.length || !Number.isInteger(input.batchItemIndex) || input.batchItemIndex! < 0 || input.batchItemIndex! >= inputs.length || indexes.has(input.batchItemIndex!)) fail("文章计划必须属于同一公司、项目及批次，且篇数和从 0 开始的序号完整唯一。");
    requiredText(input.label, "文章计划名称", 1, 200);
    requiredText(input.input, "文章生成输入");
    if (input.status && input.status !== "planned") fail("新建文章计划必须处于待执行状态。");
    if (input.result || input.resultIds?.length || input.candidates?.length || input.importedCandidates?.length) fail("新建文章计划不能带有既有生成结果。");
    indexes.add(input.batchItemIndex!);
  }
  const created = [...inputs].sort((left, right) => left.batchItemIndex! - right.batchItemIndex!).map((input) => {
    const task = addWorkflowItem(snapshot, "tasks", { ...input, status: "planned", error: "", result: "", resultIds: [], candidates: [], importedCandidates: [], updatedAt: new Date().toISOString() });
    delete task.ownerId;
    return task;
  });
  const ids = new Set(created.map((task) => task.id));
  snapshot.workflow.tasks = [...created, ...snapshot.workflow.tasks.filter((task) => !ids.has(task.id))];
  return created;
}

export function startPlannedTask(snapshot: WorkspaceSnapshot, id: string, ownerId: string): GenerationTask {
  const task = snapshot.workflow.tasks.find((item) => item.id === id);
  if (!task || task.kind !== "article" || task.status !== "planned") fail("只能启动仍处于待执行状态的文章计划。");
  assertScope(snapshot, task);
  requiredText(ownerId, "执行页面标识");
  task.status = "running";
  task.ownerId = ownerId;
  task.error = "";
  task.updatedAt = new Date().toISOString();
  return task;
}

export function cancelPlannedTasks(snapshot: WorkspaceSnapshot, ids: string[]): GenerationTask[] {
  if (!ids.length) fail("请先选择待执行的文章计划。");
  const tasks = [...new Set(ids)].map((id) => snapshot.workflow.tasks.find((task) => task.id === id));
  if (tasks.some((task) => !task || task.kind !== "article" || task.status !== "planned")) fail("所选任务包含已启动、已结束或不存在的计划，本次未取消任何任务。请刷新后只选择待执行计划。");
  return (tasks as GenerationTask[]).map((task) => updateWorkflowItems(snapshot, "tasks", [task.id], { status: "canceled", error: "用户取消了尚未执行的文章计划。" })[0]);
}

export function updateGenerationTask(snapshot: WorkspaceSnapshot, id: string, patch: Partial<GenerationTask>): GenerationTask {
  const task = snapshot.workflow.tasks.find((item) => item.id === id);
  if (!task) fail("任务已不存在。");
  return updateWorkflowItems(snapshot, "tasks", [id], patch)[0];
}

/** Only call abandoned mode after acquiring the exclusive workspace writer lock. */
export function interruptGenerationTasks(snapshot: WorkspaceSnapshot, ownerId: string, mode: "own" | "abandoned") {
  let count = 0;
  for (const task of snapshot.workflow.tasks) {
    const matches = mode === "own" ? task.ownerId === ownerId : task.ownerId !== ownerId;
    if (task.status !== "running" || !matches) continue;
    task.status = "interrupted";
    task.error = mode === "own" ? "页面刷新或关闭导致生成中断，请创建重试任务。" : "原执行页面已关闭或中断，没有收到完成结果。请创建重试任务。";
    task.updatedAt = new Date().toISOString();
    count += 1;
  }
  return count;
}

export function importTaskCandidates(snapshot: WorkspaceSnapshot, taskId: string, texts: string[]) {
  const task = snapshot.workflow.tasks.find((item) => item.id === taskId);
  if (!task || task.kind !== "questions" || task.status !== "completed") fail("只能从已完成的问题任务中确认入库。");
  const selected = [...new Set(texts)];
  if (!selected.length || selected.some((text) => !task.candidates.includes(text))) fail("请选择有效的候选问题。");
  const pending = selected.filter((text) => !task.importedCandidates.includes(text));
  const source = task.source || (!task.input.trim() || task.label.includes("手动候选") ? "manual" : "ai");
  const created = addQuestions(snapshot, pending.map((text) => ({ ...task.candidateMetadata?.find((candidate) => candidate.text === text), text, source, companyId: task.companyId, projectId: task.projectId })));
  const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const existing = snapshot.workflow.questions.filter((question) => sameScope(question, task) && pending.some((text) => normalize(text) === normalize(question.text)));
  task.importedCandidates = [...new Set([...task.importedCandidates, ...pending])];
  task.resultIds = [...new Set([...task.resultIds, ...existing.map((item) => item.id)])];
  task.updatedAt = new Date().toISOString();
  return created;
}

export function completeContentTask<K extends "articles" | "reports">(snapshot: WorkspaceSnapshot, taskId: string, collection: K, input: WorkflowInput<K>): WorkflowItem<K> {
  const task = snapshot.workflow.tasks.find((item) => item.id === taskId);
  if (!task || task.kind !== (collection === "articles" ? "article" : "report")) fail("生成任务与保存内容不匹配。");
  if (task.status !== "running") fail("任务已结束或取消，未保存迟到的生成结果。");
  if (!sameScope(task, input)) fail("生成结果的公司或项目与任务不一致。");
  const created = addWorkflowItem(snapshot, collection, input);
  task.status = "completed";
  task.result = created.content;
  task.resultIds = [created.id];
  task.error = "";
  task.updatedAt = new Date().toISOString();
  return created;
}
