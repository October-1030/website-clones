"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GeoWorkflowStore } from "@/hooks/use-geo-workflow";
import { emptyGeoWorkflow, parseGeneratedQuestions, requestWorkflowGeneration, selectWorkflow, type GenerationTask } from "@/lib/geo-workflow";
import type { Company } from "@/lib/workspace-data";
import { ContextSelectors, EmptyState, type GenerationInput, type WorkflowViewProps } from "@/components/geo-workflow/shared";
import { PerformanceView } from "@/components/geo-workflow/performance";
import { KnowledgeView, PromptView, QuestionView } from "@/components/geo-workflow/knowledge-questions";
import { ArticleView } from "@/components/geo-workflow/articles";
import { IndexingView, PublicationView, ReportView } from "@/components/geo-workflow/operations";
import "@/components/geo-workspace.css";

interface WorkspaceProps {
  route: string;
  companies: Company[];
  selectedCompanyId: string;
  selectedProjectId?: string;
  onSelectCompany: (id: string) => void;
  onSelectProject?: (id: string) => void;
  onBack: () => void;
  workflow: GeoWorkflowStore;
}

export function GeoContentWorkspace(props: WorkspaceProps) {
  const [fallbackProject, setFallbackProject] = useState("");
  const company = props.companies.find((item) => item.id === props.selectedCompanyId);
  const desiredProject = props.selectedProjectId ?? fallbackProject;
  const project = company?.projects.find((item) => item.id === desiredProject);
  const common = {
    companies: props.companies,
    selectedCompanyId: company?.id || "",
    selectedProjectId: project?.id || "",
    onCompany: (id: string) => { props.onSelectProject?.(""); setFallbackProject(""); props.onSelectCompany(id); },
    onProject: (id: string) => { setFallbackProject(id); props.onSelectProject?.(id); },
  };
  if (!props.workflow.loaded) return <EmptyState title="正在读取工作流" description="正在读取当前浏览器保存的资料。" />;
  return (
    <div className="feature-workspace geo-completed-workspace">
      <WorkflowSession key={`${props.route}:${company?.id || ""}:${project?.id || ""}`} {...props} company={company} projectId={project?.id || ""} selectors={props.route !== "#/prompt" ? <ContextSelectors {...common} /> : null} />
    </div>
  );
}

