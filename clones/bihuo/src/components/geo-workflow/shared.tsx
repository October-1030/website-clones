"use client";

import type { ReactNode } from "react";
import { DashIcon } from "@/components/dashboard-icons";
import type { GeoWorkflowStore } from "@/hooks/use-geo-workflow";
import type { GenerationTask, GeoWorkflowData } from "@/lib/geo-workflow";
import type { Company } from "@/lib/workspace-data";

export const supportedTextFiles = [".txt", ".md", ".markdown", ".csv", ".json"];
export const platforms = ["微信公众号", "知乎", "百家号", "小红书", "头条号", "官网", "其他"];
export const aiPlatforms = ["DeepSeek", "豆包", "腾讯元宝", "通义千问", "文心一言", "Kimi", "智谱清言", "其他"];
export const statusLabels = { planned: "待执行", running: "生成中", completed: "已完成", failed: "失败", canceled: "已取消", interrupted: "已中断" };
export interface GenerationInput {
  kind: GenerationTask["kind"];
  label: string;
  prompt: string;
  count?: number;
  title?: string;
  questionId?: string;
  promptId?: string;
  reportType?: "diagnosis" | "monitor";
  periodStart?: string;
  periodEnd?: string;
  snapshot?: Record<string, number>;
  evidenceIds?: string[];
  evidenceSnapshot?: import("@/lib/geo-workflow").IndexRecord[];
  retryOf?: string;
  batchPlanId?: string;
  batchItemIndex?: number;
  batchTotal?: number;
  batchLabel?: string;
}
export interface WorkflowViewProps {
  accountRoster?: { platform: string; account: string }[];
  workflow: GeoWorkflowStore;
  data: GeoWorkflowData;
  companyId: string;
  projectId: string;
  canWrite: boolean;
  context: string;
  scopeContext: string;
  error: string;
  notice: string;
  setError: (message: string) => void;
  save: (action: () => void, message?: string) => boolean;
  busy: string;
  runTask: (input: GenerationInput, existing?: GenerationTask) => Promise<void>;
  startPlannedTask: (task: GenerationTask) => Promise<void>;
  retry: (task: GenerationTask, regenerate?: boolean) => void;
  stop: () => void;
  stopTask: (taskId: string) => void;
  onBack: () => void;
  selectors: ReactNode;
}

export function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "日期未知" : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
export function downloadText(name: string, content: string, mime = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url; link.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 160);
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function httpUrl(value: string) {
  if (!value.trim()) return "";
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
export function confirmRemove(label: string) { return window.confirm(`确定删除“${label}”吗？有引用时会阻止删除并显示原因，此操作无法撤销。`); }

export function WorkspaceHeader({ title, description, onBack, children }: { title: string; description: string; onBack: () => void; children?: ReactNode }) {
  return <header className="feature-workspace-header geo-workflow-header"><div><button onClick={onBack}><DashIcon name="arrowRight" className="rotate-180" />返回工作台</button><p>GEO 内容工作流</p><h1>{title}</h1><span>{description}</span></div>{children}</header>;
}
export function ContextSelectors({ companies, selectedCompanyId, selectedProjectId, onCompany, onProject }: { companies: Company[]; selectedCompanyId: string; selectedProjectId: string; onCompany: (id: string) => void; onProject: (id: string) => void }) {
  const company = companies.find((item) => item.id === selectedCompanyId);
  return <div className="geo-context-selectors"><label><span>公司</span><select aria-label="工作流公司" value={selectedCompanyId} onChange={(event) => onCompany(event.target.value)}><option value="">请选择公司</option>{companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label><span>GEO 项目</span><select aria-label="工作流 GEO 项目" value={selectedProjectId} disabled={!company} onChange={(event) => onProject(event.target.value)}><option value="">全部项目（查看）；新建请选择项目</option>{company?.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>;
}
export function EmptyState({ title, description }: { title: string; description: string }) { return <div className="workspace-empty geo-empty"><DashIcon name="folder" /><strong>{title}</strong><p>{description}</p></div>; }
export function Feedback({ error, notice, canWrite, selectors, workflow, global = false }: Pick<WorkflowViewProps, "error" | "notice" | "canWrite" | "selectors" | "workflow"> & { global?: boolean }) {
  return <>{selectors}<div className="geo-feedback">{!global && !canWrite && <p>{workflow.writable ? "请先选择公司和 GEO 项目后新建内容；当前列表仅展示所选工作范围。" : "当前标签页只读，导出仍可使用。请在页面上方重新获取编辑权限后保存。"}</p>}{error && <p role="alert" className="workspace-form-error">{error}</p>}{notice && <p role="status" className="geo-success">{notice}</p>}</div></>;
}
export function WorkflowNotice({ children }: { children?: ReactNode }) { return <section className="feature-notice"><DashIcon name="info" /><p>{children || "资料保存在当前浏览器。M3 生成会发送所选公司和项目的资料摘要（最多 4 份，每份 450 字）；请核对生成结果。"}</p></section>; }
export function RecordActions({ label, onRemove, children }: { label: string; onRemove: () => void; children?: ReactNode }) {
  return <div className="geo-record-actions">{children}<button className="geo-delete" type="button" onClick={() => { if (confirmRemove(label)) onRemove(); }}>删除</button></div>;
}
export function GenerationButton({ busy, stop, disabled, children }: Pick<WorkflowViewProps, "busy" | "stop"> & { disabled?: boolean; children: ReactNode }) {
  return <div className="geo-actions">{busy ? <><span role="status">{busy}…</span><button type="button" onClick={stop}>停止生成</button></> : <button className="workspace-primary" type="submit" disabled={disabled}><DashIcon name="robot" />{children}</button>}</div>;
}
export function TaskHistory({ tasks, busy, retry, onRemove, children }: { tasks: GenerationTask[]; busy: string; retry: (task: GenerationTask, regenerate?: boolean) => void; onRemove: (task: GenerationTask) => void; children?: (task: GenerationTask) => ReactNode }) {
  if (!tasks.length) return null;
  return <section className="geo-record-panel geo-record-panel-wide geo-task-panel"><header><h2>生成任务记录</h2><span>{tasks.length} 个任务</span></header><div className="geo-record-list">{tasks.map((task) => <article key={task.id}><div><strong>{task.label}</strong><small>{statusLabels[task.status]} · {formatDate(task.updatedAt || task.createdAt)}</small></div>{task.error && <p className="workspace-form-error">{task.error}</p>}{["failed", "canceled", "interrupted"].includes(task.status) && <div className="geo-record-actions"><button type="button" disabled={Boolean(busy)} onClick={() => retry(task)}>{task.result ? "重试保存结果" : "重试生成"}</button>{task.result && <button type="button" disabled={Boolean(busy)} onClick={() => retry(task, true)}>重新请求 M3</button>}</div>}{task.result && <details><summary>查看生成原文</summary><pre className="geo-long-text">{task.result}</pre><button className="geo-small-button" onClick={() => downloadText(`${task.label}.txt`, task.result)}>导出原文</button></details>}{children?.(task)}{task.status !== "running" && <div className="geo-record-actions"><button type="button" onClick={() => { if (confirmRemove(`任务记录 ${task.label}（已保存的问题、文章和报告保留）`)) onRemove(task); }}>删除任务记录</button></div>}</article>)}</div></section>;
}
