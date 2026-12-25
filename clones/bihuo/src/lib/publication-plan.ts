import type { PublicationTask } from "./geo-workflow";

export type PublishingAccount = { platform: string; account: string };
export type PublicationPlan = {
  articleIds: string[];
  accounts: PublishingAccount[];
  assignment: "broadcast" | "balanced";
  start: string;
  interval: number;
  unit: "minute" | "hour" | "day";
};

const milliseconds = { minute: 60000, hour: 3600000, day: 86400000 };
const beijingOffset = 8 * milliseconds.hour;

export function beijingInput(time: string) {
  if (!time) return "";
  const date = Date.parse(time);
  return Number.isFinite(date) ? new Date(date + beijingOffset).toISOString().slice(0, 16) : "";
}

export function publicationStart(time: string, now: number) {
  if (!time) return now;
  const date = Date.parse(time + ":00+08:00");
  if (!Number.isFinite(date) || beijingInput(new Date(date).toISOString()) !== time) throw new Error("请填写有效的北京时间。");
  if (date <= now) throw new Error("请选择未来的发布时间。");
  return date;
}

export function accountKey(target: PublishingAccount) {
  return JSON.stringify([target.platform.trim(), target.account.trim()].map((text) => text.normalize("NFKC").toLowerCase()));
}

export function buildPublicationPlan(plan: PublicationPlan, now: number) {
  const { articleIds, accounts, interval, unit, assignment } = plan;
  if (!articleIds.length || !accounts.length) throw new Error("请至少选择一篇文章和一个发布账号。");
  const size = articleIds.length * (assignment === "broadcast" ? accounts.length : 1);
  if (size > 100) throw new Error("每批最多生成 100 条任务，请减少文章或账号。");
  if (articleIds.some((id) => !id.trim()) || new Set(articleIds).size !== articleIds.length) throw new Error("文章无效或重复。");
  if (accounts.some(({ platform, account }) => !platform.trim() || !account.trim() || account.trim().length > 100)) throw new Error("请完善平台和账号，账号最多 100 字。");
  if (new Set(accounts.map(accountKey)).size !== accounts.length) throw new Error("同一平台内不能重复选择账号。");
  if (!Number.isInteger(interval) || interval < 0 || interval > 999) throw new Error("间隔须为 0 至 999 的整数。");
  const start = publicationStart(plan.start, now);
  return articleIds.flatMap((articleId, index) => {
    const round = assignment === "balanced" ? Math.floor(index / accounts.length) : index;
    const targets = assignment === "balanced" ? [accounts[index % accounts.length]] : accounts;
    const scheduledAt = new Date(start + round * interval * milliseconds[unit]).toISOString();
    return targets.map((target) => ({
      key: JSON.stringify([articleId, accountKey(target)]),
      articleId, platform: target.platform.trim(), account: target.account.trim(), scheduledAt,
    }));
  });
}

export function publicationRows(rows: ReturnType<typeof buildPublicationPlan>, removed: string[]) {
  const excluded = new Set(removed);
  const selected = rows.filter((row) => !excluded.has(row.key));
  if (!selected.length) throw new Error("请至少保留一条发布任务。");
  if (new Set(selected.map((row) => row.articleId)).size !== new Set(rows.map((row) => row.articleId)).size) {
    throw new Error("部分文章未分配到账号，请恢复任务或取消选择这些文章。");
  }
  return selected.map(({ articleId, account, platform, scheduledAt }) => ({ articleId, account, platform, scheduledAt, status: "queued" as const }));
}

function optionalCount(value: string) {
  if (!value.trim()) return undefined;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) throw new Error("阅读和互动量须为非负整数。");
  return Number(value);
}

export function publicationReceipt(url: string, views: string, interactions: string) {
  let address: URL;
  try { address = new URL(url.trim()); } catch { throw new Error("请填写实际发布作品的 HTTP 或 HTTPS 链接。"); }
  if (!["https:", "http:"].includes(address.protocol) || address.username || address.password || address.href.length > 2048) {
    throw new Error("链接仅允许 HTTP 或 HTTPS，不含账号及密码，且不超过 2048 字符。");
  }
  return { status: "published" as const, resultUrl: address.href, views: optionalCount(views), interactions: optionalCount(interactions), failureReason: undefined };
}

export function publicationChange(
  item: Pick<PublicationTask, "status" | "retries" | "scheduledAt" | "failureHistory">,
  action: "pause" | "resume" | "queue" | "cancel" | "retry" | "review" | "fail",
  now: number,
  reason = "",
): Partial<PublicationTask> {
  const { status } = item;
  if (action === "pause" && status === "queued") return { status: "paused" };
  if (action === "resume" && status === "paused") return { status: "queued" };
  if (action === "queue" && status === "draft") return { status: "queued", scheduledAt: new Date(now).toISOString() };
  if (action === "cancel" && ["draft", "queued", "paused"].includes(status)) return { status: "canceled" };
  if (action === "retry" && status === "failed") return { status: "queued", scheduledAt: new Date(now).toISOString(), retries: (item.retries || 0) + 1 };
  if (action === "review" && status === "queued") return { status: "reviewing" };
  if (action === "fail" && ["queued", "reviewing"].includes(status)) {
    if (!reason.trim() || reason.trim().length > 1000) throw new Error("请输入 1 至 1000 字的失败原因。");
    const entry = { reason: reason.trim(), at: new Date(now).toISOString() };
    return { status: "failed", failureReason: entry.reason, failureHistory: [...(item.failureHistory ?? []), entry].slice(-100) };
  }
  throw new Error("任务状态已变化，请核对后再操作。");
}
