import type { GeoWorkflowData } from "./geo-workflow";

export const analyticsPlatforms = [
  { name: "全部平台", source: "", icon: null },
  { name: "深度求索", source: "DeepSeek", icon: "/images/deepseek-color.png" },
  { name: "豆包", source: "豆包", icon: "/images/doubao-color.png" },
  { name: "元宝", source: "腾讯元宝", icon: "/images/yuanbao-color.png" },
  { name: "千问", source: "通义千问", icon: "/images/qwen-color.png" },
  { name: "文心", source: "文心一言", icon: "/images/wenxin-color.png" },
  { name: "Kimi", source: "Kimi", icon: "/images/kimi-color.png" },
  { name: "智谱清言", source: "智谱清言", icon: "/images/zhipu-color.png" },
] as const;

export function canonicalPlatform(platform: string) {
  const value = platform.trim();
  const aliases: Record<string, string> = {
    deepseek: "DeepSeek", "深度求索": "DeepSeek", kimi: "Kimi", "月之暗面": "Kimi",
    "元宝": "腾讯元宝", "千问": "通义千问", "文心": "文心一言",
  };
  return Object.hasOwn(aliases, value.toLowerCase()) ? aliases[value.toLowerCase()] : value;
}

export function evidenceHostname(url: string) {
  try {
    const parsed = new URL(url.trim());
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function includedRecords(data: GeoWorkflowData) {
  return data.indexing.filter((record) => record.status === "included");
}

export function citationRecords(data: GeoWorkflowData) {
  const articleIds = new Set(data.articles.map((article) => article.id));
  return includedRecords(data).filter((record) => articleIds.has(record.articleId));
}

export function platformAnalysis(data: GeoWorkflowData, selectedPlatform = "") {
  const allIncluded = includedRecords(data);
  const counts: Record<string, number> = Object.create(null);
  for (const record of allIncluded) {
    const platform = canonicalPlatform(record.platform) || "未填写平台";
    counts[platform] = (counts[platform] ?? 0) + 1;
  }
  const records = selectedPlatform
    ? allIncluded.filter((record) => canonicalPlatform(record.platform) === canonicalPlatform(selectedPlatform))
    : allIncluded;
  const hosts = new Map<string, number>();
  let missingEvidence = 0;
  for (const record of records) {
    const hostname = evidenceHostname(record.url);
    if (!hostname) missingEvidence += 1;
    else hosts.set(hostname, (hosts.get(hostname) ?? 0) + 1);
  }
  const sources = [...hosts].map(([hostname, count]) => ({ hostname, count }))
    .sort((left, right) => right.count - left.count || left.hostname.localeCompare(right.hostname));
  return { counts, total: allIncluded.length, records: records.length, sources: sources.slice(0, 10), sourceCount: sources.length, missingEvidence, evidenceCount: records.length - missingEvidence };
}

export function platformShares(data: GeoWorkflowData) {
  const counts = new Map<string, number>();
  const records = includedRecords(data);
  for (const record of records) {
    if (!evidenceHostname(record.url)) continue;
    const platform = canonicalPlatform(record.platform) || "未填写平台";
    counts.set(platform, (counts.get(platform) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return {
    total,
    missingEvidence: records.length - total,
    shares: [...counts].map(([platform, count]) => ({ platform, count, percentage: total ? count / total * 100 : 0 }))
      .sort((left, right) => right.count - left.count || left.platform.localeCompare(right.platform)),
  };
}

function validTimestamp(value: string, now: Date) {
  const calendar = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value);
  if (!calendar) return null;
  const [, year, month, day] = calendar.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= now.getTime() ? timestamp : null;
}

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function weeklyChange(records: { createdAt: string }[], now: Date) {
  const currentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const previousStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13).getTime();
  let current = 0;
  let previous = 0;
  for (const record of records) {
    const timestamp = validTimestamp(record.createdAt, now);
    if (timestamp === null) continue;
    if (timestamp >= currentStart) current += 1;
    else if (timestamp >= previousStart) previous += 1;
  }
  const percentage = previous ? (current - previous) / previous * 100 : null;
  const label = previous === 0
    ? current === 0 ? "近 7 日暂无新增" : `近 7 日新增 ${current} · 前期为 0`
    : `${percentage! > 0 ? "+" : ""}${Number(percentage!.toFixed(1))}% 较前 7 日`;
  return { current, previous, percentage, label };
}

export function overviewAnalytics(data: GeoWorkflowData, now: Date) {
  const included = includedRecords(data);
  const citations = citationRecords(data);
  const questionIds = new Set(data.questions.map((question) => question.id));
  const linkedQuestionCount = new Set(data.articles.filter((article) => questionIds.has(article.questionId)).map((article) => article.questionId)).size;
  return {
    questions: data.questions.length,
    articles: data.articles.length,
    published: data.publications.filter((task) => task.status === "published" && evidenceHostname(task.resultUrl ?? "")).length,
    indexChecks: data.indexing.length,
    included: included.length,
    citations: citations.length,
    citedArticles: new Set(citations.map((record) => record.articleId)).size,
    linkedQuestionCount,
    changes: {
      questions: weeklyChange(data.questions, now),
      articles: weeklyChange(data.articles, now),
      indexChecks: weeklyChange(data.indexing, now),
      citations: weeklyChange(citations, now),
    },
  };
}

export function monthlyAnalytics(data: GeoWorkflowData, now: Date) {
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
    return { key: localDateKey(date).slice(0, 7), label: `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}` };
  });
  const rows: { key: string; label: string; records: { createdAt: string }[] }[] = [
    { key: "questions", label: "搜索问题", records: data.questions },
    { key: "articles", label: "文章", records: data.articles },
    { key: "published", label: "登记发布（按建单月）", records: data.publications.filter((task) => task.status === "published" && evidenceHostname(task.resultUrl ?? "")) },
    { key: "included", label: "登记收录 / 命中", records: includedRecords(data) },
    { key: "citations", label: "关联文章的收录记录", records: citationRecords(data) },
  ];
  return {
    months,
    rows: rows.map(({ key, label, records }) => {
      const values = months.map(() => 0);
      for (const record of records) {
        const timestamp = validTimestamp(record.createdAt, now);
        if (timestamp === null) continue;
        const monthIndex = months.findIndex((month) => month.key === localDateKey(new Date(timestamp)).slice(0, 7));
        if (monthIndex !== -1) values[monthIndex] += 1;
      }
      return { key, label, values };
    }),
  };
}
