"use client";

import { useState } from "react";
import type { useLocalWorkspace } from "@/hooks/use-local-workspace";
import type { GeoWorkflowStore } from "@/hooks/use-geo-workflow";
import { downloadWorkspaceFile, userFacingError } from "@/lib/workspace-download";

type RestorableCollection = "knowledge" | "questions" | "articles" | "publications" | "indexing" | "reports";
const labels: Record<string, string> = { knowledge: "知识", questions: "问题", articles: "文章", publications: "发布草稿", indexing: "收录证据", reports: "报告", tasks: "任务", prompts: "提示词" };

export function WorkspaceRecovery({ workspace, workflow }: { workspace: ReturnType<typeof useLocalWorkspace>; workflow: GeoWorkflowStore }) {
  const [selected, setSelected] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [patchText, setPatchText] = useState("{}");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const unassigned = (["knowledge", "questions", "articles", "publications", "indexing", "reports"] as const).flatMap(collection => workflow.data[collection].filter(record => !record.companyId).map(record => ({ key: `active:${collection}:${record.id}`, collection, record: { ...record } as Record<string, unknown>, reason: "旧版记录尚未分配公司", index: -1 })));
  const rows = [...workspace.recoveryRecords.map((item, index) => ({ ...item, index, key: `recovery:${index}` })), ...unassigned];
  const entry = rows.find(row => row.key === selected);
  const company = workspace.companies.find(item => item.id === companyId);

  function restore() {
    try {
      if (!entry) throw new Error("请先选择待修复记录。");
      if (!companyId) throw new Error("请选择正确的公司归属。");
      const extra: unknown = JSON.parse(patchText);
      if (!extra || typeof extra !== "object" || Array.isArray(extra)) throw new Error("高级字段必须是 JSON 对象。");
      const patch = { ...extra, companyId, projectId };
      if (entry.index >= 0) workspace.restoreRecoveryRecord(entry.index, patch);
      else workflow.update(entry.collection as RestorableCollection, String(entry.record.id), patch);
      setMessage("归属及关联校验通过，记录已恢复到业务列表。"); setError(""); setSelected(""); setPatchText("{}");
    } catch (failure) { setError(userFacingError(failure)); setMessage(""); }
  }

  function discardRecovery() {
    if (!entry || entry.index < 0 || !window.confirm("永久移除此恢复记录？请先导出此原记录或完整备份。关联内容仍会保留。")) return;
    try { workspace.removeRecoveryRecord(entry.index); setSelected(""); setError(""); setMessage("恢复区记录已移除。"); }
    catch (failure) { setError(userFacingError(failure)); }
  }

  if (!rows.length) return null;
  return <details className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
    <summary className="cursor-pointer font-semibold">历史数据归属与关联修复（{rows.length} 条）</summary>
    <p>旧记录不会被自动塞入任意公司。有关联错误的记录完整保存在恢复区，不参加统计。请先导出备份，再按“知识/问题 → 文章 → 发布/收录/报告”的顺序核对归属。</p>
    <label className="block">待修复记录<select aria-label="待修复记录" className="mt-1 w-full rounded border bg-white p-2" value={selected} onChange={event => { setSelected(event.target.value); setPatchText("{}"); setError(""); setMessage(""); }}><option value="">请选择记录</option>{rows.map(row => <option key={row.key} value={row.key}>{labels[row.collection]} · {String(row.record.title || row.record.text || row.record.label || row.record.id).slice(0, 65)}</option>)}</select></label>
    {entry && <><p className="text-amber-900">{entry.reason}</p><div className="grid gap-3 sm:grid-cols-2"><label>公司<select aria-label="恢复记录公司" value={companyId} className="mt-1 w-full rounded border bg-white p-2" onChange={event => { setCompanyId(event.target.value); setProjectId(""); }}><option value="">请选择公司</option>{workspace.companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>项目<select aria-label="恢复记录项目" value={projectId} className="mt-1 w-full rounded border bg-white p-2" onChange={event => setProjectId(event.target.value)}><option value="">公司层级（无项目）</option>{company?.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label></div><details><summary className="cursor-pointer">查看原记录 / 修正悬空关联</summary><pre className="my-2 max-h-44 overflow-auto whitespace-pre-wrap break-all rounded bg-white p-2 text-xs">{JSON.stringify(entry.record, null, 2)}</pre><p className="my-2 text-xs">仅在原关联已经失效时填写修正字段，例如 {`{"questionId":"","promptId":""}`}。不会自动清除原关联；数据校验失败时保留原记录。</p><textarea aria-label="恢复记录高级字段" rows={4} className="w-full rounded border bg-white p-2 font-mono text-xs" value={patchText} onChange={event => setPatchText(event.target.value)} /></details><div className="flex flex-wrap gap-3"><button className="workspace-primary" onClick={restore}>校验并恢复记录</button><button onClick={() => downloadWorkspaceFile("历史原记录.json", JSON.stringify(entry, null, 2), "application/json")}>导出此原记录</button></div></>}
    {entry && entry.index >= 0 && <button disabled={!workspace.writable} className="text-red-700 underline" onClick={discardRecovery}>移除恢复区记录</button>}
    {error && <p role="alert" className="workspace-form-error">{error}</p>}{message && <p role="status" className="text-green-800">{message}</p>}
  </details>;
}
