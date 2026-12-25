"use client";

import { useId, useState, type FormEvent } from "react";
import type { PublicationTask } from "@/lib/geo-workflow";
import {
  accountKey, beijingInput, buildPublicationPlan, publicationChange, publicationReceipt, publicationRows,
  publicationStart, type PublicationPlan, type PublishingAccount,
} from "@/lib/publication-plan";
import { downloadText, EmptyState, Feedback, httpUrl, platforms, WorkflowNotice, WorkspaceHeader, type WorkflowViewProps } from "./shared";
import styles from "./publication-center.module.css";

const labels = { draft: "草稿", queued: "待发布", paused: "已暂停", reviewing: "审核中", failed: "发布失败", canceled: "已取消", published: "已发布" };
const initialPlan: PublicationPlan = { articleIds: [], accounts: [], assignment: "broadcast", start: "", interval: 0, unit: "hour" };
const blankAccount = { platform: platforms[0], account: "" };
const blankFilters = { search: "", platform: "", batch: "", status: "" };
type EditorProps = { context: WorkflowViewProps; done: () => void };
type Preview = ReturnType<typeof buildPublicationPlan>;

function accountLabel(item: { platform: string; account?: string }) {
  return item.platform + (item.account ? " · " + item.account : "");
}
function scheduleText(value: string) {
  return beijingInput(value).replace("T", " ") || "未排期";
}
function articleTitle(props: WorkflowViewProps, id: string) {
  return props.data.articles.find((article) => article.id === id)?.title || "未关联文章";
}
function usedAccounts(props: WorkflowViewProps) {
  const targets = new Map<string, PublishingAccount>();
  for (const target of props.accountRoster ?? []) targets.set(accountKey(target), target);
  for (const task of props.data.publications) {
    if (!task.account) continue;
    const target = { platform: task.platform, account: task.account };
    targets.set(accountKey(target), target);
  }
  return Array.from(targets.values());
}

function AccountPicker({ context, value, change }: {
  context: WorkflowViewProps;
  value: PublishingAccount;
  change: (item: PublishingAccount) => void;
}) {
  const list = useId();
  const used = usedAccounts(context);
  const options = Array.from(new Set([...platforms, ...used.map((item) => item.platform), value.platform]));
  return <>
    <label>平台<select aria-label="发布平台" value={value.platform} onChange={(event) => change({ platform: event.target.value, account: "" })}>
      {options.map((name) => <option key={name}>{name}</option>)}
    </select></label>
    <label>账号名称<input aria-label="发布账号" value={value.account} maxLength={100} placeholder="输入或选择已用账号" list={list} onChange={(event) => change({ ...value, account: event.target.value })} /></label>
    <datalist id={list}>{used.filter((target) => target.platform === value.platform).map((item) => <option key={item.account} value={item.account} />)}</datalist>
  </>;
}

