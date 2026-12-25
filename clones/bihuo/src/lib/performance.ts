import type { GeoWorkflowData, PublicationTask } from "./geo-workflow";

export type Dimension = "account" | "article" | "platform";
type Filter = { platform?: string; search?: string; from?: string; to?: string };
export const receiptLabels: Record<PublicationTask["status"], string> = {
  draft: "草稿", queued: "待发布", paused: "已暂停", canceled: "已取消",
  failed: "失败", reviewing: "审核中", published: "已登记发布",
};

export function summarize(rows: PublicationTask[]) {
  const published = rows.filter((row) => row.status === "published" && row.resultUrl);
  const measured = published.filter((row) => row.views !== undefined && row.interactions !== undefined);
  const sum = (items: PublicationTask[], key: "views" | "interactions") => items.reduce((n, row) => n + (row[key] ?? 0), 0);
  const denominator = sum(measured, "views");
  return {
    total: rows.length, published: published.length,
    pending: rows.filter(row => ["queued", "reviewing", "paused"].includes(row.status)).length,
    failed: rows.filter(row => row.status === "failed").length,
    views: published.some(row => row.views !== undefined) ? sum(published, "views") : null,
    interactions: published.some(row => row.interactions !== undefined) ? sum(published, "interactions") : null,
    rate: denominator ? sum(measured, "interactions") / denominator : null,
  };
}

/** Group only the already scoped input. Date filtering uses the local creation date. */
export function performance(data: GeoWorkflowData, dimension: Dimension, filter: Filter) {
  const titles = new Map(data.articles.map(a => [a.id, a.title]));
  const query = filter.search?.trim().toLocaleLowerCase();
  const entries = data.publications.flatMap(row => {
    const date = new Date(row.createdAt);
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    const account = row.account || "未填账号";
    const title = titles.get(row.articleId) || "未关联文章";
    if ((filter.platform && filter.platform !== row.platform) || (filter.from && day < filter.from)
      || (filter.to && day > filter.to) || (query && ![account, title, row.platform].some(x => x.toLocaleLowerCase().includes(query)))) return [];
    const key = dimension === "article" ? row.articleId : dimension === "platform" ? row.platform : JSON.stringify([row.platform, row.account ?? ""]);
    const name = dimension === "article" ? title : dimension === "platform" ? row.platform : account;
    return [{ key, name, title, account, day, row }];
  });
  const grouped = new Map<string, typeof entries>();
  for (const item of entries) {
    const group = grouped.get(item.key);
    if (group) group.push(item);
    else grouped.set(item.key, [item]);
  }
  const groups = [...grouped].map(([key, details]) => ({
    key, name: details[0].name, details, ...summarize(details.map(entry => entry.row)),
  })).sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || b.published - a.published || b.total - a.total);
  return { groups, entries, totals: summarize(entries.map(entry => entry.row)) };
}

export function performanceCsv(entries: ReturnType<typeof performance>["entries"]) {
  const rows = [["建单日期", "平台", "账号", "文章", "状态", "阅读或播放", "互动", "回执链接", "失败原因"],
    ...entries.map(({ row, title, day, account }) => [day, row.platform, account, title, receiptLabels[row.status],
      String(row.views ?? ""), String(row.interactions ?? ""), row.resultUrl ?? "", row.failureReason ?? ""])];
  return "\uFEFF" + rows.map(row => row.map(value => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
}
