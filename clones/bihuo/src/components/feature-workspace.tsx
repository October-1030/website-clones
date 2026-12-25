"use client";

import { useEffect, useState, type FormEvent } from "react";
import { DashboardDialog } from "@/components/dashboard-dialog";
import { DashIcon } from "@/components/dashboard-icons";
import { featureRoutes, integrationRequirements } from "@/lib/workspace-data";
import { downloadWorkspaceFile, userFacingError } from "@/lib/workspace-download";

interface LocalRecord { id: string; name: string; description: string; createdAt: string }
function readNotes(key: string): LocalRecord[] {
  const value: unknown = JSON.parse(localStorage.getItem(key) || "[]");
  if (!Array.isArray(value) || !value.every(item => item && typeof item === "object" && typeof item.id === "string" && typeof item.name === "string" && typeof item.description === "string" && typeof item.createdAt === "string")) throw new Error("备注数据格式损坏，原文已保留。可导出原始备注排查，不会覆盖或清空。");
  return value;
}
function ModelConnection() {
  const [status, setStatus] = useState("正在检查服务端配置…");
  const [busy, setBusy] = useState(false);
  async function inspect(signal?: AbortSignal) {
    setBusy(true);
    try {
      const response = await fetch("/api/chat", { signal });
      const body = await response.json() as { model?: string; configured?: boolean };
      if (!response.ok) throw new Error("服务端配置检查失败。");
      setStatus(body.configured ? `服务端已配置 ${body.model || "MiniMax-M3"}，公司资料整理和文本生成共用此服务。` : "服务端尚未配置 API 密钥，AI 生成功能暂不可用。");
    } catch (failure) { if (!signal?.aborted) setStatus(userFacingError(failure)); }
    finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => { const controller = new AbortController(); void inspect(controller.signal); return () => controller.abort(); }, []);
  return <section className="mb-5 space-y-3 rounded-lg border border-(--line) bg-white p-5 text-sm"><h2 className="font-semibold">当前文本模型服务</h2><p role="status">{status}</p><p className="text-(--ink-400)">配置状态不代表上游实时可用或额度充足；实际调用结果见生成任务。密钥仅由服务端读取，不发送到浏览器，请勿写入备注。</p><button disabled={busy} className="workspace-primary" onClick={() => void inspect()}>{busy ? "检查中…" : "重新检查配置"}</button></section>;
}