function SingleEditor({ context, task, done }: EditorProps & { task?: PublicationTask }) {
  const [articleId, setArticle] = useState(task?.articleId || "");
  const [target, setTarget] = useState({ platform: task?.platform || platforms[0], account: task?.account || "" });
  const [time, setTime] = useState(beijingInput(task?.scheduledAt || ""));
  const accounts = usedAccounts(context);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (context.save(() => {
      if (!context.data.articles.some((item) => item.id === articleId)) throw new Error("请选择当前项目中的有效文章。");
      const scheduledAt = task && time === beijingInput(task.scheduledAt) ? task.scheduledAt : time ? new Date(publicationStart(time, Date.now())).toISOString() : "";
      const input = {
        articleId, platform: target.platform, account: target.account.trim() || undefined, scheduledAt,
        status: !scheduledAt ? "draft" as const : task?.status === "paused" ? "paused" as const : "queued" as const,
        companyId: context.companyId, projectId: context.projectId,
      };
      if (task) context.workflow.update("publications", task.id, input);
      else context.workflow.addPublication(input);
    }, "已保存本机发布任务，未向平台发送内容。")) {
      setArticle(""); setTime(""); setTarget(blankAccount); done();
    }
  }
  return <form className={styles.form} onSubmit={submit}>
    <div className={styles.fields}>
      <label>文章<select aria-label="发布文章" value={articleId} onChange={(event) => setArticle(event.target.value)}>
        <option value="">请选择文章</option>
        {context.data.articles.map((item) => <option key={item.id} value={item.id}>{item.title}（{item.status === "approved" ? "审核通过" : "尚未通过审核"}）</option>)}
      </select></label>
      <AccountPicker context={context} value={target} change={setTarget} />
      <label>北京时间（留空为草稿）<input aria-label="计划时间" type="datetime-local" value={time} onChange={(event) => setTime(event.target.value)} /></label>
    </div>
    {!!accounts.length && <details><summary>从名册和历史任务选择账号（{accounts.length}）</summary>
      <div className={styles.chips}>{accounts.map((item) => <button type="button" key={accountKey(item)} aria-pressed={accountKey(target) === accountKey(item)} onClick={() => setTarget(item)}>{accountLabel(item)}</button>)}</div>
    </details>}
    <div className="geo-actions">
      {task && <button type="button" onClick={done}>取消编辑</button>}
      <button type="submit" className="workspace-primary" disabled={!context.canWrite || !context.data.articles.length}>保存本机发布任务</button>
    </div>
  </form>;
}

