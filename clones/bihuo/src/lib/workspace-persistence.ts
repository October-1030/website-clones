import { emptyGeoWorkflow } from "./geo-workflow";
import { freshSnapshot, isolateLegacyReferences, referenceIssues, validateCompanies, validateMutation, validateSnapshot, validateWorkflow, type WorkspaceSnapshot } from "./workspace-domain";

export const workspaceStorageKey = "bihuo-workspace-v2";
export const previousBackupKey = "bihuo-workspace-before-import-v2";
export const legacyCompanyKey = "bihuo-local-workspace-v1";
export const legacyWorkflowKey = "bihuo-geo-workflow-v1";
export const maxWorkspaceBackupBytes = 8_000_000;

export interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function ensureSize(text: string, label: string, limit = maxWorkspaceBackupBytes) {
  if (new TextEncoder().encode(text).byteLength > limit) throw new Error(`${label}超过 ${limit / 1_000_000} MB，更改未保存；请先导出备份并清理不再需要的数据。`);
}
function parseJson(text: string, label: string, limit = maxWorkspaceBackupBytes): unknown {
  ensureSize(text, label, limit);
  try { return JSON.parse(text); } catch { throw new Error(`${label}不是有效的 JSON。原数据未被覆盖。`); }
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

export function migrateLegacy(companyText: string | null, workflowText: string | null): WorkspaceSnapshot {
  const snapshot = freshSnapshot();
  if (companyText !== null) {
    const workspace = parseJson(companyText, "旧版公司数据");
    if (!record(workspace)) throw new Error("旧版公司数据格式损坏，已保留原数据，请先导出浏览器数据或导入有效备份。");
    validateCompanies(workspace.companies);
    if (typeof workspace.selectedCompanyId !== "string") throw new Error("旧版公司选择记录损坏，原数据已保留。");
    snapshot.companies = structuredClone(workspace.companies);
    snapshot.selectedCompanyId = snapshot.companies.some((company) => company.id === workspace.selectedCompanyId) ? workspace.selectedCompanyId : "";
  }
  if (workflowText !== null) {
    const workflow = parseJson(workflowText, "旧版业务数据");
    validateWorkflow(workflow, true);
    snapshot.workflow = { ...structuredClone(emptyGeoWorkflow), ...structuredClone(workflow) };
    for (const entry of [...snapshot.workflow.publications, ...snapshot.workflow.indexing]) {
      const article = snapshot.workflow.articles.find((item) => item.id === entry.articleId);
      if (article && entry.companyId === undefined && entry.projectId === undefined) { entry.companyId = article.companyId; entry.projectId = article.projectId; }
    }
  }
  isolateLegacyReferences(snapshot);
  validateSnapshot(snapshot);
  return snapshot;
}

export function parseBackup(text: string): WorkspaceSnapshot {
  const value = parseJson(text, "备份文件");
  if (!record(value) || value.format !== "bihuo-workspace-backup" || value.version !== 2 || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))) throw new Error("请选择本工作区导出的 v2 JSON 备份文件。");
  validateSnapshot(value.snapshot);
  const issues = referenceIssues(value.snapshot);
  if (issues.length) throw new Error(`备份引用校验失败：${issues.map((issue) => issue.message).join(" ")}`);
  return structuredClone(value.snapshot);
}

export function serializeBackup(snapshot: WorkspaceSnapshot) {
  validateSnapshot(snapshot);
  const safe = structuredClone(snapshot);
  isolateLegacyReferences(safe);
  const encoded = JSON.stringify({ format: "bihuo-workspace-backup", version: 2, exportedAt: new Date().toISOString(), snapshot: safe });
  ensureSize(encoded, "工作区备份");
  return encoded;
}

function encodeSnapshot(snapshot: WorkspaceSnapshot) {
  validateSnapshot(snapshot);
  // A successful save must remain exportable and importable under the same UTF-8 byte limit.
  ensureSize(JSON.stringify({ format: "bihuo-workspace-backup", version: 2, exportedAt: new Date().toISOString(), snapshot }), "工作区及备份");
  return JSON.stringify(snapshot);
}

export class WorkspaceRepository {
  constructor(private readonly storage: WorkspaceStorage) {}

  private get(key: string) {
    try { return this.storage.getItem(key); }
    catch { throw new Error("浏览器拒绝读取本机数据，请检查隐私设置或存储权限；没有清空任何数据。"); }
  }

  private write(key: string, value: string) {
    try { this.storage.setItem(key, value); }
    catch { throw new Error("保存失败：浏览器存储空间不足或存储权限被禁用。更改没有生效，请先导出备份并释放空间后重试。"); }
  }

