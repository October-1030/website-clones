"use client";

import type { CompanyInput, ProjectInput } from "@/lib/workspace-data";
import { removeCompanyOrProject, removeRecoveryRecord, restoreRecoveryRecord, saveCompany, saveProject } from "@/lib/workspace-domain";
import { exportWorkspaceBackup, importWorkspaceBackup, mutateWorkspace, refreshWorkspace, requestWorkspaceWriteAccess, restoreWorkspaceBackup, useWorkspaceStore } from "./use-workspace-store";

export function useLocalWorkspace() {
  const { snapshot, loaded, error, warnings, writable } = useWorkspaceStore();
  function setSelectedCompanyId(id: string) {
    mutateWorkspace((draft) => {
      if (id && !draft.companies.some((company) => company.id === id)) throw new Error("公司已不存在，请刷新后重试。");
      if (draft.selectedCompanyId !== id) draft.selectedProjectId = "";
      draft.selectedCompanyId = id;
    });
  }
  function setSelectedProjectId(id: string) {
    mutateWorkspace((draft) => {
      if (id && !draft.companies.find((company) => company.id === draft.selectedCompanyId)?.projects.some((project) => project.id === id)) throw new Error("项目不属于当前公司，请重新选择。");
      draft.selectedProjectId = id;
    });
  }
  return {
    companies: snapshot.companies, selectedCompanyId: snapshot.selectedCompanyId, selectedProjectId: snapshot.selectedProjectId,
    loaded, error, warnings, writable, recoveryRecords: snapshot.recoveryRecords || [],
    setSelectedCompanyId, setSelectedProjectId,
    refresh: refreshWorkspace, exportBackup: exportWorkspaceBackup, importBackup: importWorkspaceBackup, restorePreviousBackup: restoreWorkspaceBackup,
    requestWriteAccess: requestWorkspaceWriteAccess,
    restoreRecoveryRecord: (index: number, patch: Record<string, unknown>) => mutateWorkspace((draft) => restoreRecoveryRecord(draft, index, patch)),
    removeRecoveryRecord: (index: number) => mutateWorkspace((draft) => removeRecoveryRecord(draft, index)),
    createCompany: (input: CompanyInput) => mutateWorkspace((draft) => saveCompany(draft, input)),
    updateCompany: (id: string, input: CompanyInput) => mutateWorkspace((draft) => saveCompany(draft, input, id)),
    deleteCompany: (id: string) => mutateWorkspace((draft) => removeCompanyOrProject(draft, id)),
    createProject: (companyId: string, input: ProjectInput) => mutateWorkspace((draft) => saveProject(draft, companyId, input)),
    updateProject: (companyId: string, projectId: string, input: ProjectInput) => mutateWorkspace((draft) => saveProject(draft, companyId, input, projectId)),
    deleteProject: (companyId: string, projectId: string) => mutateWorkspace((draft) => removeCompanyOrProject(draft, companyId, projectId)),
  };
}
