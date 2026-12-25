"use client";

import type { GenerationTask, GenerationTaskInput } from "@/lib/geo-workflow";
import { addGenerationTask, addIndexRecords, addPlannedArticleTasks, addPublications, addQuestions, addWorkflowItem, appendQuestionTags, cancelPlannedTasks, completeContentTask, importTaskCandidates, removeWorkflowItems, setAccountRoster, startPlannedTask, updateGenerationTask, updateWorkflowItems, type WorkflowCollection, type WorkflowInput, type WorkflowItem } from "@/lib/workspace-domain";
import { getTaskOwnerId, mutateWorkspace, refreshWorkspace, useWorkspaceStore } from "./use-workspace-store";
import { requeryIndexRecords } from "@/lib/workspace-domain";
import type { RequeryMode } from "@/lib/indexing-import";

export function useGeoWorkflow() {
  const { snapshot, loaded, error, warnings, writable } = useWorkspaceStore();
  function add<K extends WorkflowCollection>(collection: K, input: WorkflowInput<K>) { return mutateWorkspace((draft) => addWorkflowItem(draft, collection, input)); }
  function update<K extends WorkflowCollection>(collection: K, id: string, patch: Partial<WorkflowItem<K>>) { mutateWorkspace((draft) => updateWorkflowItems(draft, collection, [id], patch)); }
  function updateMany<K extends WorkflowCollection>(collection: K, ids: string[], patch: Partial<WorkflowItem<K>>) { return mutateWorkspace((draft) => updateWorkflowItems(draft, collection, ids, patch)); }
  return {
    data: snapshot.workflow, loaded, error, warnings, writable, refresh: refreshWorkspace,
    addKnowledge: (input: WorkflowInput<"knowledge">) => add("knowledge", input),
    addQuestions: (items: WorkflowInput<"questions">[]) => mutateWorkspace((draft) => addQuestions(draft, items)),
    addPrompt: (input: WorkflowInput<"prompts">) => add("prompts", input),
    addArticle: (input: WorkflowInput<"articles">) => add("articles", input),
    addPublication: (input: WorkflowInput<"publications">) => add("publications", input),
    addPublications: (items: WorkflowInput<"publications">[]) => mutateWorkspace((draft) => addPublications(draft, items)),
    setAccountRoster: (companyId: string, projectId: string, items: { platform: string; account: string }[]) => mutateWorkspace((draft) => setAccountRoster(draft, companyId, projectId, items)),
    addIndexRecord: (input: WorkflowInput<"indexing">) => add("indexing", input),
    addIndexRecords: (items: WorkflowInput<"indexing">[]) => mutateWorkspace((draft) => addIndexRecords(draft, items)),
    requeryIndex: (source: WorkflowItem<"indexing">, mode: RequeryMode, platforms: string[]) =>
      mutateWorkspace(draft => requeryIndexRecords(draft, source, mode, platforms)),
    addReport: (input: WorkflowInput<"reports">) => add("reports", input),
    addTask: (input: GenerationTaskInput) => mutateWorkspace((draft) => addGenerationTask(draft, input, getTaskOwnerId())),
    addPlannedArticleTasks: (inputs: GenerationTaskInput[]) => mutateWorkspace((draft) => addPlannedArticleTasks(draft, inputs)),
    startPlannedTask: (id: string) => mutateWorkspace((draft) => startPlannedTask(draft, id, getTaskOwnerId())),
    cancelPlannedTasks: (ids: string[]) => mutateWorkspace((draft) => cancelPlannedTasks(draft, ids)),
    updateTask: (id: string, patch: Partial<GenerationTask>) => mutateWorkspace((draft) => updateGenerationTask(draft, id, patch)),
    importTaskCandidates: (id: string, texts: string[]) => mutateWorkspace((draft) => importTaskCandidates(draft, id, texts)),
    completeArticleTask: (id: string, input: WorkflowInput<"articles">) => mutateWorkspace((draft) => completeContentTask(draft, id, "articles", input)),
    completeReportTask: (id: string, input: WorkflowInput<"reports">) => mutateWorkspace((draft) => completeContentTask(draft, id, "reports", input)),
    update, updateMany,
    appendQuestionTags: (ids: string[], tags: string[]) => mutateWorkspace((draft) => appendQuestionTags(draft, ids, tags)),
    remove: (collection: WorkflowCollection, id: string) => mutateWorkspace((draft) => removeWorkflowItems(draft, collection, [id])),
    removeMany: (collection: WorkflowCollection, ids: string[]) => mutateWorkspace((draft) => removeWorkflowItems(draft, collection, ids)),
  };
}

export type GeoWorkflowStore = ReturnType<typeof useGeoWorkflow>;