function BatchEditor({ context, done }: EditorProps) {
  const [plan, setPlan] = useState(initialPlan);
  const [target, setTarget] = useState(blankAccount);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Preview>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [warning, setWarning] = useState("");
  const matching = context.data.articles.filter((article) => article.title.toLowerCase().includes(query.trim().toLowerCase()));
  const reusable = usedAccounts(context).filter((used) => !plan.accounts.some((item) => accountKey(item) === accountKey(used)));
  function modify(change: Partial<PublicationPlan>) {
    setPlan({ ...plan, ...change });
    setPreview([]); setRemoved([]); setWarning("");
  }
  function addAccount(item: PublishingAccount) {
    if (!item.account.trim()) { setWarning("请填写发布账号名称。"); return; }
    if (plan.accounts.some((target) => accountKey(target) === accountKey(item))) { setWarning("该账号已添加。"); return; }
    modify({ accounts: [...plan.accounts, { ...item, account: item.account.trim() }] });
    setTarget({ ...target, account: "" });
  }
  function checkPlan() {
    if (target.account.trim()) throw new Error("请先添加已填写的账号，或清空账号输入框。");
    if (plan.articleIds.some((id) => !context.data.articles.some((item) => item.id === id))) throw new Error("部分文章已移除，请重新选择。");
    return buildPublicationPlan(plan, Date.now());
  }
  function inspect() {
    try {
      setPreview(checkPlan()); setRemoved([]); setWarning("");
    } catch (error) { setWarning(error instanceof Error ? error.message : "请检查发布设置。"); }
  }
  function create() {
    try {
      const entries = publicationRows(checkPlan(), removed);
      const batchId = crypto.randomUUID();
      if (context.save(() => context.workflow.addPublications(entries.map((entry) => ({
        ...entry, batchId, companyId: context.companyId, projectId: context.projectId,
      }))), "已一次保存 " + entries.length + " 条本机计划，未提交平台。")) {
        setPlan(initialPlan); setPreview([]); setRemoved([]); setWarning(""); setQuery(""); done();
      }
    } catch (error) { setWarning(error instanceof Error ? error.message : "请核对发布清单。"); }
  }
  return <div className={styles.form}>
    <div className={styles.columns}>
      <section>
        <h3>1　选账号 · {plan.accounts.length} 个</h3>
        <div className={styles.fields}>
          <AccountPicker context={context} value={target} change={(value) => { setTarget(value); setPreview([]); setWarning(""); }} />
          <button className="geo-small-button" onClick={() => addAccount(target)}>添加账号</button>
        </div>
        <div className={styles.chips}>
          {plan.accounts.map((item, index) => <button key={accountKey(item)} aria-label={"移除账号 " + accountLabel(item)} onClick={() => modify({ accounts: plan.accounts.filter((row) => row !== item) })}>{index + 1}. {accountLabel(item)}　×</button>)}
        </div>
        {!!reusable.length && <details open><summary>账号名册及历史账号（{reusable.length}）</summary><div className={styles.chips}>
          {reusable.map((item) => <button key={accountKey(item)} onClick={() => addAccount(item)}>＋ {accountLabel(item)}</button>)}
        </div></details>}
      </section>
      <section>
        <h3>2　选文章 · {plan.articleIds.length} 篇</h3>
        <div className={styles.fields}>
          <input aria-label="筛选待发布文章" placeholder="搜索文章标题" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button className="geo-small-button" disabled={!matching.length} onClick={() => modify({ articleIds: [...new Set([...plan.articleIds, ...matching.map((item) => item.id)])] })}>全选结果</button>
          <button className="geo-small-button" disabled={!plan.articleIds.length} onClick={() => modify({ articleIds: [] })}>清空</button>
        </div>
        <div className={styles.articles}>
          {!matching.length && <p className="geo-form-hint">没有匹配的文章。</p>}
          {matching.map((article) => {
            const index = plan.articleIds.indexOf(article.id);
            return <label key={article.id}>
              <input type="checkbox" checked={index >= 0} onChange={() => modify({ articleIds: index >= 0 ? plan.articleIds.filter((id) => id !== article.id) : [...plan.articleIds, article.id] })} />
              <span>{index >= 0 && (index + 1) + ". "}{article.title}（{article.status === "approved" ? "审核通过" : "尚未通过审核"}）</span>
            </label>;
          })}
        </div>
      </section>
    </div>
    <h3>3　确认发布 · 时间与清单</h3>
    <div className={styles.fields}>
      <label>分配方式<select value={plan.assignment} onChange={(event) => modify({ assignment: event.target.value as PublicationPlan["assignment"] })}>
        <option value="broadcast">每个账号都发</option><option value="balanced">轮流分配</option>
      </select></label>
      <label>开始时间（北京，留空立即入队）<input type="datetime-local" value={plan.start} onChange={(event) => modify({ start: event.target.value })} /></label>
      <label>同一账号发布间隔<input type="number" min="0" max="999" step="1" value={Number.isFinite(plan.interval) ? plan.interval : ""} onChange={(event) => modify({ interval: event.target.valueAsNumber })} /></label>
      <label>间隔单位<select value={plan.unit} onChange={(event) => modify({ unit: event.target.value as PublicationPlan["unit"] })}>
        <option value="minute">分钟</option><option value="hour">小时</option><option value="day">天</option>
      </select></label>
    </div>
    <p className="geo-form-hint">{plan.assignment === "balanced" ? "按选择顺序轮流分配，每篇只发一个账号。" : "每篇文章分给所有已选账号。"}每批最多 100 条。移除行保留其他任务的原排期。</p>
    {warning && <p role="alert" className="workspace-form-error">{warning}</p>}
    {!!preview.length && <>
      <div className={styles.preview}><table>
        <thead><tr><th>文章</th><th>账号</th><th>预计时间（北京）</th><th>操作</th></tr></thead>
        <tbody>{preview.map((item) => {
          const hidden = removed.includes(item.key);
          return <tr key={item.key} className={hidden ? styles.removed : ""}>
            <td>{articleTitle(context, item.articleId)}</td><td>{accountLabel(item)}</td><td>{scheduleText(item.scheduledAt)}</td>
            <td><button className="geo-small-button" onClick={() => { setRemoved(hidden ? removed.filter((key) => key !== item.key) : [...removed, item.key]); setWarning(""); }}>{hidden ? "恢复" : "移除"}</button></td>
          </tr>;
        })}</tbody>
      </table></div>
      {!plan.start && <p className="geo-form-hint">立即入队以确认时刻为准。</p>}
    </>}
    <div className="geo-actions">
      {!!removed.length && !!preview.length && <button onClick={() => { setRemoved([]); setWarning(""); }}>恢复已移除任务</button>}
      {!preview.length ? <button className="workspace-primary" disabled={!context.data.articles.length} onClick={inspect}>预览发布清单</button> :
        <button className="workspace-primary" disabled={!context.canWrite || preview.length === removed.length} onClick={create}>确认创建 {preview.length - removed.length} 条本机任务</button>}
    </div>
  </div>;
}

