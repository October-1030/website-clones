"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { isKnowledgeReady, type GeneratedArticle } from "@/lib/geo-workflow";
import { articleImportAccept, filterArticles, prepareArticleCopy, prepareArticleImport, selectedKnowledgeContext } from "@/lib/content-management";
import { buildArticleBatchPlan, groupArticleBatches, type ArticleBatchGroup } from "@/lib/article-batch";
import { readLocalDocument } from "@/lib/document-import";
import { confirmRemove, downloadText, EmptyState, Feedback, formatDate, GenerationButton, RecordActions, TaskHistory, WorkflowNotice, WorkspaceHeader, type WorkflowViewProps } from "./shared";

const reviewLabels = { pending: "待审核", approved: "审核通过", rejected: "需修改" };
type ArticleDraft = { id: string; title: string; content: string; folder: string; tags: string; status: "pending" | "approved" | "rejected"; questionId: string; promptId: string };
const emptyDraft: ArticleDraft = { id: "", title: "", content: "", folder: "未分组", tags: "", status: "pending", questionId: "", promptId: "" };

export function ArticleView(props: WorkflowViewProps) {
  const [questionId, setQuestionId] = useState("");
  const [promptId, setPromptId] = useState("");
  const [title, setTitle] = useState("");
  const [search, setSearch] = useState("");
  const [folderFilter, setFolderFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [queueFilter, setQueueFilter] = useState("");
  const [knowledgeSelection, setKnowledgeSelection] = useState<string[] | null>(null);
  const [generationMode, setGenerationMode] = useState<"single" | "batch">("single");
  const [batchQuestionIds, setBatchQuestionIds] = useState<string[]>([]);
  const [batchName, setBatchName] = useState("文章批量计划");
  const [perQuestion, setPerQuestion] = useState(1);
  const [bulkFolder, setBulkFolder] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState<ArticleDraft | null>(null);
  const question = props.data.questions.find((item) => item.id === questionId);
  const writingPrompt = props.data.prompts.find((item) => item.id === promptId);
  const filtered = filterArticles(props.data.articles, props.data.publications, { query: search, folder: folderFilter, status: statusFilter, tag: tagFilter, startDate, endDate, queue: queueFilter });
  const selectedIds = selected.filter((id) => filtered.some((item) => item.id === id));
  const folders = [...new Set(props.data.articles.map((item) => item.folder || "未分组"))];
  const tags = [...new Set(props.data.articles.flatMap((item) => item.tags || []))];
  const readyKnowledge = props.data.knowledge.filter(isKnowledgeReady);
  const batchQuestions = props.data.questions.filter((item) => batchQuestionIds.includes(item.id));
  const defaultKnowledgeIds = generationMode === "batch" ? [...new Set(batchQuestions.flatMap((item) => item.knowledgeIds || []))] : question?.knowledgeIds || [];
  const selectedKnowledgeIds = (knowledgeSelection ?? defaultKnowledgeIds).filter((id) => readyKnowledge.some((item) => item.id === id)).slice(0, 10);
  const articleTasks = props.data.tasks.filter((item) => item.kind === "article");
  const batches = groupArticleBatches(articleTasks);
  const totalPlannedArticles = batchQuestions.length * perQuestion;
  const selectedArticles = filtered.filter((item) => selectedIds.includes(item.id));

  function generate(event: FormEvent) {
    event.preventDefault();
    if (generationMode === "batch") {
      props.save(() => {
        const entries = buildArticleBatchPlan({ id: `article-batch-${crypto.randomUUID()}`, label: batchName, questionIds: batchQuestionIds, questions: props.data.questions, perQuestion, promptId: writingPrompt?.id || "", writingPrompt: writingPrompt?.content || "专业、清晰、可核验，约 1000 字", scopeContext: props.scopeContext, knowledgeContext: selectedKnowledgeContext(readyKnowledge, selectedKnowledgeIds) });
        return props.workflow.addPlannedArticleTasks(entries.map((entry) => ({ kind: "article", label: entry.label, companyId: props.companyId, projectId: props.projectId, input: JSON.stringify(entry), batchPlanId: entry.batchPlanId, batchItemIndex: entry.batchItemIndex, batchTotal: entry.batchTotal })));
      }, `已保存 ${totalPlannedArticles} 篇待执行计划，尚未调用模型。请在计划卡片中逐篇启动。`);
      return;
    }
    if (!question) return;
    const linked = readyKnowledge.filter((item) => selectedKnowledgeIds.includes(item.id));
    if (!linked.length) { props.setError("请至少选择一份可用于生成的知识资料。"); return; }
    const linkedContext = selectedKnowledgeContext(readyKnowledge, selectedKnowledgeIds);
    void props.runTask({ kind: "article", label: `文章：${title.trim() || question.text}`, title: title.trim() || question.text, questionId: question.id, promptId: writingPrompt?.id || "", prompt: `请根据真实资料写一篇中文 GEO 文章。直接输出完整文章及小标题，不输出内部思考，不编造事实；资料不足需说明。\n主题：${title.trim() || question.text}\n搜索问题：${question.text}\n要求：${(writingPrompt?.content || "专业、清晰、可核验，约 1000 字").slice(0, 700)}\n${props.scopeContext.slice(0, 500)}\n${linkedContext}` });
  }
  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (draft?.content && !window.confirm("导入文件会替换当前尚未保存的编辑草稿，是否继续？")) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("单文件最大 10 MiB。");
      const imported = prepareArticleImport(file.name, file.size, await readLocalDocument(file, 100000));
      setDraft({ ...emptyDraft, ...imported });
      props.save(() => {}, "已读入编辑草稿，请核对后点击保存文章；尚未写入文章库。");
    } catch (failure) { props.setError(failure instanceof Error ? failure.message : "读取文章失败，原草稿未改变。"); }
    finally { event.target.value = ""; }
  }
  function duplicate(item: GeneratedArticle) {
    props.save(() => props.workflow.addArticle(prepareArticleCopy(item)), "已创建文章副本，副本待审核；未复制发布任务。");
  }
  function edit(item: GeneratedArticle) { setDraft({ id: item.id, title: item.title, content: item.content, folder: item.folder || "未分组", tags: (item.tags || []).join("、"), status: item.status || "pending", questionId: item.questionId, promptId: item.promptId }); }
  function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (draft.title.trim().length < 2 || draft.content.trim().length < 10) { props.setError("文章标题至少 2 字，正文至少 10 字。"); return; }
    const input = { title: draft.title.trim(), content: draft.content, folder: draft.folder.trim() || "未分组", tags: [...new Set(draft.tags.split(/[、,，]/).map((tag) => tag.trim()).filter(Boolean))], status: draft.status, questionId: draft.questionId, promptId: draft.promptId };
    if (props.save(() => draft.id ? props.workflow.update("articles", draft.id, input) : props.workflow.addArticle({ ...input, companyId: props.companyId, projectId: props.projectId }))) setDraft(null);
  }
  async function copy(item: GeneratedArticle) {
    try { await navigator.clipboard.writeText(`${item.title}\n\n${item.content}`); props.save(() => {}, "文章已复制到剪贴板。"); }
    catch { props.setError("浏览器未允许复制，请展开正文手动复制，或使用导出。"); }
  }
  function batch(patch: { status?: ArticleDraft["status"]; folder?: string }) {
    if (!selectedIds.length) return;
    if (props.save(() => props.workflow.updateMany("articles", selectedIds, patch), `已更新 ${selectedIds.length} 篇文章。`)) setSelected([]);
  }
  return <>
    <WorkspaceHeader title="AI 文章创作" description="按项目生成和管理文章，支持编辑、审核、文件夹、批量操作及导出。" onBack={props.onBack} />
    <WorkflowNotice /><Feedback {...props} />
    <form className="geo-builder geo-builder-wide" onSubmit={generate}>
      <header><h2>MiniMax-M3 文章生成</h2><span>生成后进入待审核；不会自动发布</span></header>
      <div className="geo-actions"><button type="button" aria-pressed={generationMode === "single"} onClick={() => { setGenerationMode("single"); setKnowledgeSelection(null); }}>单篇生成</button><button type="button" aria-pressed={generationMode === "batch"} onClick={() => { setGenerationMode("batch"); setKnowledgeSelection(null); }}>多问题批量计划</button></div>
      <div className="geo-form-row">{generationMode === "single" && <label><span>搜索问题</span><select aria-label="文章搜索问题" value={questionId} onChange={(event) => { setQuestionId(event.target.value); setKnowledgeSelection(null); }}><option value="">请选择问题</option>{props.data.questions.map((item) => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>}<label><span>写作提示词</span><select aria-label="文章提示词" value={promptId} onChange={(event) => setPromptId(event.target.value)}><option value="">默认专业风格</option>{props.data.prompts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      {generationMode === "batch" && <><div className="geo-form-row"><label><span>计划名称</span><input aria-label="批量文章计划名称" maxLength={60} value={batchName} onChange={(event) => setBatchName(event.target.value)} /></label><label><span>每个问题生成篇数（1～20）</span><input aria-label="每题文章篇数" type="number" min={1} max={20} step={1} value={perQuestion} onChange={(event) => setPerQuestion(Number(event.target.value))} /></label></div><fieldset><legend>选择问题（已选 {batchQuestions.length} 个，共 {totalPlannedArticles} 篇，计划上限 20 篇）</legend><div className="geo-check-list">{props.data.questions.map((item) => <label key={item.id}><input type="checkbox" aria-label={`批量选题 ${item.text}`} checked={batchQuestionIds.includes(item.id)} onChange={(event) => { setBatchQuestionIds(event.target.checked ? [...batchQuestionIds, item.id] : batchQuestionIds.filter((id) => id !== item.id)); setKnowledgeSelection(null); }} />{item.text}</label>)}</div></fieldset><p className="geo-form-hint">创建计划只保存待执行记录。每次点击“启动下一篇”才调用一次 M3，不会后台连续生成；费用和速率限制仍按模型接口计算。计划保存创建时的资料摘要，后续编辑知识不会自动改写已有计划。</p></>}
      <fieldset><legend>本次知识资料（仅可用资料，至少选 1 份，最多 10 份）</legend><div className="geo-check-list">{readyKnowledge.map((item) => <label key={item.id}><input type="checkbox" checked={selectedKnowledgeIds.includes(item.id)} disabled={!selectedKnowledgeIds.includes(item.id) && selectedKnowledgeIds.length >= 10} onChange={(event) => setKnowledgeSelection(event.target.checked ? [...selectedKnowledgeIds, item.id] : selectedKnowledgeIds.filter((id) => id !== item.id))} />{item.title}</label>)}</div><p className="geo-form-hint">默认采用所选问题的知识关联；仅发送所勾选资料的摘要，不会自动加入未选资料。批量计划的每一篇复用当前所选资料及写作提示词。</p></fieldset>
      {generationMode === "single" && <label><span>文章标题（可选）</span><input aria-label="文章标题" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder={question?.text || "选择问题后可沿用问题作标题"} /></label>}
      {generationMode === "single" ? <GenerationButton {...props} disabled={!props.canWrite || !question || !selectedKnowledgeIds.length}>用 M3 生成文章</GenerationButton> : <div className="geo-actions"><button type="submit" className="workspace-primary" disabled={!props.canWrite || !selectedKnowledgeIds.length || totalPlannedArticles < 1 || totalPlannedArticles > 20 || !Number.isInteger(perQuestion) || Boolean(props.busy)}>创建批量计划（{totalPlannedArticles} 篇，不调用模型）</button></div>}
    </form>
    <ArticleBatchPlans {...props} batches={batches} />
    <TaskHistory tasks={articleTasks.filter((task) => task.status !== "planned")} busy={props.busy} retry={props.retry} onRemove={(task) => props.save(() => props.workflow.remove("tasks", task.id), "任务记录已删除，已保存内容保留。")} />
    {draft && <form className="geo-builder geo-editor" onSubmit={saveDraft}>
      <h2>{draft.id ? "编辑文章" : "手动新建文章"}</h2>
      <label><span>标题</span><input aria-label="编辑文章标题" maxLength={200} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label><span>正文</span><textarea aria-label="编辑文章正文" rows={18} maxLength={100000} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} /></label>
      <div className="geo-form-row"><label><span>关联问题</span><select aria-label="编辑文章关联问题" value={draft.questionId} onChange={(event) => setDraft({ ...draft, questionId: event.target.value })}><option value="">未关联问题</option>{props.data.questions.map((item) => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label><label><span>关联提示词</span><select aria-label="编辑文章关联提示词" value={draft.promptId} onChange={(event) => setDraft({ ...draft, promptId: event.target.value })}><option value="">未关联提示词</option>{props.data.prompts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      <div className="geo-form-row"><label><span>文件夹</span><input aria-label="文章文件夹" maxLength={80} list="article-folders" value={draft.folder} onChange={(event) => setDraft({ ...draft, folder: event.target.value })} /></label><label><span>标签（逗号或顿号分隔）</span><input aria-label="文章标签" maxLength={300} value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} /></label><label><span>审核状态</span><select aria-label="文章审核状态" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as ArticleDraft["status"] })}>{Object.entries(reviewLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label></div>
      <div className="geo-actions"><button type="button" onClick={() => setDraft(null)}>取消编辑</button><button className="workspace-primary" type="submit" disabled={!props.canWrite}>保存文章</button></div>
    </form>}
    <datalist id="article-folders">{folders.map((folder) => <option key={folder} value={folder} />)}</datalist>
    <section className="geo-record-panel geo-record-panel-wide">
      <header><h2>文章库</h2><span>{filtered.length} / {props.data.articles.length} 篇</span><button className="geo-small-button" disabled={!props.canWrite} onClick={() => { if (!draft?.content || window.confirm("放弃当前未保存的草稿并新建文章？")) setDraft({ ...emptyDraft }); }}>手动新建文章</button></header>
      <div className="geo-filter"><label>导入文章（TXT / Markdown / DOCX）<input aria-label="导入文章文件" type="file" disabled={!props.canWrite} accept={articleImportAccept} onChange={(event) => void importFile(event)} /></label><span className="geo-form-hint">最大 10 MiB、正文 100000 字符；先进入编辑草稿再保存。DOCX 本机提取文字，不保留图片与复杂排版；飞书导入暂未接入。</span></div>
      <div className="geo-filter"><input aria-label="搜索文章" placeholder="搜索标题、正文或标签" value={search} onChange={(event) => setSearch(event.target.value)} /><select aria-label="筛选文章文件夹" value={folderFilter} onChange={(event) => setFolderFilter(event.target.value)}><option value="">全部文件夹</option>{folders.map((folder) => <option key={folder}>{folder}</option>)}</select><select aria-label="筛选审核状态" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">全部审核状态</option>{Object.entries(reviewLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></div>
      <div className="geo-filter"><select aria-label="筛选文章标签" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}><option value="">全部标签</option>{tags.map((tag) => <option key={tag}>{tag}</option>)}</select><label>创建日期从 <input aria-label="文章开始日期" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label>至 <input aria-label="文章结束日期" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><select aria-label="筛选文章本机发布状态" value={queueFilter} onChange={(event) => setQueueFilter(event.target.value)}><option value="">全部本机队列状态</option><option value="none">未加入队列</option><option value="draft">有本机发布草稿</option><option value="queued">有本机计划任务</option><option value="paused">已暂停</option><option value="failed">失败</option><option value="reviewing">审核中</option><option value="published">已登记发布</option><option value="canceled">已取消</option></select><button className="geo-small-button" onClick={() => { setSearch(""); setFolderFilter(""); setStatusFilter(""); setTagFilter(""); setStartDate(""); setEndDate(""); setQueueFilter(""); }}>重置筛选</button>{startDate && endDate && startDate > endDate && <span role="alert" className="workspace-form-error">开始日期不能晚于结束日期。</span>}</div>
      <div className="geo-filter">
        <label className="geo-check-label"><input aria-label="选择全部当前文章" type="checkbox" checked={filtered.length > 0 && selectedIds.length === filtered.length} onChange={(event) => setSelected(event.target.checked ? filtered.map((item) => item.id) : [])} />已选 {selectedIds.length} 篇</label>
        <button className="geo-small-button" disabled={!selectedIds.length} onClick={() => batch({ status: "approved" })}>批量通过</button><button className="geo-small-button" disabled={!selectedIds.length} onClick={() => batch({ status: "rejected" })}>批量标记需修改</button>
        <input aria-label="批量文章文件夹" maxLength={80} list="article-folders" placeholder="目标文件夹" value={bulkFolder} onChange={(event) => setBulkFolder(event.target.value)} /><button className="geo-small-button" disabled={!selectedIds.length || !bulkFolder.trim()} onClick={() => batch({ folder: bulkFolder.trim() })}>移动到文件夹</button>
        <button className="geo-small-button" disabled={!selectedIds.length} onClick={() => downloadText("所选文章.md", selectedArticles.map((item) => `# ${item.title}\n\n${item.content}`).join("\n\n---\n\n"))}>导出所选</button>
        <button className="geo-small-button" disabled={!selectedIds.length} onClick={() => { if (confirmRemove(`所选 ${selectedIds.length} 篇文章`)) { if (props.save(() => props.workflow.removeMany("articles", selectedIds), "所选文章已删除。")) setSelected([]); } }}>批量删除</button>
      </div>
      {filtered.length ? <div className="geo-article-list">{filtered.map((item) => <article key={item.id}>
        <header><div><label className="geo-check-label"><input type="checkbox" aria-label={`选择文章 ${item.title}`} checked={selectedIds.includes(item.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} /><strong>{item.title}</strong></label><small>{formatDate(item.updatedAt || item.createdAt)} · {item.folder || "未分组"} · {reviewLabels[item.status || "pending"]}</small></div></header>
        <p>{(item.tags || []).map((tag) => <span className="geo-tag" key={tag}>{tag}</span>)}</p>
        <details><summary>查看完整文章</summary><div className="geo-long-text">{item.content}</div></details>
        <RecordActions label={`${item.title}`} onRemove={() => props.save(() => props.workflow.remove("articles", item.id), "文章已删除。")}><button onClick={() => edit(item)}>编辑 / 审核</button><button disabled={!props.canWrite} onClick={() => duplicate(item)}>创建副本</button><button onClick={() => void copy(item)}>复制全文</button><button onClick={() => downloadText(`${item.title}.md`, `# ${item.title}\n\n${item.content}`)}>导出 Markdown</button></RecordActions>
      </article>)}</div> : <EmptyState title="暂无匹配文章" description="选择项目生成文章，也可手动新建。" />}
    </section>
  </>;
}

function ArticleBatchPlans(props: WorkflowViewProps & { batches: ArticleBatchGroup[] }) {
  if (!props.batches.length) return null;
  const labels = { planned: "待手动启动", running: "生成中", completed: "已完成", failed: "失败", canceled: "已取消", interrupted: "已中断" };
  function cancel(group: ArticleBatchGroup) {
    for (const task of group.tasks.filter((item) => item.status === "running")) props.stopTask(task.id);
    const pendingIds = group.tasks.filter((item) => item.status === "planned").map((item) => item.id);
    if (pendingIds.length) props.save(() => props.workflow.cancelPlannedTasks(pendingIds), "本批未执行篇目已取消，已完成文章保留；其他页面的运行任务不受影响。");
  }
  return <section className="geo-record-panel geo-record-panel-wide geo-task-panel">
    <header><h2>文章批量计划</h2><span>持久保存 · 每次手动启动一篇 · 不后台执行</span></header>
    <div className="geo-article-list">{props.batches.map((group) => <article key={group.id}>
      <header><div><strong>{group.label}</strong><small role="status">共 {group.total} 篇 · 完成 {group.completed} · 待执行 {group.planned} · 运行 {group.running} · 失败/中断 {group.failed} · 已取消 {group.canceled}</small></div></header>
      {group.failed > 0 && <p role="alert" className="workspace-form-error">计划已停在失败篇目。请重试该篇；成功后才能启动下一篇。不会自动重试或消耗更多调用。</p>}
      {group.canceled > 0 && <p className="geo-form-hint">本批包含已取消篇目，不会自动继续。需要时可逐篇重新执行。</p>}
      {group.missing > 0 && <p role="alert" className="workspace-form-error">计划缺少 {group.missing} 条任务记录，不能继续。请新建计划，已完成文章仍保留。</p>}
      <div className="geo-record-actions"><button disabled={!group.next || !props.canWrite || Boolean(props.busy)} onClick={() => { if (group.next) void props.startPlannedTask(group.next); }}>{group.next ? `启动下一篇（第 ${(group.items.find((item) => item.task.id === group.next?.id)?.index || 0) + 1}/${group.total} 篇）` : group.completed === group.total ? "全部完成" : "等待处理当前篇"}</button><button disabled={!props.canWrite || (!group.planned && !group.running)} onClick={() => cancel(group)}>停止本批计划</button></div>
      <p className="geo-form-hint">启动一次只请求一篇 M3。停止按钮仅取消本计划未执行篇目和本页面当前请求；切换页面/项目会取消当前请求，未执行篇目保留但不会自动开始。</p>
      <div className="geo-question-list">{group.items.map(({ index, task }) => <article key={index}>
        <span>{index + 1}</span><div><strong>{task.label}</strong><small>{labels[task.status]}{task.resultIds.length ? ` · 结果 ${task.resultIds.length} 篇` : ""}</small>{task.error && <p className="workspace-form-error">{task.error}</p>}{task.result && <details><summary>查看本篇生成结果</summary><div className="geo-long-text">{task.result}</div></details>}</div>
        {["failed", "canceled", "interrupted"].includes(task.status) && <button className="geo-small-button" disabled={Boolean(props.busy) || !props.canWrite} onClick={() => props.retry(task)}>{task.result ? "重试保存本篇" : "重新执行本篇"}</button>}
      </article>)}</div>
    </article>)}</div>
  </section>;
}
