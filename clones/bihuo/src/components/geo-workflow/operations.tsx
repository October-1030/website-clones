"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAnalyticsClock } from "@/components/analytics-clock";
import type { GeoReport, IndexRecord } from "@/lib/geo-workflow";
import { assessAnswer, buildIndexBatch, buildIndexRequery, buildManualIndexBatch, checkIndexQueue, indexHistories, indexHistoryKey, indexingTemplate, isIndexPending, parseTargetWords, questionPlatforms, summarizeIndexing, type IndexInput, type ManualIndexRow, type RequeryMode } from "@/lib/indexing-import";
import { IndexScreenshotField, IndexScreenshotPreview } from "./index-screenshot";
import { aiPlatforms, downloadText, EmptyState, Feedback, formatDate, GenerationButton, httpUrl, RecordActions, TaskHistory, WorkflowNotice, WorkspaceHeader, type WorkflowViewProps } from "./shared";
import styles from "./operations.module.css";

export { PublicationView } from "./publication-center";

const indexLabels = { included: "已收录", "not-found": "未发现", pending: "待核验" };
const recommendationLabels = { yes: "人工确认推荐", no: "人工确认未推荐", unknown: "推荐待判定" };
const platforms = [...new Set([...aiPlatforms.filter(name => name !== "其他"), "纳米 AI 搜索", "ChatGPT", "Gemini", "Grok", "Perplexity", "Poe", "其他"])];
const emptyEvidence = {
  id: "", articleId: "", platform: platforms[0], query: "", url: "", status: "pending" as IndexRecord["status"],
  evidenceText: "", targets: "", failureReason: "", screenshot: "", recommendation: "unknown" as NonNullable<IndexRecord["recommendation"]>,
};
type IndexProps = WorkflowViewProps & { projectTargetWords?: string[] };

function resultLabel(item: IndexInput) {
  if (item.failureReason) return "查询失败";
  if (item.checkingAt) return "核验中";
  if (item.status === "pending") return indexLabels.pending;
  if (item.targetWords?.length) return item.status === "included" ? "命中目标词" : "未命中目标词";
  return `人工记录 · ${indexLabels[item.status]}`;
}

function describeEvidence(item: IndexInput) {
  return [
    resultLabel(item),
    item.failureReason && `原因 ${item.failureReason}`,
    item.targetWords?.length && `目标词 ${item.targetWords.join("、")}`,
    item.matchedWords?.length && `命中词 ${item.matchedWords.join("、")}`,
    item.url ? "已填写链接" : "无链接",
    recommendationLabels[item.recommendation || "unknown"],
  ].filter(Boolean).join(" · ");
}

function IndexTotals({ rows }: { rows: IndexInput[] }) {
  const counts = summarizeIndexing(rows);
  const active = rows.filter(item => item.checkingAt).length;
  return <div className={styles.totals}>
    <span>待核验 {counts.manualPending - active}</span><span>核验中 {active}</span><span>失败 {counts.failedChecks}</span>
    <span>命中 {counts.keywordHits}</span><span>未命中 {counts.keywordMisses}</span>
    <span>人工收录 {counts.manualIncluded}</span><span>人工未发现 {counts.manualNotFound}</span>
    <span>附链接 {counts.citationLinks}</span><span>人工推荐 {counts.recommended}</span>
    <span>人工未推荐 {counts.notRecommended}</span>
  </div>;
}