function PublicationRow({ context, item, edit }: { context: WorkflowViewProps; item: PublicationTask; edit: () => void }) {
  const [action, setAction] = useState<"receipt" | "fail" | "remove" | "cancel" | "">("");
  const [reason, setReason] = useState("");
  const [url, setUrl] = useState(item.resultUrl || "");
  const [views, setViews] = useState(item.views?.toString() ?? "");
  const [interactions, setInteractions] = useState(item.interactions?.toString() ?? "");
  const [error, setError] = useState("");
  const title = articleTitle(context, item.articleId);
  const { status } = item;
  function openReceipt() {
    setUrl(item.resultUrl || "");
    setViews(item.views?.toString() ?? "");
    setInteractions(item.interactions?.toString() ?? "");
    setError("");
    setAction("receipt");
  }
  const editable = ["draft", "queued", "paused"].includes(status);
  const recordable = ["queued", "reviewing"].includes(status);
  function change(next: Parameters<typeof publicationChange>[1]) {
    if (context.save(() => context.workflow.update("publications", item.id, publicationChange(item, next, Date.now(), reason)), "已更新本机任务，未向平台发送任何信息。")) setAction("");
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (action === "remove") {
      context.save(() => context.workflow.remove("publications", item.id), "本机记录已删除。");
    } else if (action === "cancel" || action === "fail") {
      if (action === "fail" && !reason.trim()) { setError("请填写失败原因。"); return; }
      change(action);
    } else if (action === "receipt") {
      try {
        const receipt = publicationReceipt(url, views, interactions);
        if (context.save(() => context.workflow.update("publications", item.id, receipt), "已登记人工回执，未联网核验。")) setAction("");
      } catch (failure) { setError(failure instanceof Error ? failure.message : "请核对回执。"); }
    }
  }
  const result = httpUrl(item.resultUrl || "");
  return <article className={styles.row}>
    <div className={styles.identity}>
      <span data-status={status}>{labels[status]}</span>
      <div>
        <strong>{title}</strong>
        <p>{accountLabel(item)} · {scheduleText(item.scheduledAt)}{item.batchId && " · 批次 " + item.batchId.slice(0, 8)}{!!item.retries && " · 重试 " + item.retries + " 次"}</p>
        {item.failureReason && <p className="workspace-form-error">{status === "failed" ? "失败原因" : "上次失败"}　{item.failureReason}</p>}
        {!!item.failureHistory?.length && <details><summary>失败记录（最近 {item.failureHistory.length} 次）</summary>
          <ol>{item.failureHistory.slice().reverse().map((entry, index) => <li key={index}>{scheduleText(entry.at)}　{entry.reason}</li>)}</ol>
        </details>}
        {status === "published" && <p>人工回执 · 阅读 / 播放 {item.views ?? "未填"} · 互动 {item.interactions ?? "未填"}　{result && <a href={result} target="_blank" rel="noreferrer">查看作品 ↗</a>}</p>}
      </div>
    </div>
    {!action && context.canWrite && <div className="geo-record-actions">
      {editable && <button onClick={edit}>编辑</button>}
      {status === "draft" && <button onClick={() => change("queue")}>立即入队</button>}
      {status === "queued" && <><button onClick={() => change("pause")}>暂停</button><button onClick={() => change("review")}>登记审核中</button></>}
      {status === "paused" && <button onClick={() => change("resume")}>恢复</button>}
      {status === "failed" && <button onClick={() => change("retry")}>重试入队</button>}
      {recordable && <button onClick={() => { setReason(""); setError(""); setAction("fail"); }}>登记失败</button>}
      {(recordable || status === "published") && <button onClick={openReceipt}>{status === "published" ? "更新回执与数据" : "登记发布回执"}</button>}
      {editable && <button onClick={() => setAction("cancel")}>取消任务</button>}
      <button className="geo-delete" onClick={() => setAction("remove")}>删除</button>
    </div>}
    {action && <form className={"geo-builder " + styles.inline} onSubmit={submit}>
      {action === "receipt" && <>
        <label>实际作品链接<input aria-label="实际作品链接" type="url" required maxLength={2048} placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} /></label>
        <div className={styles.fields}>
          <label>阅读 / 播放量<input inputMode="numeric" placeholder="可选" value={views} onChange={(event) => setViews(event.target.value)} /></label>
          <label>互动量<input inputMode="numeric" placeholder="可选" value={interactions} onChange={(event) => setInteractions(event.target.value)} /></label>
        </div>
        <p>仅登记你已在平台上确认发布的作品及实际数据。留空表示未知。</p>
      </>}
      {action === "fail" && <label>失败原因<textarea rows={2} maxLength={1000} required value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      {action === "remove" && <p>确定永久删除这条本机记录及回执吗？平台上的作品不受影响。</p>}
      {action === "cancel" && <p>取消后保留本机任务记录，无法恢复。</p>}
      {error && <p role="alert" className="workspace-form-error">{error}</p>}
      <div className="geo-actions">
        <button type="button" onClick={() => { setAction(""); setError(""); }}>返回</button>
        <button className="workspace-primary" disabled={!context.canWrite} type="submit">{{ remove: "确认删除", receipt: "保存人工回执", fail: "保存失败原因", cancel: "确认取消任务" }[action]}</button>
      </div>
    </form>}
  </article>;
}