  private readCurrent(persistMigration = true): { snapshot: WorkspaceSnapshot; raw: string | null } {
    const raw = this.get(workspaceStorageKey);
    if (raw !== null) {
      const value = parseJson(raw, "本机工作区");
      validateSnapshot(value);
      if (referenceIssues(value).length) {
        isolateLegacyReferences(value);
        if (persistMigration) {
          value.revision += 1;
          value.updatedAt = new Date().toISOString();
          const repairedRaw = encodeSnapshot(value);
          if (this.get(workspaceStorageKey) !== raw) throw new Error("另一标签页修改了待恢复数据，请刷新后重试。");
          this.write(workspaceStorageKey, repairedRaw);
          if (this.get(workspaceStorageKey) !== repairedRaw) throw new Error("整理待恢复记录时检测到其他更新，请刷新核对。");
          return { snapshot: value, raw: repairedRaw };
        }
      }
      return { snapshot: value, raw };
    }
    const companyRaw = this.get(legacyCompanyKey);
    const workflowRaw = this.get(legacyWorkflowKey);
    const snapshot = migrateLegacy(companyRaw, workflowRaw);
    if (persistMigration && (companyRaw !== null || workflowRaw !== null)) {
      if (this.get(workspaceStorageKey) !== null || this.get(legacyCompanyKey) !== companyRaw || this.get(legacyWorkflowKey) !== workflowRaw) throw new Error("另一标签页已修改工作区，请刷新后重试迁移。");
      const migratedRaw = encodeSnapshot(snapshot);
      this.write(workspaceStorageKey, migratedRaw);
      if (this.get(workspaceStorageKey) !== migratedRaw) throw new Error("迁移时检测到另一标签页修改，请刷新核对数据。");
      return { snapshot, raw: migratedRaw };
    }
    return { snapshot, raw: null };
  }

  read(): WorkspaceSnapshot { return this.readCurrent().snapshot; }
  readOnly(): WorkspaceSnapshot { return this.readCurrent(false).snapshot; }

  transact<T>(operation: (snapshot: WorkspaceSnapshot) => T): { snapshot: WorkspaceSnapshot; result: T } {
    // Re-read for every synchronous mutation; never save a React render's stale copy.
    // Snapshot and compare token come from one read; a later read cannot replace the token.
    const { snapshot: before, raw: expected } = this.readCurrent();
    const after = structuredClone(before);
    const result = operation(after);
    validateMutation(before, after);
    after.revision = before.revision + 1;
    after.updatedAt = new Date().toISOString();
    const encoded = encodeSnapshot(after);
    if (this.get(workspaceStorageKey) !== expected) throw new Error("另一标签页已修改数据，本次更改未保存。请刷新后重试。");
    this.write(workspaceStorageKey, encoded);
    if (this.get(workspaceStorageKey) !== encoded) throw new Error("保存时检测到另一个标签页的更新，请刷新核对后重试。");
    return { snapshot: after, result };
  }

  exportBackup() { return serializeBackup(this.readOnly()); }

  importBackup(text: string): WorkspaceSnapshot {
    const imported = parseBackup(text);
    for (const task of imported.workflow.tasks) if (task.status === "running") {
      task.status = "interrupted";
      task.error = "从备份导入的任务没有活动请求，请创建重试任务。";
      task.updatedAt = new Date().toISOString();
      delete task.ownerId;
    }
    imported.revision += 1;
    imported.updatedAt = new Date().toISOString();
    const encoded = encodeSnapshot(imported);
    const currentRaw = this.get(workspaceStorageKey);
    const previous = { version: 1, savedAt: new Date().toISOString(), current: currentRaw, companies: currentRaw === null ? this.get(legacyCompanyKey) : null, workflow: currentRaw === null ? this.get(legacyWorkflowKey) : null };
    // If reserving the recovery copy fails, do not touch the current workspace.
    this.write(previousBackupKey, JSON.stringify(previous));
    if (this.get(workspaceStorageKey) !== currentRaw) throw new Error("导入前检测到另一标签页更新，当前数据未覆盖，请刷新后重试。");
    this.write(workspaceStorageKey, encoded);
    if (this.get(workspaceStorageKey) !== encoded) throw new Error("导入保存时检测到其他更新，请刷新核对数据。");
    return imported;
  }

  restorePreviousBackup(): WorkspaceSnapshot {
    const raw = this.get(previousBackupKey);
    if (raw === null) throw new Error("还没有导入前的恢复备份。");
    // This envelope contains escaped JSON strings, potentially both v1 snapshots.
    // Each inner snapshot still uses the ordinary 8 MB validation limit.
    const saved = parseJson(raw, "导入前恢复备份", maxWorkspaceBackupBytes * 4);
    if (!record(saved) || saved.version !== 1 || ![saved.current, saved.companies, saved.workflow].every((value) => value === null || typeof value === "string")) throw new Error("导入前恢复备份格式损坏，当前数据未修改。");
    let restored: WorkspaceSnapshot;
    if (typeof saved.current === "string") {
      const snapshot = parseJson(saved.current, "导入前工作区");
      validateSnapshot(snapshot);
      restored = snapshot;
    } else restored = migrateLegacy(saved.companies as string | null, saved.workflow as string | null);
    isolateLegacyReferences(restored);
    for (const task of restored.workflow.tasks) if (task.status === "running") {
      task.status = "interrupted"; task.error = "恢复后的任务没有活动请求，请创建重试任务。"; task.updatedAt = new Date().toISOString(); delete task.ownerId;
    }
    restored.revision += 1;
    restored.updatedAt = new Date().toISOString();
    const encoded = encodeSnapshot(restored);
    this.write(workspaceStorageKey, encoded);
    if (this.get(workspaceStorageKey) !== encoded) throw new Error("恢复保存时检测到其他更新，请刷新核对数据。");
    return restored;
  }
}
