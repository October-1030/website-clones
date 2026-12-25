import { z } from "zod";
import type { GeoWorkflowData } from "./geo-workflow";
import type { Company, GeoProject } from "./workspace-data";

const label = z.string().trim().min(1).max(500);
const count = z.number().int().min(0).safe();
const account = z.object({ platform: label, account: label }).strict();
export const snapshotSchema = z.object({
  company: label, project: label, generatedAt: z.iso.datetime(),
  accounts: z.array(account).max(200),
  articles: count, questions: count,
  publications: z.array(z.object({
    title: label, platform: label, account: z.string().max(100),
    status: z.enum(["draft", "queued", "paused", "canceled", "failed", "published", "reviewing"]),
    scheduledAt: z.string().max(64), createdAt: z.string().max(64), views: count.optional(), interactions: count.optional(),
  }).strict()).max(5000),
  checks: z.array(z.object({
    platform: label, query: z.string().max(2000), matchedWords: z.array(label).max(100),
    status: z.enum(["included", "not-found", "pending", "failed"]),
    recommendation: z.enum(["yes", "no", "unknown"]), hasLink: z.boolean(),
  }).strict()).max(5000),
}).strict();

export function assistantSnapshot(company: Company, project: GeoProject, data: GeoWorkflowData) {
  if (!company.projects.some(p => p.id === project.id)) throw new Error("项目与公司不匹配。");
  const within = (item: { companyId?: string; projectId?: string }) =>
    item.companyId === company.id && item.projectId === project.id;
  const titles = new Map(data.articles.filter(within).map(a => [a.id, a.title]));
  return snapshotSchema.parse({
    company: company.name, project: project.name, generatedAt: new Date().toISOString(),
    accounts: (project.accountRoster ?? []).map(({ platform, account }) => ({ platform, account })),
    articles: titles.size, questions: data.questions.filter(within).length,
    publications: data.publications.filter(within).map(task => ({
      title: titles.get(task.articleId) || "未关联文章", platform: task.platform, account: task.account || "",
      status: task.status, scheduledAt: task.scheduledAt, createdAt: task.createdAt, views: task.views, interactions: task.interactions,
    })),
    checks: data.indexing.filter(within).map(row => ({
      platform: row.platform, query: row.query, matchedWords: row.matchedWords ?? [],
      status: row.failureReason ? "failed" : row.status,
      recommendation: row.recommendation ?? "unknown", hasLink: Boolean(row.url),
    })),
  });
}
