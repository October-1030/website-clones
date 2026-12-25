"use client";

import { useRef, useState } from "react";
import type { useLocalWorkspace } from "@/hooks/use-local-workspace";
import type { GeoWorkflowStore } from "@/hooks/use-geo-workflow";
import { downloadWorkspaceFile, userFacingError } from "@/lib/workspace-download";
import { WorkspaceRecovery } from "@/components/workspace-recovery";

export function WorkspaceBackup({ workspace, workflow }: {
  workspace: ReturnType<typeof useLocalWorkspace>;
  workflow: GeoWorkflowStore;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const unassigned = [...workflow.data.knowledge, ...workflow.data.questions, ...workflow.data.articles, ...workflow.data.indexing, ...workflow.data.reports].filter(item => !item.companyId);

  function run(action: () => void, message: string) {
    try { action(); setError(""); setNotice(message); }
    catch (failure) { setError(userFacingError(failure)); setNotice(""); }
  }

  async function preview(file?: File) {
    if (!file) return;
    setBusy(true); setError(""); setNotice(""); setPending(null);
    try {
      if (file.size > 8_000_000) throw new Error("备份文件不能超过 8 MB。");
      const text = await file.text();
      if (text.length > 8_000_000) throw new Error("备份文本不能超过 800 万字符。");
      JSON.parse(text);
      setPending({ name: file.name, text });
    } catch (failure) { setError(failure instanceof SyntaxError ? "文件不是有效 JSON。没有修改现有数据。" : userFacingError(failure)); }
    finally { setBusy(false); if (inputRef.current) inputRef.current.value = ""; }
  }

  return <section className="space-y-5 p-6 text-sm" aria-label="数据与备份">
    <p className="text-(--ink-500)">数据保存在当前浏览器、当前地址。换浏览器或从 localhost 切到 127.0.0.1 不会自动共享，请用备份迁移。备份包含公司、项目、内容与任务，不含服务端 API 密钥；外部模块的准备备注需在对应页面单独导出。</p>
    {!workspace.writable && <p className="rounded-lg bg-amber-50 p-3">当前只读，可以导出。关闭另一编辑标签后，<button className="underline" onClick={workspace.requestWriteAccess}>重新获取编辑权限</button>再导入或修复。</p>}
    <dl className="grid grid-cols-3 gap-3 rounded-lg bg-(--surface-50) p-4">
      {[['公司', workspace.companies.length], ['项目', workspace.companies.reduce((n, c) => n + c.projects.length, 0)], ['知识', workflow.data.knowledge.length], ['问题', workflow.data.questions.length], ['文章', workflow.data.articles.length], ['任务历史', workflow.data.tasks.length]].map(([name, count]) => <div key={name}><dt className="text-(--ink-400)">{name}</dt><dd className="text-lg font-semibold">{count}</dd></div>)}
    </dl>
    {unassigned.length > 0 && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">保留了 {unassigned.length} 条旧版未归属记录。这些记录不会自动分配给任意公司；全量备份包含它们，仪表盘“全部公司”可查看汇总。请先导出备份，再核对归属。</p>}
    <div className="flex flex-wrap gap-3">
      <button className="workspace-primary" disabled={!workspace.loaded || busy} onClick={() => run(() => downloadWorkspaceFile(`必火GEO备份-${new Date().toISOString().slice(0, 10)}.json`, workspace.exportBackup(), "application/json"), "已生成备份下载。请妥善保管，其中包含业务资料。")}>导出完整备份</button>
      <label className="cursor-pointer rounded-md border border-(--line) px-4 py-2">选择备份文件<input ref={inputRef} aria-label="导入备份文件" type="file" accept=".json,application/json" disabled={busy} className="sr-only" onChange={event => void preview(event.target.files?.[0])} /></label>
      <button className="rounded-md border border-(--line) px-4 py-2" onClick={() => run(workspace.refresh, "已重新读取当前浏览器保存的数据。")}>重新读取数据</button>
    </div>
    {pending && <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
      <p>待导入：<strong>{pending.name}</strong></p>
      <p>确认后将校验格式、ID 和关联，替换当前公司及内容数据。导入前会自动保存恢复副本；校验或写入失败时保留现有数据。请先导出自己的备份。</p>
      <div className="flex gap-3"><button className="workspace-primary" onClick={() => run(() => { workspace.importBackup(pending.text); setPending(null); }, "备份已导入，数据已更新。")}>确认导入并替换</button><button onClick={() => setPending(null)}>取消</button></div>
    </div>}
    <details className="rounded-md border border-(--line) p-3"><summary className="cursor-pointer">恢复上一次导入前的数据</summary><p className="my-3 text-(--ink-500)">仅用于撤销最近一次导入。恢复前也建议导出当前数据。</p><button className="rounded-md border border-(--line) px-4 py-2" onClick={() => { if (window.confirm("恢复最近一次导入之前的数据？当前修改将被替换，请先导出备份。")) run(workspace.restorePreviousBackup, "已恢复导入前的数据。"); }}>恢复导入前副本</button></details>
    <WorkspaceRecovery workspace={workspace} workflow={workflow} />
    {error && <p role="alert" className="workspace-form-error">{error}</p>}
    {notice && <p role="status" className="text-green-800">{notice}</p>}
  </section>;
}
