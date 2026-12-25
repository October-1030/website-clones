"use client";

import { useSyncExternalStore } from "react";
import { freshSnapshot, interruptGenerationTasks, workspaceWarnings, type WorkspaceSnapshot } from "@/lib/workspace-domain";
import { WorkspaceRepository, workspaceStorageKey, legacyCompanyKey, legacyWorkflowKey } from "@/lib/workspace-persistence";

interface StoreState {
  snapshot: WorkspaceSnapshot;
  loaded: boolean;
  error: string;
  warnings: string[];
  writable: boolean;
}

const initial: StoreState = { snapshot: freshSnapshot(), loaded: false, error: "", warnings: [], writable: false };
let state = initial;
const listeners = new Set<() => void>();
let repository: WorkspaceRepository | undefined;
let ownerId = "";
let interval: number | undefined;
const writerLockName = "bihuo-workspace-v2-writer";
interface WriterLease {
  status: "idle" | "requesting" | "writer" | "readonly" | "unsupported";
  ownerId: string;
  release?: () => void;
  listeners: Set<() => void>;
  beforeRelease: Set<() => void>;
}

function getLease(): WriterLease {
  const browserGlobal = window as typeof window & { __bihuoWorkspaceWriterLease?: WriterLease };
  if (!browserGlobal.__bihuoWorkspaceWriterLease) {
    const lease: WriterLease = { status: "idle", ownerId: crypto.randomUUID(), listeners: new Set(), beforeRelease: new Set() };
    browserGlobal.__bihuoWorkspaceWriterLease = lease;
    window.addEventListener("pagehide", () => {
      for (const callback of lease.beforeRelease) callback();
      lease.release?.();
      lease.release = undefined;
      lease.status = "idle";
    });
  }
  return browserGlobal.__bihuoWorkspaceWriterLease;
}

function writeAccessWarning() {
  const status = getLease().status;
  if (status === "writer") return "";
  if (status === "unsupported") return "当前环境不支持安全写入锁，工作区仅可查看和导出。请用 Chrome 打开本机地址（localhost 或 127.0.0.1）。";
  if (status === "requesting" || status === "idle") return "正在申请工作区编辑权限，完成前暂时只读。";
  return "另一个标签页正在编辑此工作区。本页只读，可刷新和导出；关闭正在编辑的标签页后，点击“重新获取编辑权限”。";
}

function assertWriteAccess() {
  if (getLease().status !== "writer") throw new Error(writeAccessWarning());
}

export function requestWorkspaceWriteAccess() {
  const lease = getLease();
  if (lease.status === "writer" || lease.status === "requesting") return;
  if (!navigator.locks?.request) {
    lease.status = "unsupported";
    for (const listener of lease.listeners) listener();
    return;
  }
  lease.status = "requesting";
  for (const listener of lease.listeners) listener();
  void navigator.locks.request(writerLockName, { ifAvailable: true }, async (lock) => {
    if (!lock) {
      lease.status = "readonly";
      for (const listener of lease.listeners) listener();
      return;
    }
    lease.status = "writer";
    const released = new Promise<void>((resolve) => { lease.release = resolve; });
    for (const listener of lease.listeners) listener();
    await released;
  }).catch(() => {
    lease.status = "unsupported";
    for (const listener of lease.listeners) listener();
  });
}

function emit(snapshot: WorkspaceSnapshot, error = "") {
  const accessWarning = writeAccessWarning();
  state = { snapshot, loaded: true, error, writable: !accessWarning, warnings: [...workspaceWarnings(snapshot), ...(accessWarning ? [accessWarning] : [])] };
  for (const listener of listeners) listener();
}

function getRepository() {
  if (!repository) {
    try { repository = new WorkspaceRepository(window.localStorage); }
    catch { throw new Error("浏览器存储不可用，请检查隐私设置。原数据没有清空。"); }
  }
  return repository;
}

function showError(error: unknown): Error {
  const failure = error instanceof Error ? error : new Error("工作区操作失败，请刷新后重试。");
  emit(state.snapshot, failure.message);
  return failure;
}

function readWorkspace() {
  try { emit(getLease().status === "writer" ? getRepository().read() : getRepository().readOnly()); }
  catch (error) { throw showError(error); }
}

function refreshWithoutThrow() {
  try { readWorkspace(); } catch { /* The error is already visible in the shared store. */ }
}

export function refreshWorkspace() {
  requestWorkspaceWriteAccess();
  readWorkspace();
}

export function mutateWorkspace<T>(operation: (snapshot: WorkspaceSnapshot) => T): T {
  try {
    assertWriteAccess();
    const saved = getRepository().transact(operation);
    emit(saved.snapshot);
    return saved.result;
  } catch (error) { throw showError(error); }
}

export function getTaskOwnerId() {
  if (!ownerId) ownerId = getLease().ownerId;
  return ownerId;
}

function checkInterruptedTasks() {
  if (getLease().status !== "writer") return;
  try {
    const snapshot = getRepository().read();
    if (!snapshot.workflow.tasks.some((task) => task.status === "running" && task.ownerId !== ownerId)) return;
    // Exclusivity proves that a different page can no longer own an active write request.
    mutateWorkspace((latest) => interruptGenerationTasks(latest, ownerId, "abandoned"));
  } catch (error) { showError(error); }
}

function onPageHide() {
  if (!ownerId || getLease().status !== "writer") return;
  try {
    const latest = getRepository().read();
    if (latest.workflow.tasks.some((task) => task.ownerId === ownerId && task.status === "running")) {
      const saved = getRepository().transact((snapshot) => interruptGenerationTasks(snapshot, ownerId, "own"));
      state = { snapshot: saved.snapshot, loaded: true, error: "", warnings: workspaceWarnings(saved.snapshot), writable: false };
    }
  } catch { /* Do not overwrite data or claim success if unload persistence is blocked. */ }
}

function onStorage(event: StorageEvent) {
  if (event.key === null || [workspaceStorageKey, legacyCompanyKey, legacyWorkflowKey].includes(event.key)) refreshWithoutThrow();
}

function onLeaseChange() {
  refreshWithoutThrow();
  if (getLease().status === "writer") checkInterruptedTasks();
}

function onPageShow() {
  requestWorkspaceWriteAccess();
  refreshWithoutThrow();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    getTaskOwnerId();
    getLease().listeners.add(onLeaseChange);
    getLease().beforeRelease.add(onPageHide);
    requestWorkspaceWriteAccess();
    refreshWithoutThrow();
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    interval = window.setInterval(checkInterruptedTasks, 10_000);
    window.setTimeout(checkInterruptedTasks, 0);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
      getLease().listeners.delete(onLeaseChange);
      getLease().beforeRelease.delete(onPageHide);
      window.clearInterval(interval);
      interval = undefined;
    }
  };
}

export function useWorkspaceStore() {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}

export function exportWorkspaceBackup(): string {
  try { return getRepository().exportBackup(); }
  catch (error) { throw showError(error); }
}

export function importWorkspaceBackup(text: string) {
  try { assertWriteAccess(); emit(getRepository().importBackup(text)); }
  catch (error) { throw showError(error); }
}

export function restoreWorkspaceBackup() {
  try { assertWriteAccess(); emit(getRepository().restorePreviousBackup()); }
  catch (error) { throw showError(error); }
}