const firstRows = () => [{ key: 1, query: "", targets: "" }, { key: 2, query: "", targets: "" }];
function BatchIndexForm(props: IndexProps & { manual?: boolean; onAdded: () => void }) {
  const [rows, setRows] = useState(firstRows);
  const counter = useRef(2);
  const manual = props.manual;
  function updateRow(key: number, patch: Partial<ManualIndexRow>) {
    setRows(current => current.map(row => row.key === key ? { ...row, ...patch } : row));
  }
  const [mode, setMode] = useState<"plan" | "table">("plan");
  const [questions, setQuestions] = useState("");
  const [table, setTable] = useState("");
  const [targets, setTargets] = useState(props.projectTargetWords?.join("、") || "");
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<IndexInput[]>([]);
  const [reading, setReading] = useState(false);
  const isPlan = mode === "plan";
  function previewRows(event: FormEvent) {
    event.preventDefault();
    props.setError("");
    try {
      const inputs = manual ? buildManualIndexBatch(rows, selected) : buildIndexBatch(isPlan ? questions : table, { mode, platforms: selected, targets });
      checkIndexQueue(props.data.indexing, inputs.map(row => ({ ...row, companyId: props.companyId, projectId: props.projectId })));
      setPreview(inputs);
    } catch (error) {
      setPreview([]);
      props.setError(error instanceof Error ? error.message : "无法读取，请检查输入格式。");
    }
  }
  async function loadFile(file: File) {
    setReading(true);
    setPreview([]);
    try {
      if (!/\.(csv|tsv)$/i.test(file.name) || file.size > 2_000_000) throw new Error("请上传不超过 2 MB 的 CSV 或 TSV 文件。");
      const value = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!value.trim()) throw new Error("文件没有内容。");
      setTable(value);
      props.setError("");
    } catch (error) {
      props.setError(error instanceof TypeError ? "文件读取失败，请另存为 UTF-8 编码再上传。" : error instanceof Error ? error.message : "文件读取失败。");
    } finally { setReading(false); }
  }
  function commit() {
    if (!preview.length || !props.canWrite) return;
    const batchId = crypto.randomUUID();
    const inputs = preview.map(row => ({ ...row, batchId, companyId: props.companyId, projectId: props.projectId }));
    if (props.save(() => props.workflow.addIndexRecords(inputs), `已新增 ${inputs.length} 条本机记录，批次 ${batchId.slice(0, 8)}。`)) {
      setPreview([]);
      if (manual) setRows(firstRows());
      else if (isPlan) setQuestions("");
      else setTable("");
      props.onAdded();
    }
  }
  return <form className="geo-builder geo-builder-wide" onSubmit={previewRows} onChangeCapture={() => { setPreview([]); props.setError(""); }}>
    <header><h2>{manual ? "手动创建题目" : "批量核验"}</h2><span>单批最多 100 条</span></header>
    {manual ? <>
      <p className="geo-form-hint">一行一题，每题可设置不同的目标词，多个用顿号隔开。整行留空会跳过。</p>
      <div className={styles.manualRows}>
        {rows.map((row, index) => <div className={styles.manualRow} key={row.key}>
          <label>问题 {index + 1}
            <input value={row.query} maxLength={300} placeholder="填写查询问题" onChange={event => updateRow(row.key, { query: event.target.value })} />
          </label>
          <label>目标词 {index + 1}
            <input value={row.targets} maxLength={10100} placeholder="品牌名、产品名" onChange={event => updateRow(row.key, { targets: event.target.value })} />
          </label>
          <button className="geo-small-button" type="button" aria-label={`移除第 ${index + 1} 行`} onClick={() => {
            setPreview([]);
            setRows(rows.length > 1 ? rows.filter(item => item.key !== row.key) : [{ key: row.key, query: "", targets: "" }]);
          }}>{rows.length > 1 ? "移除" : "清空"}</button>
        </div>)}
      </div>
      <div className={styles.options}>
        <button type="button" className="geo-small-button" disabled={rows.length >= 100} onClick={() => {
          setPreview([]);
          setRows([...rows, { key: ++counter.current, query: "", targets: "" }]);
        }}>加一行</button>
        {props.projectTargetWords?.length ? <button type="button" className="geo-small-button" onClick={() => {
          setPreview([]);
          setRows(rows.map(row => row.query.trim() && !row.targets.trim() ? { ...row, targets: props.projectTargetWords!.join("、") } : row));
        }}>用项目目标词补空</button> : null}
      </div>
    </> : <>
    <div className={styles.options}>
      <label className="geo-check-label"><input type="radio" name="batch-mode" checked={isPlan} onChange={() => setMode("plan")} />多平台待查</label>
      <label className="geo-check-label"><input type="radio" name="batch-mode" checked={!isPlan} onChange={() => setMode("table")} />导入 CSV / TSV</label>
    </div>
    {isPlan ? <>
      <label>查询问题（每行一个）<textarea rows={4} maxLength={30100} value={questions} onChange={event => setQuestions(event.target.value)} placeholder="填写要在各平台查询的问题" /></label>
      {props.data.questions.length > 0 && <label>从问题库追加<select aria-label="从问题库追加" value="" onChange={event => {
        const item = props.data.questions.find(question => question.id === event.target.value);
        if (item) setQuestions([questions.trim(), item.text].filter(Boolean).join("\n"));
      }}><option value="">请选择问题</option>{props.data.questions.map(item => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>}
    </> : <>
      <div className={styles.options}>
        <label>上传 UTF-8 表格（最多 2 MB）<input type="file" disabled={reading} accept=".csv,.tsv" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void loadFile(file);
        }} /></label>
        <button className="geo-small-button" type="button" onClick={() => downloadText("收录核验样表.csv", "\uFEFF" + indexingTemplate, "text/csv;charset=utf-8")}>下载样表</button>
      </div>
      <label>粘贴表格（请包含表头）<textarea aria-label="粘贴收录表格" rows={5} value={table} disabled={reading} onChange={event => setTable(event.target.value)} placeholder={indexingTemplate.split("\r\n")[0]} /></label>
      <p className="geo-form-hint">问题必填。平台和目标词为空时使用下方选择。回答留空生成待核验记录，已有结果的每行仅限一个平台。是否推荐填写“是”“否”或留空。导入会新增记录，已有记录请单独编辑。</p>
    </>}
    <label>{isPlan ? "目标词" : "默认目标词"}（用 | 或顿号分隔）<input aria-label="批量目标词" value={targets} onChange={event => setTargets(event.target.value)} /></label>
    </>}
    <fieldset><legend className="geo-form-hint">{isPlan ? "选择待查平台" : "默认平台（表格已指定平台可不选）"}</legend>
      <div className={styles.options}>{platforms.map(name => <label className="geo-check-label" key={name}>
        <input type="checkbox" checked={selected.includes(name)} onChange={event => setSelected(event.target.checked ? [...selected, name] : selected.filter(item => item !== name))} />{name}
      </label>)}</div>
    </fieldset>
    {preview.length > 0 && <div className={styles.preview}>
      <strong>待新增 {preview.length} 条</strong>
      <IndexTotals rows={preview} />
      <ol>{preview.map((row, index) => <li key={index}>{index + 1}. {row.platform} · {row.query}<br />{describeEvidence(row)}</li>)}</ol>
    </div>}
    {props.error && <p role="alert" className="workspace-form-error">{props.error}</p>}
    <div className="geo-actions">
      <button type="submit" disabled={reading}>{reading ? "正在读取…" : "预览批次"}</button>
      <button type="button" className="workspace-primary" disabled={!props.canWrite || !preview.length} onClick={commit}>确认新增{preview.length ? ` ${preview.length} 条` : ""}</button>
    </div>
  </form>;
}