export function PublicationView(props: WorkflowViewProps) {
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [editing, setEditing] = useState("");
  const [filters, setFilters] = useState(blankFilters);
  const [page, setPage] = useState(1);
  const tasks = props.data.publications;
  const task = tasks.find((row) => row.id === editing && ["draft", "queued", "paused"].includes(row.status));
  const batches = [...new Set(tasks.flatMap((row) => row.batchId ? [row.batchId] : []))];
  const titleMap = new Map(props.data.articles.map((article) => [article.id, article.title]));
  const visible = tasks.filter((row) => (!filters.status || filters.status === row.status)
    && (!filters.platform || filters.platform === row.platform) && (!filters.batch || filters.batch === row.batchId)
    && [titleMap.get(row.articleId), row.platform, row.account, row.batchId, row.failureReason, ...(row.failureHistory || []).map((entry) => entry.reason)].join(" ").toLowerCase().includes(filters.search.trim().toLowerCase()));
  const pages = Math.max(1, Math.ceil(visible.length / 20));
  const current = Math.min(page, pages);
  function filter(change: Partial<typeof filters>) { setFilters({ ...filters, ...change }); setPage(1); }
  const pausable = visible.filter((item) => item.status === "queued");
  const resumable = visible.filter((item) => item.status === "paused");
  function updateBatch(action: "pause" | "resume") {
    const rows = action === "pause" ? pausable : resumable;
    if (!filters.batch || !rows.length) return;
    const ids = rows.map((item) => item.id);
    props.save(() => props.workflow.updateMany("publications", ids, publicationChange(rows[0], action, Date.now())),
      "已" + (action === "pause" ? "暂停" : "恢复") + "筛选范围中的 " + ids.length + " 条本机任务。");
  }
  function exportList(results: boolean) {
    const rows = results ? visible.filter((row) => row.status === "published").map((row) => ({
      ...row, title: titleMap.get(row.articleId), source: "人工登记，未联网核验",
    })) : visible;
    downloadText(results ? "作品数据.json" : "本机发布队列.json", JSON.stringify(rows, null, 2), "application/json");
  }
  return <>
    <WorkspaceHeader title="发布任务" description="按账号安排文章，查看任务进度，登记发布回执和作品数据。" onBack={props.onBack} />
    <WorkflowNotice>这里仅记录本机计划。排期、重试和取消均不会操作外部平台。审核、发布结果和阅读数据由你手动登记，时间均为北京时间。</WorkflowNotice>
    <Feedback {...props} />
    <section className="geo-builder geo-builder-wide" id="publication-composer">
      <header><h2>{task ? "编辑本机任务" : "新建本机任务"}</h2>
        {!task && <div className={styles.tabs}>
          <button aria-pressed={mode === "single"} onClick={() => setMode("single")}>单条任务</button>
          <button aria-pressed={mode === "batch"} onClick={() => setMode("batch")}>批量排期</button>
        </div>}
      </header>
      {!props.data.articles.length && <p className={styles.hint}>当前范围没有文章。<a href="#/article">前往文章管理，新建或导入文章 →</a></p>}
      {task && <SingleEditor key={task.id} task={task} context={props} done={() => setEditing("")} />}
      <div hidden={mode !== "single" || !!task}><SingleEditor context={props} done={() => filter(blankFilters)} /></div>
      <div hidden={mode !== "batch" || !!task}><BatchEditor context={props} done={() => filter(blankFilters)} /></div>
    </section>
    <section className="geo-record-panel geo-record-panel-wide">
      <header><h2>本机发布队列</h2><span>共 {visible.length} 条 · 北京时间</span></header>
      <div className="geo-filter">
        <input aria-label="搜索发布任务" placeholder="搜索文章、账号或失败原因" value={filters.search} onChange={(event) => filter({ search: event.target.value })} />
        <select aria-label="筛选发布状态" value={filters.status} onChange={(event) => filter({ status: event.target.value })}><option value="">全部状态</option>{Object.entries(labels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select>
        <select aria-label="筛选发布平台" value={filters.platform} onChange={(event) => filter({ platform: event.target.value })}><option value="">全部平台</option>{Array.from(new Set(tasks.map((item) => item.platform))).map((name) => <option key={name}>{name}</option>)}</select>
        <select aria-label="筛选批次" value={filters.batch} onChange={(event) => filter({ batch: event.target.value })}><option value="">全部批次</option>{batches.map((id) => <option key={id} value={id}>{id.slice(0, 8)}</option>)}</select>
        <button className="geo-small-button" onClick={() => filter(blankFilters)}>重置</button>
        <button className="geo-small-button" disabled={!visible.length} onClick={() => exportList(false)}>导出队列</button>
        <button className="geo-small-button" disabled={!visible.some((item) => item.status === "published")} onClick={() => exportList(true)}>导出作品数据</button>
      </div>
      {!!filters.batch && props.canWrite && <div className="geo-filter">
        <span>本批次内符合筛选条件的所有页</span>
        <button className="geo-small-button" disabled={!pausable.length} onClick={() => updateBatch("pause")}>批量暂停（{pausable.length}）</button>
        <button className="geo-small-button" disabled={!resumable.length} onClick={() => updateBatch("resume")}>批量恢复（{resumable.length}）</button>
      </div>}
      {visible.length ? visible.slice((current - 1) * 20, current * 20).map((item) => <PublicationRow key={item.id + ":" + item.status} context={props} item={item} edit={() => {
        setEditing(item.id);
        document.getElementById("publication-composer")?.scrollIntoView({ block: "start" });
      }} />) : <EmptyState title="暂无匹配发布任务" description="选择文章建立本机任务，或重置筛选条件。" />}
      {pages > 1 && <div className="geo-filter">
        <button className="geo-small-button" disabled={current === 1} onClick={() => setPage(current - 1)}>上一页</button>
        <span>第 {current} / {pages} 页</span>
        <button className="geo-small-button" disabled={current === pages} onClick={() => setPage(current + 1)}>下一页</button>
      </div>}
    </section>
  </>;
}
