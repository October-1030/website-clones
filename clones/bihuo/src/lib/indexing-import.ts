import type { IndexRecord } from "./geo-workflow";

export type IndexInput = Omit<IndexRecord, "id" | "createdAt" | "updatedAt">;
export type ManualIndexRow = { query: string; targets: string };
export type RequeryMode = "platform" | "question";
type Recommendation = NonNullable<IndexRecord["recommendation"]>;

export const indexingTemplate = [
  "问题,目标词,平台,回答,引用链接,是否推荐,失败原因",
  '哪些工具值得了解？,示例品牌|品牌 A,DeepSeek,"这段回答提到示例品牌,没有给出推荐。",https://example.com/article,否,',
  "哪家提供服务？,示例品牌,豆包,,,,",
  "价格如何？,示例品牌,Kimi,,,,查询超时",
].join("\r\n");

export function normalizeIndexText(value: string) {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function parseTargetWords(value: string) {
  const words = new Map<string, string>();
  for (const raw of value.split(/[,，、;；|\n]/)) {
    const word = raw.trim();
    if (!word) continue;
    const key = normalizeIndexText(word);
    if (!key || word.length > 100) throw new Error("每个目标词需包含文字或数字，长度不超过 100 字。");
    if (!words.has(key)) words.set(key, word);
    if (words.size > 100) throw new Error("每条记录最多填写 100 个目标词。");
  }
  return [...words.values()];
}

export function matchTargetWords(text: string, words: string[]): string[] {
  const answer = normalizeIndexText(text);
  return words.filter(word => {
    const key = normalizeIndexText(word);
    return key && answer.includes(key);
  });
}

export function assessAnswer(words: string[], text: string, failure: string, manual: IndexRecord["status"] = "pending") {
  const matchedWords = failure ? [] : matchTargetWords(text, words);
  const status: IndexRecord["status"] = failure ? "pending" : !words.length ? manual :
    !text.trim() ? "pending" : matchedWords.length ? "included" : "not-found";
  return { matchedWords, status };
}

function normalizeTask(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function pendingKey(row: IndexInput) {
  return JSON.stringify([row.companyId || "", row.projectId || "", normalizeTask(row.query), normalizeTask(row.platform)]);
}

export function isIndexPending(row: IndexInput) {
  return row.status === "pending" && !row.failureReason;
}

// Only check writes. Older workspaces may already contain duplicates, which
// must remain readable and individually resolvable.
export function checkIndexQueue(current: IndexInput[], incoming: IndexInput[]) {
  const keys = new Set(current.filter(isIndexPending).map(pendingKey));
  for (const row of incoming) {
    if (!isIndexPending(row)) continue;
    const key = pendingKey(row);
    if (keys.has(key)) throw new Error(`「${row.query}」在 ${row.platform} 已经排队或正在核验。请先完成现有记录。`);
    keys.add(key);
  }
}

export function buildManualIndexBatch(rows: ManualIndexRow[], platforms: string[]): IndexInput[] {
  const inputs: IndexInput[] = [];
  for (const [i, row] of rows.entries()) {
    const query = row.query.trim();
    if (!query && !row.targets.trim()) continue;
    try {
      if (!query || query.length > 300 || /[\n\r]/.test(query)) throw new Error("请填写 1–300 字的问题，一行一题。");
      const targetWords = parseTargetWords(row.targets);
      if (!targetWords.length) throw new Error("请填写这道题的目标词。");
      if (!platforms.length) throw new Error("请选择待查平台。");
      for (const platform of new Set(platforms)) {
        if (!platform.trim() || platform.length > 50) throw new Error("平台名称需为 1–50 字。");
        inputs.push({ articleId: "", query, platform, targetWords, matchedWords: [], url: "", status: "pending", recommendation: "unknown" });
        if (inputs.length > 100) throw new Error("一次最多生成 100 条记录，请减少问题或平台数量。");
      }
    } catch (error) {
      throw new Error(`第 ${i + 1} 行：${error instanceof Error ? error.message : "题目无效。"}`);
    }
  }
  if (!inputs.length) throw new Error("请至少填写一行问题和目标词。");
  checkIndexQueue([], inputs);
  return inputs;
}

// Legacy batches have no task identifier. Different questions (or target sets)
// in the same import must not lend platforms or results to one another.
export function indexHistoryKey(row: IndexRecord) {
  return JSON.stringify([row.companyId || "", row.projectId || "", row.requeryRoot || row.batchId || row.id,
    row.articleId, normalizeTask(row.query), (row.targetWords || []).map(normalizeIndexText).sort()]);
}

export function indexHistories(rows: IndexRecord[]) {
  const groups = new Map<string, IndexRecord[]>();
  for (const row of rows) {
    const key = indexHistoryKey(row);
    const history = groups.get(key);
    if (history) history.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function questionPlatforms(source: IndexRecord, history: IndexRecord[]) {
  if (source.originalPlatforms?.length) return source.originalPlatforms;
  const names = new Map<string, string>();
  for (const row of history) {
    if (!row.requeryRoot) names.set(normalizeTask(row.platform), row.platform);
  }
  return names.size ? [...names.values()] : [source.platform];
}

export function buildIndexRequery(rows: IndexRecord[], source: IndexRecord, mode: RequeryMode, batchId: string): IndexInput[] {
  const key = indexHistoryKey(source);
  const originalPlatforms = questionPlatforms(source, rows.filter(row => indexHistoryKey(row) === key));
  const platforms = mode === "platform" ? [source.platform] : originalPlatforms;
  return platforms.map(platform => ({
    batchId, companyId: source.companyId, projectId: source.projectId, articleId: source.articleId,
    query: source.query, targetWords: [...(source.targetWords || [])], platform,
    requeryRoot: source.requeryRoot || source.batchId || source.id, originalPlatforms: [...originalPlatforms],
    status: "pending", url: "", matchedWords: [], recommendation: "unknown",
  }));
}

export function summarizeIndexing(rows: IndexInput[]) {
  const metrics = {
    manualEvidence: rows.length, manualIncluded: 0, manualNotFound: 0, manualPending: 0,
    keywordHits: 0, keywordMisses: 0, citationLinks: 0, recommended: 0, notRecommended: 0, failedChecks: 0,
  };
  for (const item of rows) {
    if (item.failureReason) metrics.failedChecks++;
    else if (item.status === "pending") metrics.manualPending++;
    else if (item.targetWords?.length) {
      if (item.status === "included") metrics.keywordHits++;
      else metrics.keywordMisses++;
    } else if (item.status === "included") metrics.manualIncluded++;
    else metrics.manualNotFound++;
    if (item.url) metrics.citationLinks++;
    if (item.recommendation === "yes") metrics.recommended++;
    if (item.recommendation === "no") metrics.notRecommended++;
  }
  return metrics;
}

function parseTable(raw: string): string[][] {
  if (raw.length > 2_000_000 || /[\u0000\ufffd]/u.test(raw)) throw new Error("请提供有效的 UTF-8 表格，最多 200 万字。");
  const source = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^\n+/, "");
  const separator = source.split("\n", 1)[0].includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (source[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === separator || ch === "\n") {
      row.push(cell.trim());
      if (row.length > 7) throw new Error("每行最多 7 列，含英文逗号的 CSV 单元格请用双引号包裹。");
      if (ch === "\n") {
        if (row.some(Boolean)) rows.push(row);
        if (rows.length > 101) throw new Error("一次最多导入 100 条记录。");
        row = [];
      }
      closed = false;
      cell = "";
    } else if (ch === '"' && !closed && !cell) quoted = true;
    else if (closed || ch === '"') throw new Error(`第 ${rows.length + 1} 行引号格式错误。`);
    else cell += ch;
  }
  if (quoted) throw new Error("表格有未闭合的双引号。");
  return rows;
}

const aliases = {
  query: ["问题", "查询问题", "问题词", "query", "question"],
  targets: ["目标词", "品牌词", "关键词", "targetwords"],
  platform: ["平台", "AI 平台", "platform"],
  answer: ["回答", "回答原文", "证据原文", "answer", "evidencetext"],
  url: ["引用链接", "引用URL", "引用 URL", "url"],
  recommendation: ["是否推荐", "推荐", "人工推荐", "recommendation"],
  failure: ["失败原因", "failurereason"],
};

type Field = keyof typeof aliases;

function parseRecommendation(raw: string): Recommendation {
  if (["是", "推荐", "已推荐", "yes"].includes(raw.toLowerCase())) return "yes";
  if (["否", "未推荐", "不推荐", "no"].includes(raw.toLowerCase())) return "no";
  if (["", "待核验", "未知", "未判定", "unknown"].includes(raw.toLowerCase())) return "unknown";
  throw new Error("是否推荐请填是、否或留空。");
}

function citationUrl(raw: string) {
  if (!raw) return "";
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("引用链接格式无效。"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2000) {
    throw new Error("引用链接需为不含登录信息的 HTTP 或 HTTPS 地址，最多 2000 字。");
  }
  return url.href;
}

export function buildIndexBatch(
  raw: string,
  options: { mode: "plan" | "table"; targets: string; platforms: string[] },
): IndexInput[] {
  if (!raw.trim()) throw new Error("请先填写问题或导入表格。");
  const isPlan = options.mode === "plan";
  const rows = isPlan ? raw.split(/\r?\n/).map(line => [line.trim()]).filter(([query]) => query) : parseTable(raw);
  const header = isPlan ? ["问题"] : rows.shift() || [];
  const columns = new Map<Field, number>();
  header.forEach((label, i) => {
    const key = (Object.keys(aliases) as Field[]).find(name => aliases[name].some(alias => alias.toLowerCase() === label.toLowerCase()));
    if (!key) throw new Error(`不支持列“${label}”，请参照样表填写表头。`);
    if (columns.has(key)) throw new Error(`重复列“${label}”。`);
    columns.set(key, i);
  });
  if (!columns.has("query") || !rows.length) throw new Error("表格必须包含“问题”列和至少一行数据。");
  const result: IndexInput[] = [];
  for (const [i, row] of rows.entries()) {
    try {
      if (row.length > header.length) throw new Error("列数超出表头，请检查分隔符和双引号。");
      const get = (field: Field) => row[columns.get(field) ?? -1] || "";
      const query = get("query");
      const targetWords = parseTargetWords(get("targets") || options.targets);
      const platforms = get("platform") ? [get("platform")] : [...new Set(options.platforms)];
      const evidenceText = get("answer");
      const url = citationUrl(get("url"));
      const failureReason = get("failure");
      const recommendation = parseRecommendation(get("recommendation"));
      if (!query || query.length > 300) throw new Error("问题需为 1–300 字。");
      if (!targetWords.length) throw new Error("请填写目标词。");
      if (!platforms.length || platforms.some(name => !name.trim() || name.length > 50)) throw new Error("请填写或选择平台，最多 50 字。");
      if (failureReason.length > 1000 || evidenceText.length > 10000) throw new Error("回答最多 10000 字，失败原因最多 1000 字。");
      if ((evidenceText || url || failureReason || recommendation !== "unknown") && platforms.length !== 1) throw new Error("有核验结果时，请明确指定一个平台，避免重复计入多个平台。");
      if (failureReason && (evidenceText || url)) throw new Error("失败记录不能同时填写回答或引用链接。");
      if (!evidenceText && recommendation !== "unknown") throw new Error("人工判定推荐前，请先填写回答原文。");
      const assessment = assessAnswer(targetWords, evidenceText, failureReason);
      for (const platform of platforms) {
        result.push({ articleId: "", query, targetWords, platform, evidenceText, url, recommendation, failureReason, ...assessment });
        if (result.length > 100) throw new Error("一次最多生成 100 条记录，请减少问题或平台数量。");
      }
    } catch (error) {
      throw new Error(`第 ${i + (isPlan ? 1 : 2)} 行：${error instanceof Error ? error.message : "数据无效。"}`);
    }
  }
  return result;
}