export function FeatureWorkspace({ route, onBack, writable }: { route: string; onBack: () => void; writable: boolean }) {
  const config = featureRoutes[route] || { title: "功能页面", description: "该功能暂未接入。", action: "新增备注" };
  const storageKey = `bihuo-feature-${route.replace(/[^a-z-]/g, "")}`;
  const requirements = integrationRequirements[route] || [];
  const [records, setRecords] = useState<LocalRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    function reload() {
      try { setRecords(readNotes(storageKey)); setError(""); }
      catch (failure) { setError(userFacingError(failure)); }
      setLoaded(true);
    }
    function sync(event: StorageEvent) { if (event.key === storageKey || event.key === null) reload(); }
    const timer = window.setTimeout(reload);
    window.addEventListener("storage", sync);
    return () => { window.clearTimeout(timer); window.removeEventListener("storage", sync); };
  }, [storageKey]);
  function save(update: (current: LocalRecord[]) => LocalRecord[]) {
    if (!writable) throw new Error("当前标签页只读，请关闭另一编辑页并重新获取编辑权限。");
    const next = update(readNotes(storageKey));
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { throw new Error("备注保存失败，可能是浏览器空间不足。原数据和输入均保留，请先导出再重试。"); }
    setRecords(next); setError("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) { setError("请填写名称。"); return; }
    try {
      save(items => {
        if (editing && !items.some(item => item.id === editing)) throw new Error("该备注已被其他标签页删除，请取消编辑后刷新。");
        return editing ? items.map(item => item.id === editing ? { ...item, name: name.trim(), description: description.trim() } : item) : [{ id: crypto.randomUUID(), name: name.trim(), description: description.trim(), createdAt: new Date().toISOString() }, ...items];
      });
      setDialog(false); setName(""); setDescription(""); setEditing("");
    } catch (failure) { setError(userFacingError(failure)); }
  }
  const visible = records.filter(record => `${record.name} ${record.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="feature-workspace">
    <header className="feature-workspace-header"><div><button onClick={onBack}><DashIcon name="arrowRight" className="rotate-180" />返回工作台</button><p>暂缓接入的扩展功能</p><h1>{config.title}</h1><span>{config.description}</span></div><button className="workspace-primary" disabled={!loaded} onClick={() => { setEditing(""); setName(""); setDescription(""); setDialog(true); }}><DashIcon name="plus" />新增准备备注</button></header>
    {(route === "#/models" || route === "#/keys") && <ModelConnection />}
    <section className="feature-notice is-warning"><DashIcon name="info" /><div><p>按当前范围，此外部功能暂未接入。下方仅保留跨公司共用的准备备注，不执行授权、付款、生成图片或发布，也不代表操作成功。</p>{requirements.length > 0 && <ul className="integration-requirements">{requirements.map(item => <li key={item}>{item}</li>)}</ul>}</div></section>
    {error && <p className="workspace-form-error mb-4" role="alert">{error}</p>}
    <section className="feature-list-card" aria-busy={!loaded}><header><h2>准备备注</h2><span>{records.length} 条</span><input aria-label="搜索备注" value={search} placeholder="搜索备注" onChange={event => setSearch(event.target.value)} /><button onClick={() => { try { downloadWorkspaceFile(`${config.title}-备注.json`, localStorage.getItem(storageKey) || "[]", "application/json"); } catch (failure) { setError(userFacingError(failure)); } }}>导出本页原始备注</button></header><p className="px-5 py-3 text-xs text-(--ink-400)">本页备注单独保存，不计入内容统计及业务备份，请通过本页按钮导出。</p>{!loaded ? <div className="workspace-empty feature-empty"><strong>加载中...</strong></div> : visible.length ? <div className="feature-records">{visible.map(record => <article key={record.id}><div><strong>{record.name}</strong><small>{new Date(record.createdAt).toLocaleString("zh-CN")}</small></div><p className="whitespace-pre-wrap">{record.description || "暂无说明"}</p><div className="flex gap-4"><button onClick={() => { setEditing(record.id); setName(record.name); setDescription(record.description); setDialog(true); }}>编辑</button><button onClick={() => { if (!window.confirm(`确定删除备注“${record.name}”吗？`)) return; try { save(items => items.filter(item => item.id !== record.id)); } catch (failure) { setError(userFacingError(failure)); } }}>删除</button></div></article>)}</div> : <div className="workspace-empty feature-empty"><DashIcon name="folder" /><strong>{search ? "没有匹配的备注" : "暂无准备备注"}</strong><p>这是对接准备区，不是已实现的外部业务。</p></div>}</section>
    {dialog && <DashboardDialog label={editing ? "编辑准备备注" : "新增准备备注"} onClose={() => setDialog(false)} className="workspace-form-dialog"><form className="workspace-form" onSubmit={submit}><header><h2>{editing ? "编辑准备备注" : "新增准备备注"}</h2><button type="button" aria-label="关闭" className="workspace-close" onClick={() => setDialog(false)}>×</button></header><div className="workspace-form-body"><label><span>名称 <b>*</b></span><input autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder="备注名称" /></label><label><span>说明（请勿填写密码或密钥）</span><textarea maxLength={20000} value={description} onChange={event => setDescription(event.target.value)} rows={5} /></label>{error && <p className="workspace-form-error" role="alert">{error}</p>}</div><footer><button type="button" onClick={() => setDialog(false)}>取消</button><button type="submit" className="modal-primary">保存备注</button></footer></form></DashboardDialog>}
  </div>;
}
