"use client";

import { useState } from "react";
import { performance, performanceCsv, receiptLabels, type Dimension } from "@/lib/performance";
import { downloadText, EmptyState, Feedback, platforms, WorkspaceHeader, type WorkflowViewProps } from "./shared";
import styles from "./performance.module.css";

const number = (n: number | null) => n === null ? "—" : n.toLocaleString("zh-CN");
const percent = (n: number | null) => n === null ? "—" : (n * 100).toFixed(1) + "%";
const dimensions: Record<Dimension, string> = { account: "按账号", article: "按作品", platform: "按平台" };

function Roster(props: WorkflowViewProps) {
  const [platform, setPlatform] = useState(platforms[0]);
  const [account, setAccount] = useState("");
  const [editing, setEditing] = useState(-1);
  const roster = props.accountRoster ?? [];
  function reset() { setEditing(-1); setAccount(""); }
  function commit(items: typeof roster) {
    if (props.save(() => props.workflow.setAccountRoster(props.companyId, props.projectId, items), "已更新本机名册。历史任务仍显示当时的账号。")) reset();
  }
  return <section className="geo-builder geo-builder-wide">
    <header><h2>项目账号名册</h2><span>{roster.length} 个账号</span></header>
    <p className="geo-form-hint">仅保存平台和账号昵称，建发布计划时可直接选择。请勿输入密码或密钥。</p>
    <form className={styles.fields} onSubmit={event => {
      event.preventDefault();
      const item = { platform, account: account.trim() };
      if (!item.account) return props.setError("请填写账号昵称。");
      commit(editing < 0 ? [...roster, item] : roster.map((old, index) => index === editing ? item : old));
    }}>
      <label>发布平台<select value={platform} onChange={e => setPlatform(e.target.value)}>{platforms.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>账号昵称<input required maxLength={100} value={account} onChange={e => setAccount(e.target.value)} placeholder="如 品牌官方号" /></label>
      <button className="workspace-primary" disabled={!props.canWrite}>{editing < 0 ? "添加账号" : "保存修改"}</button>
      {editing >= 0 && <button type="button" onClick={reset}>取消编辑</button>}
    </form>
    {roster.map((item, index) => <div className={styles.member} key={index}>
      <span className="geo-tag">{item.platform}</span><strong>{item.account}</strong>
      <button disabled={!props.canWrite} onClick={() => { setPlatform(item.platform); setAccount(item.account); setEditing(index); }}>编辑</button>
      <button disabled={!props.canWrite} onClick={() => { if (window.confirm("从名册移除此账号？历史任务不会删除。")) commit(roster.filter((_, i) => i !== index)); }}>移除</button>
    </div>)}
  </section>;
}

export function PerformanceView({ accounts, ...props }: WorkflowViewProps & { accounts: boolean }) {
  const [dimension, setDimension] = useState<Dimension>("account");
  const [platform, setPlatform] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const { entries, groups, totals } = performance(props.data, dimension, { platform, search, from, to });
  const max = Math.max(1, ...groups.map(group => group.views ?? 0));
  const last = Math.max(1, Math.ceil(groups.length / 20));
  const current = Math.min(page, last);
  const metrics = [["发布任务", totals.total], ["登记发布", totals.published], ["仍需处理", totals.pending], ["失败", totals.failed], ["阅读 / 播放", totals.views], ["互动", totals.interactions]] as const;
  return <>
    <WorkspaceHeader title={accounts ? "发布账号" : "账号与作品数据"} description="按建单日期筛选任务，阅读与互动来自手动填写的发布回执。" onBack={props.onBack}>
      <a className="workspace-primary" href="#/publication-task">创建发布计划</a>
    </WorkspaceHeader>
    <Feedback {...props} />
    {accounts && <Roster {...props} />}
    <section className="geo-builder geo-builder-wide">
      <div className={styles.tabs}>{(Object.keys(dimensions) as Dimension[]).map(key => <button aria-pressed={key === dimension} key={key} onClick={() => { setDimension(key); setPage(1); }}>{dimensions[key]}</button>)}</div>
      <div className={styles.fields} onChange={() => setPage(1)}>
        <label>平台<select value={platform} onChange={e => setPlatform(e.target.value)}><option value="">全部平台</option>{[...new Set(props.data.publications.map(x => x.platform))].map(name => <option key={name}>{name}</option>)}</select></label>
        <label>搜索<input value={search} placeholder="账号、作品或平台" onChange={e => setSearch(e.target.value)} /></label>
        <label>建单起始<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>建单截止<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <button onClick={() => { setPlatform(""); setSearch(""); setFrom(""); setTo(""); setPage(1); }}>重置</button>
        <button className="workspace-primary" disabled={!entries.length} onClick={() => downloadText("发布明细.csv", performanceCsv(entries), "text/csv;charset=utf-8")}>导出当前筛选</button>
      </div>
      {from && to && from > to && <p role="alert" className="workspace-form-error">截止日期不能早于起始日期。</p>}
      <div className={styles.metrics}>{metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{number(value)}</strong></div>)}</div>
      <p className="geo-form-hint">互动率只计算同时填写阅读量和互动量的已发布记录。横条按阅读或播放量比较，未登记显示为「—」。</p>
      {!groups.length ? <EmptyState title="没有匹配的发布记录" description="在发布任务中登记回执后，可在此查看阅读和互动数据。" /> :
        <div className={styles.results}>{groups.slice((current - 1) * 20, current * 20).map(group => <details key={group.key}>
          <summary><span><strong>{group.name}</strong>{dimension === "account" && <small>{group.details[0].row.platform}</small>}</span>
            <span>登记发布 {group.published} / {group.total}</span><span>阅读 {number(group.views)}<progress max={max} value={group.views ?? 0} /></span>
            <span>互动 {number(group.interactions)}</span><span>互动率 {percent(group.rate)}</span>
          </summary>
          {group.details.map(({ row, day, title, account }) => <div className={styles.detail} key={row.id}>
            <span>{day} · {row.platform} · {account}</span><strong>{title}</strong>
            <span>{receiptLabels[row.status]} {row.failureReason || ""}</span>
            <span>阅读 {number(row.views ?? null)} · 互动 {number(row.interactions ?? null)}</span>
            {row.resultUrl && <a href={row.resultUrl} target="_blank" rel="noopener noreferrer">查看回执 ↗</a>}
          </div>)}
        </details>)}</div>}
      {last > 1 && <div className="geo-actions"><button disabled={current === 1} onClick={() => setPage(current - 1)}>上一页</button><span>{current} / {last}</span><button disabled={current >= last} onClick={() => setPage(current + 1)}>下一页</button></div>}
    </section>
  </>;
}
