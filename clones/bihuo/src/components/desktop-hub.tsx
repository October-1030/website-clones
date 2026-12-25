"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, CircleCheck, Monitor, Plug, ShieldCheck } from "lucide-react";
import { ContextSelectors, WorkspaceHeader, downloadText, formatDate } from "./geo-workflow/shared";
import type { useLocalWorkspace } from "@/hooks/use-local-workspace";
import type { GeoWorkflowStore } from "@/hooks/use-geo-workflow";
import { assistantSnapshot } from "@/lib/assistant-snapshot";
import { downloadTools } from "@/lib/dashboard-data";
import { selectWorkflow } from "@/lib/geo-workflow";
import { navigateToHash } from "@/lib/hash-navigation";
import styles from "./desktop-hub.module.css";

const releases: Record<string, string> = {
  windows: "https://oss.snkxd-ai.com/release-packages/windows/1796995349587-68501f2ddc501b7004b60ac1.exe",
  mac: "https://oss.snkxd-ai.com/release-packages/mac/1796995359162-14d374349bcd4b2c2a6101c2.dmg",
  plugin: "https://nbgeo.oss-cn-shenzhen.aliyuncs.com/userImg/93ea5868-e09b-4673-b19d-9418ced3322c.zip",
};

export function ReleaseDialog({ title, onLocal }: { title: string; onLocal: () => void }) {
  const tool = downloadTools.find(item => item.title === title);
  if (!tool) return null;
  return <>
    <div className="local-modal-content">
      <span className="local-demo-badge">官方版本 {tool.version} · 2026-12-12 核对</span>
      <p>此链接指向必火官方配置的外部下载地址。官方工具使用其自身的账号和服务，无法直接读取当前本机任务。</p>
      <p>{tool.icon === "windows" ? "核对时该 Windows 安装包未签名，请先确认发行方。" : tool.icon === "plugin" ? "扩展申请网页、Cookie 和下载权限，请在安装前核对。" : "仅核对过 macOS 下载链接，未检验安装包。"}</p>
    </div>
    <footer><button onClick={onLocal}>使用本机工作台</button>
      <a className="workspace-primary" href={releases[tool.icon]} target="_blank" rel="noopener noreferrer">前往官方下载 ↗</a>
    </footer>
  </>;
}

interface Props {
  workspace: ReturnType<typeof useLocalWorkspace>;
  workflow: GeoWorkflowStore;
  onBackup: () => void;
  onDownload: (name: string) => void;
}
type Connection = { config: object; shared: { company: string; project: string; generatedAt: string } | null; error?: string };