type Requery = { source: IndexRecord; mode: RequeryMode };

function RequeryDialog({ request, rows, onClose, onConfirm }: {
  request: Requery;
  rows: IndexRecord[];
  onClose: () => void;
  onConfirm: (names: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  const { source, mode } = request;
  const inputs = buildIndexRequery(rows, source, mode, "preview");
  const names = inputs.map(item => item.platform);
  let conflict = "";
  try { checkIndexQueue(rows, inputs); }
  catch (error) { conflict = error instanceof Error ? error.message : "该任务已在队列中。"; }
  return <dialog ref={dialog} className={styles.dialog} onCancel={onClose} aria-labelledby="requery-heading">
    <h2 id="requery-heading">{mode === "question" ? "重新查询这道题？" : "在这个平台重新查询？"}</h2>
    <p>{source.query}</p>
    <strong>{names.join("、")}</strong>
    {conflict ? <p role="alert" className="workspace-form-error">{conflict} 本次未新增记录。</p> :
      <p>新增 {names.length} 条本机待核验记录，保留原结果。请自行查询并填写新的回答。</p>}
    <div className="geo-actions">
      <button type="button" onClick={onClose}>{conflict ? "返回" : "取消"}</button>
      {!conflict && <button className="workspace-primary" type="button" onClick={() => onConfirm(names)}>确认复测</button>}
    </div>
  </dialog>;
}

export function IndexingView(props: IndexProps) {
  const [draft, setDraft] = useState({ ...emptyEvidence });
  const [screenshotBusy, setScreenshotBusy] = useState(false);
  const [tab, setTab] = useState<"single" | "batch" | "manual">("single");
  const [request, setRequest] = useState<Requery | null>(null);
  const [historyKey, setHistoryKey] = useState("");
  const histories = indexHistories(props.data.indexing);
  const results = useRef<HTMLElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const allPlatforms = [...new Set([...platforms, ...props.data.indexing.map(item => item.platform)])];
  const validPeriod = !startDate || !endDate || startDate <= endDate;
  const history = histories.get(historyKey);
  const filtered = (history || props.data.indexing).filter(item => {
    const time = new Date(item.createdAt).getTime();
    const text = [item.query, item.platform, item.evidenceText, item.url, item.batchId, item.failureReason, ...(item.targetWords || [])].join(" ");
    return validPeriod && text.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!status || (item.failureReason ? "failed" : item.checkingAt ? "checking" : item.status) === status) &&
      (!recommendation || (item.recommendation || "unknown") === recommendation) &&
      (!platformFilter || item.platform === platformFilter) &&
      (!startDate || time >= new Date(`${startDate}T00:00:00`).getTime()) &&
      (!endDate || time <= new Date(`${endDate}T23:59:59.999`).getTime());
  });
  let words: string[] = [];
  let wordsError = "";
  try { words = parseTargetWords(draft.targets); }
  catch (error) { wordsError = error instanceof Error ? error.message : "目标词无效。"; }
  const { status: assessed, matchedWords } = assessAnswer(words, draft.evidenceText, draft.failureReason.trim(), draft.status);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (screenshotBusy || !props.canWrite) return;
    if (wordsError) return props.setError(wordsError);
    if (!draft.query.trim()) return props.setError("请填写用于核验的搜索问题或关键词。");
    const url = httpUrl(draft.url);
    if (url === null || url.length > 2000) return props.setError("链接仅允许不含登录信息的 HTTP 或 HTTPS 地址，最多 2000 字。");
    const evidenceText = draft.evidenceText.trim();
    const failureReason = draft.failureReason.trim();
    if (failureReason && (url || evidenceText)) return props.setError("失败记录不能同时填写回答或引用链接。补录结果时请先清空失败原因。");
    if (draft.recommendation !== "unknown" && !evidenceText) return props.setError("人工判定推荐前，请先填写回答原文。");
    if (assessed === "included" && !url && !evidenceText && !draft.screenshot) return props.setError("标记已收录时，请提供证据链接、截图或核验原文。");
    const input = {
      articleId: draft.articleId, platform: draft.platform, query: draft.query.trim(), url, status: assessed,
      evidenceText, failureReason, targetWords: words, matchedWords, recommendation: draft.recommendation,
      companyId: props.companyId, projectId: props.projectId, screenshot: draft.screenshot || undefined,
    };
    if (props.save(() => draft.id ? props.workflow.update("indexing", draft.id, input) : props.workflow.addIndexRecord(input), "本机核验记录已保存。")) {
      setDraft({ ...emptyEvidence });
      if (!draft.id) showRecords();
    }
  }
  function edit(item: IndexRecord) {
    props.setError("");
    setTab("single");
    setDraft({
      id: item.id, articleId: item.articleId, platform: item.platform, query: item.query, url: item.url,
      status: item.status, evidenceText: item.evidenceText || "", targets: item.targetWords?.join("、") || "",
      failureReason: item.failureReason || "", recommendation: item.recommendation || "unknown", screenshot: item.screenshot || "",
    });
    editor.current?.scrollIntoView({ block: "start" });
  }
  function showRecords(key = "") {
    setSearch(""); setStatus(""); setPlatformFilter(""); setRecommendation(""); setStartDate(""); setEndDate("");
    setHistoryKey(key);
    requestAnimationFrame(() => results.current?.scrollIntoView({ block: "start" }));
  }
  function confirmRequery(names: string[]) {
    if (!request || !props.canWrite) return;
    const { source, mode } = request;
    setRequest(null);
    if (props.save(() => props.workflow.requeryIndex(source, mode, names), `已添加 ${names.length} 条本机复测记录。`)) {
      showRecords(indexHistoryKey(source));
    } else editor.current?.scrollIntoView({ block: "center" });
  }
  function switchTab(next: typeof tab) {
    setTab(next);
    props.setError("");
  }
  return <>
    <WorkspaceHeader title="收录记录" description="创建多平台核验任务，记录回答和证据，按题目或平台复测。" onBack={props.onBack} />
    <WorkflowNotice>仅在本机整理证据，不自动访问平台。回答包含任一目标词即算命中，忽略大小写、空白、标点和符号。命中不代表被引用或被推荐。</WorkflowNotice>
    <Feedback {...props} error={tab === "single" ? props.error : ""} />
    <div ref={editor} className={styles.switcher}>
      <button type="button" aria-pressed={tab === "single"} onClick={() => switchTab("single")}>单条核验</button>
      <button type="button" aria-pressed={tab === "manual"} onClick={() => switchTab("manual")}>手动创建</button>
      <button type="button" aria-pressed={tab === "batch"} onClick={() => switchTab("batch")}>批量添加与导入</button>
    </div>
    <div hidden={tab !== "batch"}><BatchIndexForm {...props} onAdded={showRecords} /></div>
    <div hidden={tab !== "manual"}><BatchIndexForm {...props} manual onAdded={showRecords} /></div>
    {tab === "single" && <form className="geo-builder geo-builder-wide" onSubmit={submit}>
      <h2>{draft.id ? "编辑人工核验记录" : "新建人工核验记录"}</h2>
      {draft.id && props.data.indexing.some(item => item.id === draft.id && item.checkingAt) &&
        <p className="geo-form-hint">核验中 · 请填写实际回答或失败原因。取消编辑会保留“核验中”状态，也可以在记录上退回待查。</p>}
      <div className="geo-form-row">
        <label><span>文章（可选）</span><select aria-label="收录文章" value={draft.articleId} onChange={event => setDraft({ ...draft, articleId: event.target.value })}><option value="">未关联文章</option>{props.data.articles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <label><span>AI 平台</span><select aria-label="收录平台" value={draft.platform} onChange={event => setDraft({ ...draft, platform: event.target.value })}>{allPlatforms.map(name => <option key={name}>{name}</option>)}</select></label>
        <label><span>状态</span><select aria-label="收录状态" disabled={!!words.length || !!draft.failureReason.trim()} value={assessed} onChange={event => setDraft({ ...draft, status: event.target.value as IndexRecord["status"] })}>
          {Object.entries(indexLabels).map(([value, label]) => <option key={value} value={value}>{draft.failureReason.trim() && value === "pending" ? "查询失败" : words.length && value !== "pending" ? value === "included" ? "命中目标词" : "未命中目标词" : label}</option>)}
        </select></label>
      </div>
      <label><span>查询问题或关键词</span><input aria-label="收录查询词" value={draft.query} maxLength={300} onChange={event => setDraft({ ...draft, query: event.target.value })} /></label>
      <label>目标词（选填，用 | 或顿号分隔）<input aria-label="核验目标词" value={draft.targets} onChange={event => setDraft({ ...draft, targets: event.target.value })} placeholder="填写后按回答自动判定，留空可手动选择状态" /></label>
      <label><span>回答原文 / 核验说明</span><textarea aria-label="收录证据原文" rows={5} value={draft.evidenceText} maxLength={10000} onChange={event => setDraft({ ...draft, evidenceText: event.target.value })} placeholder="粘贴查询回答。启用目标词匹配时只填写回答正文，避免把备注计入命中。" /></label>
      {wordsError ? <p role="alert" className="workspace-form-error">{wordsError}</p> : words.length > 0 && <p className="geo-form-hint" role="status">{draft.failureReason.trim() ? "查询失败，未匹配目标词" : matchedWords.length ? `命中词 ${matchedWords.join("、")}` : assessed === "not-found" ? "未命中目标词" : "待核验"}</p>}
      <div className="geo-form-row">
        <label><span>引用或证据链接</span><input aria-label="收录证据链接" value={draft.url} maxLength={2000} onChange={event => setDraft({ ...draft, url: event.target.value })} placeholder="https://" /></label>
        <label>人工推荐判定<select aria-label="人工推荐判定" value={draft.recommendation} onChange={event => setDraft({ ...draft, recommendation: event.target.value as typeof draft.recommendation })}>{Object.entries(recommendationLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>失败原因（选填）<input aria-label="核验失败原因" maxLength={1000} value={draft.failureReason} onChange={event => setDraft({ ...draft, failureReason: event.target.value })} placeholder="例如查询超时" /></label>
      </div>
      <IndexScreenshotField key={draft.id || "new"} value={draft.screenshot} onChange={screenshot => setDraft(current => ({ ...current, screenshot }))} onBusy={setScreenshotBusy} />
      <div className="geo-actions">{draft.id && <button type="button" onClick={() => setDraft({ ...emptyEvidence })}>取消编辑</button>}<button className="workspace-primary" disabled={!props.canWrite || screenshotBusy} type="submit">保存核验记录</button></div>
    </form>}
    {request && <RequeryDialog request={request} rows={props.data.indexing} onClose={() => setRequest(null)} onConfirm={confirmRequery} />}
    <section ref={results} className={`geo-record-panel geo-record-panel-wide ${styles.panel}`}>
      <header><h2>{history ? "核验历史" : "本机核验记录"}</h2><span>{filtered.length} 条</span></header>
      {history && <div className={styles.historyBar}>
        <span>{history[0].query} · 新记录在前</span>
        <button className="geo-small-button" type="button" onClick={() => showRecords()}>查看全部记录</button>
      </div>}
      <div className="geo-filter">
        <input aria-label="搜索收录记录" value={search} placeholder="搜索问题、目标词、批次或证据" onChange={event => setSearch(event.target.value)} />
        <select aria-label="筛选收录状态" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option><option value="included">已收录或命中</option><option value="not-found">未发现或未命中</option><option value="pending">待核验</option><option value="checking">核验中</option><option value="failed">查询失败</option></select>
        <select aria-label="筛选收录平台" value={platformFilter} onChange={event => setPlatformFilter(event.target.value)}><option value="">全部平台</option>{allPlatforms.map(name => <option key={name}>{name}</option>)}</select>
        <select aria-label="筛选推荐判定" value={recommendation} onChange={event => setRecommendation(event.target.value)}><option value="">全部推荐判定</option>{Object.entries(recommendationLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <input type="date" aria-label="收录起始日期" value={startDate} onChange={event => setStartDate(event.target.value)} />
        <input type="date" aria-label="收录结束日期" value={endDate} onChange={event => setEndDate(event.target.value)} />
        <button className="geo-small-button" onClick={() => { setSearch(""); setStatus(""); setPlatformFilter(""); setRecommendation(""); setStartDate(""); setEndDate(""); }}>重置筛选</button>
        <button className="geo-small-button" disabled={!filtered.length} onClick={() => downloadText("人工核验证据.json", JSON.stringify(filtered, null, 2), "application/json")}>导出证据</button>
      </div>
      {!validPeriod && <p role="alert" className="workspace-form-error">开始日期不能晚于结束日期。</p>}
      <IndexTotals rows={filtered} />
      {filtered.length ? <div className={`geo-record-list ${styles.records}`}>{filtered.map(item => {
        const key = indexHistoryKey(item);
        const group = histories.get(key)!;
        const multiple = questionPlatforms(item, group).length > 1;
        return <article key={item.id} aria-label={`${item.platform} · ${item.query}`}>
        <div className={styles.recordHeading}>
          <span className={styles.tag}>{item.requeryRoot ? "复测" : "初查"} · {resultLabel(item)}</span>
          {!history && group.length > 1 && <button type="button" onClick={() => showRecords(key)}>核验历史 ({group.length})</button>}
        </div>
        <div><strong>{item.query}</strong><small>{item.platform} · {formatDate(item.createdAt)}{item.batchId && ` · 批次 ${item.batchId.slice(0, 8)}`}</small></div>
        <p>{describeEvidence(item)}</p>
        {item.url && (httpUrl(item.url) ? <a className="geo-evidence" href={httpUrl(item.url)!} target="_blank" rel="noopener noreferrer">打开证据链接 ↗</a> : <p>原证据地址无效，请编辑修正。</p>)}
        {item.evidenceText && <details><summary>查看证据原文</summary><pre className="geo-long-text">{item.evidenceText}</pre></details>}
        {item.screenshot && <IndexScreenshotPreview value={item.screenshot} />}
        <small>证据 ID {item.id}</small>
        {props.canWrite && <RecordActions label={item.query} onRemove={() => {
          if (props.save(() => props.workflow.remove("indexing", item.id), "核验记录已删除。") && draft.id === item.id) setDraft({ ...emptyEvidence });
        }}>
          {isIndexPending(item) ? <>
            <button className={styles.primaryAction} onClick={() => {
              if (item.checkingAt || props.save(() => props.workflow.update("indexing", item.id, { checkingAt: new Date().toISOString() }))) edit(item);
            }}>{item.checkingAt ? "继续核验" : "开始核验"}</button>
            {item.checkingAt && <button onClick={() => props.save(() => props.workflow.update("indexing", item.id, { checkingAt: undefined }), "已退回待核验。")}>退回待查</button>}
          </> : <>
            <button className={styles.primaryAction} onClick={() => setRequest({ source: item, mode: "platform" })}>{multiple ? "单平台复测" : "重新查询"}</button>
            {multiple && <button onClick={() => setRequest({ source: item, mode: "question" })}>整题复测</button>}
          </>}
          <button onClick={() => edit(item)}>编辑</button>
        </RecordActions>}
      </article>;
      })}</div> : <EmptyState title="暂无匹配核验记录" description="选择项目后记录人工查询结果，不要求先有文章。" />}
    </section>
  </>;
}

const metricNames: Record<string, string> = {
  knowledge: "知识资料", questions: "搜索问题", articles: "文章", approvedArticles: "审核通过文章",
  publicationDrafts: "本机发布草稿", publicationQueued: "本机计划队列", publicationPaused: "已暂停",
  publicationCanceled: "已取消", publicationReviewing: "登记审核中", publicationFailed: "登记发布失败",
  publicationPublished: "人工登记已发布", keywordHits: "目标词命中", keywordMisses: "目标词未命中",
  citationLinks: "附引用或证据链接", recommended: "人工推荐", notRecommended: "人工未推荐",
  failedChecks: "查询失败", manualEvidence: "核验记录合计", manualIncluded: "人工标记已收录",
  manualNotFound: "人工标记未发现", manualPending: "待核验记录", externallyVerified: "系统联网验证次数",
};

export function ReportView(props: WorkflowViewProps & { type: "diagnosis" | "monitor" }) {
  const now = useAnalyticsClock();
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<GeoReport | null>(null);
  const label = props.type === "diagnosis" ? "诊断报告" : "监测报告";
  const inPeriod = (item: { createdAt: string }) => {
    const time = new Date(item.createdAt).getTime();
    return Number.isFinite(time) && time <= (now?.getTime() || 0) && (!periodStart || time >= new Date(`${periodStart}T00:00:00`).getTime()) && (!periodEnd || time <= new Date(`${periodEnd}T23:59:59.999`).getTime());
  };
  const knowledge = props.data.knowledge.filter(inPeriod);
  const questions = props.data.questions.filter(inPeriod);
  const articles = props.data.articles.filter(inPeriod);
  const publications = props.data.publications.filter(inPeriod);
  const evidence = props.data.indexing.filter(inPeriod);
  const contentStats = {
    knowledge: knowledge.length, questions: questions.length, articles: articles.length,
    approvedArticles: articles.filter((item) => item.status === "approved").length,
    publicationDrafts: publications.filter((item) => item.status === "draft").length,
    publicationQueued: publications.filter((item) => item.status === "queued").length,
    publicationPaused: publications.filter(item => item.status === "paused").length,
    publicationCanceled: publications.filter(item => item.status === "canceled").length,
    publicationReviewing: publications.filter(item => item.status === "reviewing").length,
    publicationFailed: publications.filter(item => item.status === "failed").length,
    publicationPublished: publications.filter(item => item.status === "published").length,
  };
  const snapshot = { ...contentStats, ...summarizeIndexing(evidence), externallyVerified: 0 };
  const evidenceIds = evidence.map((item) => item.id);
  const reports = props.data.reports.filter((item) => item.type === props.type && `${item.title} ${item.content}`.includes(search));
  function createReport(useModel: boolean) {
    if (periodStart && periodEnd && periodStart > periodEnd) { props.setError("开始日期不能晚于结束日期。"); return; }
    const title = `${label} · ${new Date().toLocaleDateString("zh-CN")}`;
    const content = `# ${title}\n\n范围：公司 ${props.companyId} / 项目 ${props.projectId}\n统计区间（按记录创建时间，本地时区）：${periodStart || "最早记录"} 至 ${periodEnd || "当前"}\n\n## 数据快照\n${Object.entries(snapshot).map(([key, value]) => `- ${metricNames[key]}：${value}`).join("\n")}\n\n## 证据\n${evidence.map((item) => `- ${item.id}｜${item.platform}｜${item.query}｜${describeEvidence(item)}｜${item.url || "无链接"}\n  ${item.evidenceText || "未填写证据原文"}`).join("\n") || "无人工核验记录。"}\n\n## 事实边界\n以上为当前浏览器所选项目的本机记录。仅对填有目标词和回答的记录匹配关键词，忽略大小写、空白、标点与符号。命中不代表引用或推荐。链接和推荐结论均由人工提供，未联网复核。发布结果仅为人工登记，不能据此推断平台排名、真实曝光、市场份额或业务增长。`;
    const input = { title, type: props.type, companyId: props.companyId, projectId: props.projectId, content, periodStart: periodStart || undefined, periodEnd: periodEnd || undefined, snapshot, evidenceIds, evidenceSnapshot: structuredClone(evidence) };
    if (!useModel) { props.save(() => props.workflow.addReport(input), "统计报告与快照已保存，未调用模型。"); return; }
    const compactEvidence = evidence.slice(0, 8).map((item) => `${item.id.slice(0, 50)}|${item.platform.slice(0, 30)}|${item.query.slice(0, 45)}|${describeEvidence(item).slice(0, 75)}|${(item.evidenceText || "无原文").slice(0, 65)}`).join("\n");
    void props.runTask({ kind: "report", label, title, reportType: props.type, periodStart, periodEnd, snapshot, evidenceIds, evidenceSnapshot: structuredClone(evidence), prompt: `请生成中文${label}，区分事实、限制、建议。仅依据以下准确快照；不要推断排名、曝光、市场份额或增长。数据来自用户记录，未联网验证。目标词命中、附链接、人工推荐分别计数，不可相互推断。发布结果仅为人工登记，应用未对外发布。不要声称报告覆盖所有证据正文。\n公司 ${props.companyId} 项目 ${props.projectId}\n按记录创建日期筛选：${periodStart || "最早"}至${periodEnd || "当前"}\n${JSON.stringify(snapshot)}\n指标说明：${JSON.stringify(metricNames)}\n部分人工证据（最多8条）：\n${compactEvidence}` });
  }
  function saveReport(event: FormEvent) {
    event.preventDefault();
    if (!editing || editing.title.trim().length < 2 || editing.content.trim().length < 10) { props.setError("报告标题至少 2 字，正文至少 10 字。"); return; }
    if (props.save(() => props.workflow.update("reports", editing.id, { title: editing.title.trim(), content: editing.content }), "报告正文已保存，原数据快照与证据 ID 保持不变。")) setEditing(null);
  }
  function exportReport(item: GeoReport) {
    downloadText(`${item.title}.md`, `${item.content}\n\n---\n生成时数据快照（正文编辑不会修改此快照）：\n\n\`\`\`json\n${JSON.stringify({ companyId: item.companyId, projectId: item.projectId, periodStart: item.periodStart, periodEnd: item.periodEnd, snapshot: item.snapshot, evidenceIds: item.evidenceIds, evidenceSnapshot: item.evidenceSnapshot }, null, 2)}\n\`\`\`\n\n附注：本机证据未联网验证。历史证据可能已被编辑或删除，请结合生成时快照核对。`);
  }
  return <>
    <WorkspaceHeader title={label} description="按项目和日期生成统计报告，也可使用 M3 解读；生成时快照保持不变。" onBack={props.onBack} />
    <WorkflowNotice>统计仅基于本机记录创建时间。命中表示回答包含目标词，附链接只统计有链接的记录，推荐结论由人工填写。所有结果均未联网验证。</WorkflowNotice><Feedback {...props} />
    <form className="geo-builder geo-builder-wide" onSubmit={(event) => { event.preventDefault(); createReport(true); }}>
      <div className="geo-form-row"><label><span>开始日期（可空）</span><input aria-label="报告开始日期" type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} /></label><label><span>结束日期（可空）</span><input aria-label="报告结束日期" type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} /></label></div>
      <p className="geo-form-hint">按记录创建日期筛选，包含开始日和结束日；编辑后的状态在生成时取快照。使用 M3 解读时会发送统计及最多 8 条证据摘要。</p>
      <div className="geo-actions"><button type="button" disabled={!props.canWrite || Boolean(props.busy)} onClick={() => createReport(false)}>生成统计报告（无需模型）</button></div>
      <GenerationButton {...props} disabled={!props.canWrite}>用 M3 解读生成报告</GenerationButton>
    </form>
    <section className="geo-summary-grid">
      {(["manualEvidence", "keywordHits", "citationLinks", "recommended", "failedChecks"] as const).map(key => <article key={key}><span>{metricNames[key]}</span><strong>{snapshot[key]}</strong></article>)}
    </section>
    <section className="geo-builder geo-builder-wide">
      <h2>项目数据与核验明细</h2>
      <div className={styles.options}>{Object.entries(contentStats).map(([key, value]) => <span key={key}>{metricNames[key]} {value}</span>)}</div>
      <IndexTotals rows={evidence} />
    </section>
    <TaskHistory tasks={props.data.tasks.filter((item) => item.kind === "report")} busy={props.busy} retry={props.retry} onRemove={(task) => props.save(() => props.workflow.remove("tasks", task.id), "任务记录已删除，已保存内容保留。")} />
    {editing && <form className="geo-builder geo-editor" onSubmit={saveReport}><h2>编辑报告正文</h2><label><span>标题</span><input aria-label="编辑报告标题" value={editing.title} maxLength={200} onChange={(event) => setEditing({ ...editing, title: event.target.value })} /></label><label><span>正文</span><textarea aria-label="编辑报告正文" rows={18} value={editing.content} maxLength={100000} onChange={(event) => setEditing({ ...editing, content: event.target.value })} /></label><p className="geo-form-hint">原始统计快照与证据 ID 不会随正文编辑变化。</p><div className="geo-actions"><button type="button" onClick={() => setEditing(null)}>取消编辑</button><button className="workspace-primary" type="submit">保存报告修改</button></div></form>}
    <section className="geo-record-panel geo-record-panel-wide"><header><h2>已保存报告</h2><span>{reports.length} 份</span></header><div className="geo-filter"><input aria-label="搜索报告" placeholder="搜索标题或正文" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      {reports.length ? <div className="geo-article-list">{reports.map((item) => <article key={item.id}><header><div><strong>{item.title}</strong><small>{formatDate(item.createdAt)} · {item.periodStart || "最早记录"} 至 {item.periodEnd || "生成时"}</small></div></header><details><summary>查看报告正文</summary><div className="geo-long-text">{item.content}</div></details><details><summary>生成时快照与证据（{item.evidenceIds?.length || 0} 条）</summary>{item.evidenceSnapshot && <IndexTotals rows={item.evidenceSnapshot} />}<pre className="geo-long-text">{JSON.stringify({ snapshot: item.snapshot || "旧报告未记录快照", evidenceIds: item.evidenceIds || [], evidenceSnapshot: item.evidenceSnapshot || "旧报告未保存证据原文" }, null, 2)}</pre><p>证据原文随报告冻结保存；历史报告可能只有 ID。正文和数字不构成外部验证。</p></details><RecordActions label={item.title} onRemove={() => props.save(() => props.workflow.remove("reports", item.id), "报告已删除。")}><button onClick={() => setEditing(item)}>编辑</button><button onClick={() => exportReport(item)}>导出报告</button></RecordActions></article>)}</div> : <EmptyState title={`暂无匹配${label}`} description="选择项目和日期后生成，可先使用无需模型的统计报告。" />}
    </section>
  </>;
}