function WorkflowSession({ route, workflow, company, projectId, onBack, selectors }: WorkspaceProps & { company?: Company; projectId: string; selectors: ReactNode }) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const requestRef = useRef<{ controller: AbortController; taskId: string } | null>(null);
  const storeRef = useRef(workflow);
  storeRef.current = workflow;
  const scoped = company ? selectWorkflow(workflow.data, company.id, projectId) : { ...emptyGeoWorkflow, prompts: workflow.data.prompts };
  const project = company?.projects.find((item) => item.id === projectId);
  const canWrite = Boolean(company && project && workflow.writable);
  const scopeContext = [
    `公司：${company?.name || "未选择"}；简介：${company?.description || ""}；别名：${company?.aliases.join("、") || ""}`,
    `项目：${project?.name || "未选择"}；关键词：${project?.keywords.join("、") || ""}；品牌词：${project?.targetWords.join("、") || ""}`,
  ].join("\n").slice(0, 800);
  const context = [scopeContext, ...scoped.knowledge.filter((item) => !item.status || item.status === "ready").slice(0, 4).map((item) => `资料【${item.title}】：${item.content.slice(0, 450)}`)].join("\n").slice(0, 2600);

  useEffect(() => () => {
    const active = requestRef.current;
    if (!active) return;
    active.controller.abort();
    requestRef.current = null;
    try { storeRef.current.updateTask(active.taskId, { status: "canceled", error: "切换页面或工作范围，生成已取消。" }); }
    catch { /* The store exposes its persistent write failure to the application. */ }
  }, []);

  function save(action: () => void, message = "已保存") {
    try { action(); setError(""); setNotice(message); return true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败，原始输入已保留。"); setNotice(""); return false; }
  }

  async function runTask(input: GenerationInput, existing?: GenerationTask, planned?: GenerationTask) {
    if (!canWrite) { setError("请先选择有效公司和 GEO 项目。"); return; }
    if (requestRef.current) return;
    let task: GenerationTask;
    try {
      if (input.kind === "article" && (!scoped.questions.some(question => question.id === input.questionId) || (input.promptId && !scoped.prompts.some(prompt => prompt.id === input.promptId)))) throw new Error("计划关联的问题或提示词已删除，请重新创建计划。");
      task = planned ? workflow.startPlannedTask(planned.id) : workflow.addTask({ kind: input.kind, label: `${input.label}${existing ? "（重试）" : ""}`, companyId: company!.id, projectId, input: JSON.stringify({ ...input, retryOf: existing?.id }), batchPlanId: input.batchPlanId, batchItemIndex: input.batchItemIndex, batchTotal: input.batchTotal });
    } catch (failure) { setError(failure instanceof Error ? failure.message : "无法保存生成任务。"); return; }
    const controller = new AbortController();
    requestRef.current = { controller, taskId: task.id };
    setBusy(input.label); setError(""); setNotice("");
    let result = existing?.result || "";
    try {
      if (!result) result = await requestWorkflowGeneration(input.prompt.slice(0, 4000), controller.signal);
      if (controller.signal.aborted || requestRef.current?.taskId !== task.id) return;
      if (!result) throw new Error("模型未返回正文，请重试。");
      const store = storeRef.current;
      if (input.kind === "questions") {
        const candidates = parseGeneratedQuestions(result, input.count || 10);
        if (!candidates.length) throw new Error("未解析到有效问题，原始结果保留在任务中，可手动整理。");
        store.updateTask(task.id, { status: "completed", result, candidates, error: "" });
        setNotice("已生成候选问题，请勾选后确认入库。");
      } else if (input.kind === "article") {
        store.completeArticleTask(task.id, { title: input.title || input.label, content: result, companyId: company!.id, projectId, questionId: input.questionId || "", promptId: input.promptId || "", status: "pending", tags: [], folder: "未分组" });
        setNotice("文章已保存，审核状态为待审核。");
      } else {
        store.completeReportTask(task.id, { title: input.title || input.label, type: input.reportType || "diagnosis", content: result, companyId: company!.id, projectId, periodStart: input.periodStart || undefined, periodEnd: input.periodEnd || undefined, snapshot: input.snapshot || {}, evidenceIds: input.evidenceIds || [], evidenceSnapshot: input.evidenceSnapshot });
        setNotice("报告及本次数据快照已保存。");
      }
    } catch (failure) {
      if (controller.signal.aborted || requestRef.current?.taskId !== task.id) return;
      const message = failure instanceof Error ? failure.message : "生成或保存失败，请重试。";
      setError(message);
      try { storeRef.current.updateTask(task.id, { status: "failed", error: message, result }); }
      catch { setError(`${message}；任务状态也未能写入，请先导出备份并解决浏览器存储问题。`); }
    } finally {
      if (requestRef.current?.taskId === task.id) { requestRef.current = null; setBusy(""); }
    }
  }

  async function startPlannedTask(task: GenerationTask) {
    if (task.companyId !== company?.id || task.projectId !== projectId || task.status !== "planned") { setError("请先选择此计划所属项目。"); return; }
    try {
      const input: unknown = JSON.parse(task.input);
      if (!input || typeof input !== "object" || !("prompt" in input) || typeof input.prompt !== "string" || !("kind" in input) || input.kind !== "article") throw new Error("计划生成参数损坏，请重新创建计划。");
      await runTask(input as GenerationInput, undefined, task);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "无法启动计划。"); }
  }

  function stop() {
    const active = requestRef.current;
    if (!active) return;
    active.controller.abort(); requestRef.current = null; setBusy("");
    save(() => workflow.updateTask(active.taskId, { status: "canceled", error: "用户停止生成。" }), "已停止生成，未保存未完成内容。");
  }

  function stopTask(taskId: string) {
    if (requestRef.current?.taskId === taskId) stop();
  }

  function retry(task: GenerationTask, regenerate = false) {
    if (task.companyId !== company?.id || task.projectId !== projectId) return;
    try {
      const descendants = new Set([task.id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const candidate of scoped.tasks) {
          if (descendants.has(candidate.id)) continue;
          let parentId = "";
          try { parentId = (JSON.parse(candidate.input) as GenerationInput).retryOf || ""; } catch { continue; }
          if (descendants.has(parentId)) { descendants.add(candidate.id); changed = true; }
        }
      }
      if (scoped.tasks.some((candidate) => candidate.id !== task.id && descendants.has(candidate.id) && ["completed", "running"].includes(candidate.status))) throw new Error("该任务已有进行中或成功的重试，请查看对应任务，避免重复生成和入库。");
      const input = JSON.parse(task.input) as GenerationInput;
      if (typeof input.prompt !== "string" || !["questions", "article", "report"].includes(input.kind)) throw new Error("此任务缺少可重试的生成参数，请新建任务。");
      void runTask(input, regenerate ? { ...task, result: "" } : task);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "任务参数损坏。"); }
  }

  const shared: WorkflowViewProps = { accountRoster: project?.accountRoster, workflow, data: scoped, companyId: company?.id || "", projectId, canWrite, context, scopeContext, error, notice, setError: (message) => { setError(message); setNotice(""); }, save, busy, runTask, startPlannedTask, retry, stop, stopTask, onBack, selectors };
  if (route === "#/knowledge") return <KnowledgeView {...shared} />;
  if (route === "#/questions" || route === "#/question-task") return <QuestionView {...shared} libraryOnly={route === "#/questions"} />;
  if (route === "#/prompt") return <PromptView {...shared} />;
  if (route === "#/article" || route === "#/article-task") return <ArticleView {...shared} />;
  if (route === "#/publication-task") return <PublicationView {...shared} />;
  if (route === "#/performance" || route === "#/media-account") return <PerformanceView {...shared} accounts={route === "#/media-account"} />;
  if (route === "#/collected-history") return <IndexingView {...shared} projectTargetWords={project?.targetWords} />;
  if (route === "#/diagnosis-report" || route === "#/monitor-report") return <ReportView {...shared} type={route === "#/diagnosis-report" ? "diagnosis" : "monitor"} />;
  return null;
}
