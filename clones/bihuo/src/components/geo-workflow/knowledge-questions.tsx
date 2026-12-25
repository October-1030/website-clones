"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { isKnowledgeReady, parseGeneratedQuestions, type GenerationTask, type KnowledgeDocument, type SearchQuestion, type WritingPrompt } from "@/lib/geo-workflow";
import { filterQuestions, normalizeQuestionStage, parseContentTags, questionStageLabel, questionStages } from "@/lib/content-management";
import { readLocalDocument, localDocumentAccept } from "@/lib/document-import";
import { confirmRemove, downloadText, EmptyState, Feedback, formatDate, GenerationButton, RecordActions, TaskHistory, WorkflowNotice, WorkspaceHeader, type WorkflowViewProps } from "./shared";

const knowledgeStatusLabels = { ready: "可用", pending: "待处理", processing: "处理中", failed: "失败" };
const emptyKnowledgeDraft = { id: "", title: "", content: "", sourceName: "手动录入", collection: "未分组", tags: "" };

export function KnowledgeView(props: WorkflowViewProps) {
  const { workflow, data, save, setError, canWrite } = props;
  const [draft, setDraft] = useState({ ...emptyKnowledgeDraft });
  const [search, setSearch] = useState("");
  const [collectionFilter, setCollectionFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const collections = [...new Set(data.knowledge.map((item) => item.collection || "未分组"))];
  const tags = [...new Set(data.knowledge.flatMap((item) => item.tags || []))];
  const filtered = data.knowledge.filter((item) => `${item.title}\n${item.content}\n${(item.tags || []).join(" ")}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) && (!collectionFilter || (item.collection || "未分组") === collectionFilter) && (!tagFilter || (item.tags || []).includes(tagFilter)) && (!statusFilter || (item.status || "ready") === statusFilter));

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const content = await readLocalDocument(file, 60000);
      setDraft((current) => ({ ...current, content, title: current.title || file.name.replace(/\.[^.]+$/, ""), sourceName: file.name }));
      setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "无法读取文件。"); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.title.trim().length < 2 || draft.content.trim().length < 10) { setError("标题至少 2 字，正文至少 10 字。"); return; }
    if (draft.content.length > 60000) { setError("正文最多 60000 字符。"); return; }
    if (save(() => {
      const input = { title: draft.title.trim(), content: draft.content, sourceName: draft.sourceName, status: "ready" as const, error: "", collection: draft.collection.trim() || "未分组", tags: parseContentTags(draft.tags) };
      return draft.id ? workflow.update("knowledge", draft.id, input) : workflow.addKnowledge({ ...input, companyId: props.companyId, projectId: props.projectId });
    }, "知识资料已保存为可用文本；没有调用远程解析服务。")) setDraft({ ...emptyKnowledgeDraft });
  }
  function edit(item: KnowledgeDocument) { setDraft({ id: item.id, title: item.title, content: item.content, sourceName: item.sourceName, collection: item.collection || "未分组", tags: (item.tags || []).join("、") }); }

  return <>
    <WorkspaceHeader title="知识库" description="管理项目知识资料，全文查看、编辑、搜索与导出。" onBack={props.onBack} />
    <WorkflowNotice>支持 TXT / Markdown / CSV / JSON / DOCX，文件最大 10MB、正文最多 60000 字符。DOCX 在本机提取纯文本；PDF、旧版 DOC 和扫描件暂不解析。生成使用所选资料的有限摘要。</WorkflowNotice>
    <Feedback {...props} />
    <section className="geo-workflow-grid">
      <form className="geo-builder" onSubmit={submit}>
        <header><h2>{draft.id ? "编辑知识资料" : "添加知识资料"}</h2></header>
        <label><span>资料文件</span><input aria-label="知识文件" type="file" accept={localDocumentAccept} onChange={(event) => void readFile(event)} /></label>
        <label><span>标题</span><input aria-label="知识标题" maxLength={200} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
        <label><span>正文</span><textarea aria-label="知识正文" rows={14} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} /></label>
        <div className="geo-form-row"><label><span>资料合集</span><input aria-label="知识资料合集" list="knowledge-collections" maxLength={80} value={draft.collection} onChange={(event) => setDraft({ ...draft, collection: event.target.value })} /></label><label><span>标签（逗号或顿号分隔）</span><input aria-label="知识资料标签" maxLength={500} value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} /></label></div>
        <span className="geo-form-hint">{draft.content.length} / 60000 字符 · {draft.sourceName}</span>
        <div className="geo-actions">{draft.id && <button type="button" onClick={() => setDraft({ ...emptyKnowledgeDraft })}>取消编辑</button>}<button className="workspace-primary" type="submit" disabled={!canWrite}>保存知识资料</button></div><datalist id="knowledge-collections">{collections.map((value) => <option key={value} value={value} />)}</datalist>
      </form>
      <section className="geo-record-panel">
        <header><h2>已保存资料</h2><span>{filtered.length} / {data.knowledge.length} 份</span></header>
        <div className="geo-filter"><input aria-label="搜索知识资料" placeholder="搜索标题、全文或标签" value={search} onChange={(event) => setSearch(event.target.value)} /><select aria-label="筛选知识合集" value={collectionFilter} onChange={(event) => setCollectionFilter(event.target.value)}><option value="">全部合集</option>{collections.map((value) => <option key={value}>{value}</option>)}</select><select aria-label="筛选知识标签" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}><option value="">全部标签</option>{tags.map((value) => <option key={value}>{value}</option>)}</select><select aria-label="筛选知识状态" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">全部状态</option>{Object.entries(knowledgeStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="geo-small-button" onClick={() => { setSearch(""); setCollectionFilter(""); setTagFilter(""); setStatusFilter(""); }}>重置筛选</button></div>
        {filtered.length ? <div className="geo-record-list">{filtered.map((item) => <article key={item.id}>
          <div><strong>{item.title}</strong><small>{item.collection || "未分组"} · {knowledgeStatusLabels[item.status || "ready"]} · {item.sourceName} · {formatDate(item.updatedAt || item.createdAt)}</small></div><p>{(item.tags || []).map((tag) => <span className="geo-tag" key={tag}>{tag}</span>)}</p>{item.error && <p className="workspace-form-error">{item.error}</p>}
          <p>{item.content.slice(0, 150)}{item.content.length > 150 ? "…" : ""}</p>
          <details><summary>查看完整正文（{item.content.length} 字符）</summary><pre className="geo-long-text">{item.content}</pre></details>
          <RecordActions label={item.title} onRemove={() => save(() => workflow.remove("knowledge", item.id), "资料已删除。") }><button type="button" onClick={() => edit(item)}>编辑</button><button type="button" onClick={() => downloadText(`${item.title}.txt`, item.content)}>导出</button></RecordActions>
        </article>)}</div> : <EmptyState title={search ? "没有匹配资料" : "暂无知识资料"} description="先选择公司和项目，然后添加真实文本资料。" />}
      </section>
    </section>
  </>;
}

export function PromptView(props: WorkflowViewProps) {
  const [draft, setDraft] = useState({ id: "", name: "", content: "" });
  const [search, setSearch] = useState("");
  const filtered = props.data.prompts.filter((item) => `${item.name} ${item.content}`.includes(search));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.name.trim().length < 2 || draft.content.trim().length < 10) { props.setError("名称至少 2 字，写作要求至少 10 字。"); return; }
    const input = { name: draft.name.trim(), content: draft.content.trim() };
    if (props.save(() => draft.id ? props.workflow.update("prompts", draft.id, input) : props.workflow.addPrompt(input))) setDraft({ id: "", name: "", content: "" });
  }
  function edit(item: WritingPrompt) { setDraft({ id: item.id, name: item.name, content: item.content }); }
  return <>
    <WorkspaceHeader title="提示词管理" description="提示词在当前浏览器的所有公司之间共用；不会包含其他公司的知识资料。" onBack={props.onBack} />
    <Feedback {...props} global />
    <section className="geo-workflow-grid">
      <form className="geo-builder" onSubmit={submit}><h2>{draft.id ? "编辑提示词" : "新建提示词"}</h2>
        <label><span>名称</span><input aria-label="提示词名称" value={draft.name} maxLength={100} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label><span>写作要求</span><textarea aria-label="提示词内容" rows={12} maxLength={1500} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} /></label>
        <div className="geo-actions">{draft.id && <button type="button" onClick={() => setDraft({ id: "", name: "", content: "" })}>取消编辑</button>}<button className="workspace-primary" type="submit">保存提示词</button></div>
      </form>
      <section className="geo-record-panel"><header><h2>提示词</h2><span>{filtered.length} 个</span></header><div className="geo-filter"><input aria-label="搜索提示词" placeholder="搜索提示词" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="geo-record-list">{filtered.map((item) => <article key={item.id}><strong>{item.name}</strong><p>{item.content}</p><RecordActions label={item.name} onRemove={() => props.save(() => props.workflow.remove("prompts", item.id), "提示词已删除。")}><button onClick={() => edit(item)}>编辑</button><button onClick={() => downloadText(`${item.name}.txt`, item.content)}>导出</button></RecordActions></article>)}</div>
        {!filtered.length && <EmptyState title="暂无匹配提示词" description="添加可重复使用的写作要求。" />}
      </section>
    </section>
  </>;
}

export function QuestionView(props: WorkflowViewProps & { libraryOnly: boolean }) {
  const [bulkConfirm, setBulkConfirm] = useState<{ ids: string[]; patch: Partial<SearchQuestion>; description: string } | null>(null);
  function confirmBulkTags(ids: string[], value: string) {
    try { setBulkConfirm({ ids: [...ids], patch: { tags: parseContentTags(value) }, description: `替换 ${ids.length} 条问题的全部标签` }); }
    catch (failure) { props.setError(failure instanceof Error ? failure.message : "标签格式无效。"); }
  }
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(10);
  const [manual, setManual] = useState("");
  const [candidateText, setCandidateText] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pageNumber, setPageNumber] = useState(1);
  const [bulkType, setBulkType] = useState<SearchQuestion["type"]>("acquisition");
  const [bulkStage, setBulkStage] = useState("awareness");
  const [bulkTags, setBulkTags] = useState("");
  const [bulkKnowledge, setBulkKnowledge] = useState<string[]>([]);
  const [editing, setEditing] = useState<SearchQuestion | null>(null);
  const [editingTags, setEditingTags] = useState("");
  const filtered = filterQuestions(props.data.questions, { query: search, type: typeFilter, stage: stageFilter, tag: tagFilter });
  const selectedIds = selected.filter((id) => filtered.some((item) => item.id === id));
  const totalPages = Math.max(1, Math.ceil(filtered.length / 20));
  const page = Math.min(pageNumber, totalPages);
  const pageItems = filtered.slice((page - 1) * 20, page * 20);
  const allPageSelected = pageItems.length > 0 && pageItems.every((item) => selectedIds.includes(item.id));
  const tags = [...new Set(props.data.questions.flatMap((item) => item.tags || []))];
  const readyKnowledge = props.data.knowledge.filter(isKnowledgeReady);
  const legacyStages = [...new Set(props.data.questions.map((item) => item.stage || "").filter((stage) => normalizeQuestionStage(stage) && !questionStages.some((item) => item.value === normalizeQuestionStage(stage))))];
  const tasks = props.data.tasks.filter((item) => item.kind === "questions");
  function addManual(event: FormEvent) {
    event.preventDefault();
    if (manual.trim().length < 4) { props.setError("问题至少 4 个字符。"); return; }
    if (props.data.questions.some((item) => item.text.trim().replace(/\s+/g, " ").toLocaleLowerCase() === manual.trim().replace(/\s+/g, " ").toLocaleLowerCase())) { props.setError("当前范围已存在相同问题，请编辑原问题。"); return; }
    if (props.save(() => props.workflow.addQuestions([{ text: manual.trim(), source: "manual", companyId: props.companyId, projectId: props.projectId, type: "acquisition", stage: "未分类", knowledgeIds: [] }]))) setManual("");
  }
  function addCandidates() {
    const candidates = parseGeneratedQuestions(candidateText, 100);
    if (!candidates.length) { props.setError("每行填写一个 4～180 字符的问题。"); return; }
    if (props.save(() => props.workflow.addTask({ kind: "questions", label: "手动候选问题", companyId: props.companyId, projectId: props.projectId, input: "", status: "completed", result: candidateText, candidates }), "候选已保存，请勾选后入库。")) setCandidateText("");
  }
  function updateQuestion(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    if (editing.text.trim().length < 4 || editing.text.trim().length > 180) { props.setError("问题长度应为 4～180 字符。"); return; }
    if (props.save(() => props.workflow.update("questions", editing.id, { text: editing.text.trim(), type: editing.type, stage: normalizeQuestionStage(editing.stage), knowledgeIds: editing.knowledgeIds, tags: parseContentTags(editingTags) }))) setEditing(null);
  }
  function batch(patch: Partial<SearchQuestion>, message: string) {
    if (!selectedIds.length) return;
    props.save(() => props.workflow.updateMany("questions", selectedIds, patch), message);
  }
  return <>
    <WorkspaceHeader title={props.libraryOnly ? "搜索问题库" : "AI 拓展问题"} description="生成候选 → 选择确认 → 去重入库；问题可编辑、分类、关联知识资料。" onBack={props.onBack} />
    <WorkflowNotice /><Feedback {...props} />
    {!props.libraryOnly && <form className="geo-builder geo-builder-wide" onSubmit={(event) => { event.preventDefault(); void props.runTask({ kind: "questions", label: `问题拓展：${topic}`, count, prompt: `根据以下真实资料生成 ${count} 个中文用户搜索问题。每行一个完整问题，不编号、不解释、不编造事实。\n主题：${topic}\n${props.context}` }); }}>
      <header><h2>MiniMax-M3 问题拓展</h2><span>仅使用当前公司、项目的知识资料</span></header>
      <div className="geo-form-row"><label><span>拓展主题</span><input aria-label="拓展主题" maxLength={200} value={topic} onChange={(event) => setTopic(event.target.value)} /></label><label><span>数量</span><select aria-label="问题数量" value={count} onChange={(event) => setCount(Number(event.target.value))}>{[5, 10, 15, 20].map((number) => <option key={number} value={number}>{number} 个</option>)}</select></label></div>
      <GenerationButton {...props} disabled={!props.canWrite || !topic.trim()}>用 M3 生成候选问题</GenerationButton>
      <details><summary>导入已有候选问题（不调用模型）</summary><label><span>每行一个候选问题</span><textarea aria-label="候选问题文本" rows={5} maxLength={20000} value={candidateText} onChange={(event) => setCandidateText(event.target.value)} /></label><button className="geo-small-button" type="button" disabled={!props.canWrite || !candidateText.trim()} onClick={addCandidates}>保存为候选任务</button></details>
    </form>}
    <TaskHistory tasks={tasks} busy={props.busy} retry={props.retry} onRemove={(task) => props.save(() => props.workflow.remove("tasks", task.id), "任务记录已删除，已保存内容保留。")}>{(task) => task.candidates.length > 0 ? <Candidates task={task} {...props} /> : null}</TaskHistory>
    {editing && <form className="geo-builder geo-editor" onSubmit={updateQuestion}>
      <h2>编辑问题</h2><label><span>问题</span><textarea aria-label="编辑问题正文" maxLength={180} value={editing.text} onChange={(event) => setEditing({ ...editing, text: event.target.value })} /></label>
      <div className="geo-form-row"><label><span>分类</span><select aria-label="问题分类" value={editing.type || "acquisition"} onChange={(event) => setEditing({ ...editing, type: event.target.value as SearchQuestion["type"] })}><option value="acquisition">获客问题</option><option value="reputation">口碑问题</option></select></label><label><span>决策阶段</span><select aria-label="问题决策阶段" value={normalizeQuestionStage(editing.stage)} onChange={(event) => setEditing({ ...editing, stage: event.target.value })}><option value="">未分类</option>{questionStages.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}{legacyStages.map((stage) => <option key={stage} value={normalizeQuestionStage(stage)}>{stage}</option>)}</select></label><label><span>标签</span><input aria-label="问题标签" value={editingTags} maxLength={500} onChange={(event) => setEditingTags(event.target.value)} placeholder="逗号或顿号分隔" /></label></div>
      <fieldset><legend>关联知识资料（仅可用资料可新选；失效关联可取消）</legend><div className="geo-check-list">{props.data.knowledge.filter((item) => isKnowledgeReady(item) || (editing.knowledgeIds || []).includes(item.id)).map((item) => <label key={item.id}><input type="checkbox" checked={(editing.knowledgeIds || []).includes(item.id)} disabled={!isKnowledgeReady(item) && !(editing.knowledgeIds || []).includes(item.id)} onChange={(event) => setEditing({ ...editing, knowledgeIds: event.target.checked ? [...(editing.knowledgeIds || []), item.id] : (editing.knowledgeIds || []).filter((id) => id !== item.id) })} />{item.title}{!isKnowledgeReady(item) && "（不可用于生成，请取消关联）"}</label>)}</div></fieldset>
      <div className="geo-actions"><button type="button" onClick={() => setEditing(null)}>取消</button><button className="workspace-primary" type="submit">保存问题修改</button></div>
    </form>}
    <section className="geo-record-panel geo-record-panel-wide">
      <header><h2>搜索问题</h2><span>{filtered.length} / {props.data.questions.length} 条</span></header>
      <div className="geo-filter"><input aria-label="搜索问题库" placeholder="搜索问题或标签" value={search} onChange={(event) => { setSearch(event.target.value); setPageNumber(1); }} /><select aria-label="筛选问题分类" value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setPageNumber(1); }}><option value="">全部分类</option><option value="acquisition">获客问题</option><option value="reputation">口碑问题</option></select><select aria-label="筛选问题阶段" value={stageFilter} onChange={(event) => { setStageFilter(event.target.value); setPageNumber(1); }}><option value="">全部阶段</option><option value="unclassified">未分类</option>{questionStages.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}{legacyStages.map((stage) => <option key={stage} value={normalizeQuestionStage(stage)}>{stage}</option>)}</select><select aria-label="筛选问题标签" value={tagFilter} onChange={(event) => { setTagFilter(event.target.value); setPageNumber(1); }}><option value="">全部标签</option>{tags.map((tag) => <option key={tag}>{tag}</option>)}</select><button className="geo-small-button" onClick={() => { setSearch(""); setTypeFilter(""); setStageFilter(""); setTagFilter(""); setPageNumber(1); }}>重置筛选</button><button className="geo-small-button" disabled={!filtered.length} onClick={() => downloadText("搜索问题.json", JSON.stringify(filtered, null, 2), "application/json")}>导出当前列表</button></div>
      <div className="geo-filter"><label className="geo-check-label"><input aria-label="选择当前页问题" type="checkbox" checked={allPageSelected} onChange={(event) => setSelected(event.target.checked ? [...new Set([...selected, ...pageItems.map((item) => item.id)])] : selected.filter((id) => !pageItems.some((item) => item.id === id)))} />选择本页 · 已选 {selectedIds.length} 条</label><button className="geo-small-button" disabled={!selectedIds.length} onClick={() => setSelected([])}>清空选择</button><button className="geo-small-button" disabled={!selectedIds.length} onClick={() => downloadText("所选问题.json", JSON.stringify(filtered.filter((item) => selectedIds.includes(item.id)), null, 2), "application/json")}>导出所选问题</button><button className="geo-small-button" disabled={!selectedIds.length || !props.canWrite} onClick={() => { if (confirmRemove(`所选 ${selectedIds.length} 条问题`)) { if (props.save(() => props.workflow.removeMany("questions", selectedIds), "所选问题已删除。")) setSelected([]); } }}>批量删除问题</button></div>
      <details className="geo-builder"><summary>批量修改所选问题（{selectedIds.length} 条）</summary>
        <div className="geo-form-row"><label><span>问题分类</span><select aria-label="批量问题分类" value={bulkType} onChange={(event) => setBulkType(event.target.value as SearchQuestion["type"])}><option value="acquisition">获客问题</option><option value="reputation">口碑问题</option></select></label><button className="geo-small-button" disabled={!selectedIds.length || !props.canWrite} onClick={() => batch({ type: bulkType }, `已更新 ${selectedIds.length} 条问题分类。`)}>应用问题分类</button><label><span>决策阶段</span><select aria-label="批量问题阶段" value={bulkStage} onChange={(event) => setBulkStage(event.target.value)}><option value="">未分类</option>{questionStages.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><button className="geo-small-button" disabled={!selectedIds.length || !props.canWrite} onClick={() => batch({ stage: bulkStage }, `已更新 ${selectedIds.length} 条问题阶段。`)}>应用问题阶段</button></div>
        <div className="geo-form-row"><label><span>批量标签（可追加；替换会移除原标签）</span><input aria-label="批量问题标签" maxLength={500} value={bulkTags} onChange={(event) => setBulkTags(event.target.value)} /></label><button className="geo-small-button" disabled={!selectedIds.length || !props.canWrite || !bulkTags.trim()} onClick={() => props.save(() => props.workflow.appendQuestionTags(selectedIds, parseContentTags(bulkTags)), "已追加标签，原标签保留并自动去重。")}>追加问题标签</button><button className="geo-small-button" disabled={!selectedIds.length || !props.canWrite} onClick={() => { confirmBulkTags(selectedIds, bulkTags); }}>替换所选问题标签</button></div>
        <fieldset><legend>统一知识关联（替换模式）</legend><div className="geo-check-list">{readyKnowledge.map((item) => <label key={item.id}><input type="checkbox" checked={bulkKnowledge.includes(item.id)} onChange={(event) => setBulkKnowledge(event.target.checked ? [...bulkKnowledge, item.id] : bulkKnowledge.filter((id) => id !== item.id))} />{item.title}</label>)}</div></fieldset>
        <div className="geo-actions"><button disabled={!selectedIds.length || !props.canWrite} onClick={() => { setBulkConfirm({ ids: [...selectedIds], patch: { knowledgeIds: bulkKnowledge.filter((id) => readyKnowledge.some((item) => item.id === id)) }, description: `将 ${selectedIds.length} 条问题的知识关联替换为 ${bulkKnowledge.length} 份资料` }); }}>替换知识关联</button><button disabled={!selectedIds.length || !props.canWrite} onClick={() => { setBulkConfirm({ ids: [...selectedIds], patch: { knowledgeIds: [] }, description: `清空 ${selectedIds.length} 条问题的知识关联` }); }}>清空知识关联</button></div>
      </details>
      {bulkConfirm && <div role="alert" className="mx-5 my-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm"><p>{bulkConfirm.description}。原值会被替换。</p><div className="mt-2 flex gap-3"><button className="workspace-primary" onClick={() => { if (props.save(() => props.workflow.updateMany("questions", bulkConfirm.ids, bulkConfirm.patch), "批量修改已保存。")) setBulkConfirm(null); }}>确认批量修改</button><button onClick={() => setBulkConfirm(null)}>取消批量修改</button></div></div>}
      <form className="geo-filter" onSubmit={addManual}><input aria-label="手动问题" maxLength={180} value={manual} onChange={(event) => setManual(event.target.value)} placeholder="手动添加一个问题" /><button className="geo-small-button" disabled={!props.canWrite || !manual.trim()} type="submit">添加问题</button></form>
      {filtered.length ? <div className="geo-question-list">{pageItems.map((item, index) => <article key={item.id}><label className="geo-check-label"><input type="checkbox" aria-label={`选择问题 ${item.text}`} checked={selectedIds.includes(item.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} />{(page - 1) * 20 + index + 1}</label><div><strong>{item.text}</strong><small>{item.source === "ai" ? "M3" : "手动"} · {item.type === "reputation" ? "口碑" : "获客"} · {questionStageLabel(item.stage)} · 关联知识 {(item.knowledgeIds || []).length} 份 · 文章 {props.data.articles.filter((article) => article.questionId === item.id).length} 篇</small><p>{(item.tags || []).map((tag) => <span key={tag} className="geo-tag">{tag}</span>)}</p></div><RecordActions label={item.text} onRemove={() => props.save(() => props.workflow.remove("questions", item.id), "问题已删除。")}><button onClick={() => { setEditing({ ...item, knowledgeIds: item.knowledgeIds || [] }); setEditingTags((item.tags || []).join("、")); }}>编辑</button></RecordActions></article>)}</div> : <EmptyState title="暂无匹配问题" description="生成候选并确认入库，或手动添加问题。" />}
      <div className="geo-filter"><button className="geo-small-button" disabled={page <= 1} onClick={() => setPageNumber(page - 1)}>上一页问题</button><span>第 {page} / {totalPages} 页，每页 20 条</span><button className="geo-small-button" disabled={page >= totalPages} onClick={() => setPageNumber(page + 1)}>下一页问题</button></div>
    </section>
  </>;
}

function Candidates({ task, ...props }: WorkflowViewProps & { task: GenerationTask }) {
  const [selected, setSelected] = useState<string[]>([]);
  const normalized = (text: string) => text.trim().toLocaleLowerCase().replace(/\s+/g, " ");
  const existing = new Set(props.data.questions.map((item) => normalized(item.text)));
  const imported = new Set(task.importedCandidates.map(normalized));
  const available = task.candidates.filter((text) => !existing.has(normalized(text)) && !imported.has(normalized(text)));
  const activeSelected = selected.filter((text) => available.includes(text));
  return <div>
    <p>{task.candidates.length} 个候选 · 已确认 {task.importedCandidates.length} 个 · 可入库 {available.length} 个（自动排除重复）</p>
    <div className="geo-check-list">{task.candidates.map((text) => <label key={text}><input type="checkbox" disabled={!available.includes(text) || !props.canWrite} checked={activeSelected.includes(text)} onChange={(event) => setSelected(event.target.checked ? [...selected, text] : selected.filter((value) => value !== text))} />{text}{!available.includes(text) && "（已入库 / 重复）"}</label>)}</div>
    <div className="geo-record-actions"><button disabled={!props.canWrite || !available.length} onClick={() => setSelected(activeSelected.length === available.length ? [] : available)}>{activeSelected.length === available.length ? "取消全选" : "全选可用候选"}</button><button disabled={!props.canWrite || !activeSelected.length} onClick={() => { if (props.save(() => props.workflow.importTaskCandidates(task.id, activeSelected), "所选问题已去重入库。")) setSelected([]); }}>确认入库（{activeSelected.length}）</button></div>
  </div>;
}