async function localTools(method = "GET", body?: string, signal?: AbortSignal) {
  const res = await fetch("/api/local-tools", {
    method, signal, body, cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Geo-Action": "snapshot" },
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || "无法读取本机工具。");
  return payload as Connection;
}

export function DesktopHub({ workspace, workflow, onBackup, onDownload }: Props) {
  const company = workspace.companies.find(c => c.id === workspace.selectedCompanyId);
  const project = company?.projects.find(p => p.id === workspace.selectedProjectId);
  const data = company ? selectWorkflow(workflow.data, company.id, project?.id || "") : null;
  const [connection, setConnection] = useState<Connection | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    localTools("GET", undefined, controller.signal).then(setConnection).catch(() => {
      if (!controller.signal.aborted) setMessage("无法连接本机服务。");
    });
    return () => controller.abort();
  }, []);
  const json = connection ? JSON.stringify(connection.config, null, 2) : "";
  async function change(method: "POST" | "DELETE" | "GET") {
    setBusy(true);
    setMessage("");
    try {
      if (method === "POST") {
        if (!company || !project) throw new Error("请选择要共享的项目。");
        await localTools(method, JSON.stringify(assistantSnapshot(company, project, workflow.data)));
      }
      if (method === "DELETE") await localTools(method);
      setConnection(await localTools());
      setConfirm(false);
      setMessage(method === "POST" ? "只读摘要已更新。" : method === "DELETE" ? "已撤销。后续查询无法再读取这份摘要。" : "已刷新状态。");
    } catch (error) {
      setMessage(error instanceof Error && error.name !== "ZodError" ? error.message : "无法生成摘要，请检查记录字段与数量。");
    } finally { setBusy(false); }
  }
  const shared = connection?.shared;
  const links = [
    ["发布账号", "#/media-account", project ? String(project.accountRoster?.length ?? 0) : "选择项目"],
    ["发布任务", "#/publication-task", String(data?.publications.length ?? 0)],
    ["收录记录", "#/collected-history", String(data?.indexing.length ?? 0)],
    ["账号与作品数据", "#/performance", (data?.publications.filter(t => t.status === "published").length ?? 0) + " 条回执"],
  ];
  return <div className="feature-workspace geo-completed-workspace">
    <WorkspaceHeader title="桌面助手与 MCP" description="管理账号、安排发布、核对收录，并按需共享只读项目摘要。" onBack={() => navigateToHash("#/dashboard")}>
      <button onClick={onBackup}>数据与备份</button>
    </WorkspaceHeader>
    <fieldset disabled={!workspace.writable}><ContextSelectors companies={workspace.companies} selectedCompanyId={company?.id || ""} selectedProjectId={project?.id || ""}
      onCompany={id => { setConfirm(false); workspace.setSelectedCompanyId(id); }}
      onProject={id => { setConfirm(false); workspace.setSelectedProjectId(id); }} /></fieldset>
    <div className={styles.hub}>
      <section className="geo-builder">
        <header><h2><Monitor size={17} /> 本机工作台</h2><span>本机保存 · 手动回执</span></header>
        <nav className={styles.tiles}>{links.map(([name, href, info]) => <a key={href} href={href}><span>{name}<ArrowUpRight size={15} /></span><strong>{info}</strong></a>)}</nav>
        {!company && <a className={styles.link} href="#/company?action=create">先添加公司和 GEO 项目 →</a>}
        {company && !project && <a className={styles.link} href="#/company?action=openProjectCreate">新建 GEO 项目 →</a>}
        <p>Windows 桌面版和浏览器各自保存数据。切换前用「数据与备份」导出，再到目标工作区导入。</p>
      </section>
      <section className="geo-builder">
        <header><h2><Plug size={17} /> MCP 只读接入</h2><span>{shared ? "已有快照" : "尚未共享"}</span></header>
        {shared && <div className={styles.status}><CircleCheck size={16} /> 已共享 {shared.company} / {shared.project} · {formatDate(shared.generatedAt)}</div>}
        <p>只有手动更新才会写入摘要。包括公司和项目名、账号昵称、文章标题、任务与阅读互动数、问题、命中词和推荐判断。排除知识库、正文、回答原文、链接和密钥。</p>
        <p>同一本机服务保留一份摘要，切换项目不会自动撤销。允许同一系统用户的本机工具通过标准输入输出查询，不能发稿或修改任务。</p>
        <div className={styles.actions}>
          <button className="workspace-primary" disabled={busy || !project || !workspace.writable} onClick={() => setConfirm(true)}>更新只读摘要</button>
          <button disabled={busy} onClick={() => void change("GET")}>刷新状态</button>
          {(shared || connection?.error) && <button disabled={busy} onClick={() => void change("DELETE")}>撤销共享</button>}
        </div>
        {confirm && project && <div className={styles.confirm}><p>将「{company?.name} / {project.name}」的摘要保存到本机用户目录，并替换此前共享的内容？</p>
          <div className={styles.actions}><button className="workspace-primary" disabled={busy || !workspace.writable} onClick={() => void change("POST")}>确认共享</button><button onClick={() => setConfirm(false)}>取消</button></div></div>}
        {(connection?.error || message) && <p role="status">{message || connection?.error}</p>}
        {json && <details><summary>查看 MCP 客户端配置</summary><pre className={styles.config}>{json}</pre>
          <div className={styles.actions}><button onClick={async () => {
            try { await navigator.clipboard.writeText(json); setMessage("已复制 MCP 配置。"); } catch { setMessage("复制失败，可下载配置或手动复制。"); }
          }}>复制配置</button><button onClick={() => downloadText("geo-mcp.json", json, "application/json")}>下载配置</button></div>
        </details>}
      </section>
      <section className="geo-builder">
        <header><h2><ShieldCheck size={17} /> 官方工具下载</h2><span>第三方程序</span></header>
        <div className={styles.actions}>{downloadTools.map(tool => <button key={tool.title} onClick={() => onDownload(tool.title)}>{tool.title} · {tool.version}</button>)}</div>
        <p>以上为官方外部工具，使用本机任务管理无需安装。</p>
      </section>
    </div>
  </div>;
}
