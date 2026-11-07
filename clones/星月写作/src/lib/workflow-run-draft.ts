export interface WorkflowRunDraft {
  workflowId: string;
  input: string;
  context: string;
  output: string;
  rounds: string[];
  roundCount: number;
  savedRounds: number;
  language: "zh" | "en";
  bookId: string;
  chapterId: string;
  error: string;
  interrupted: boolean;
}

export const workflowRunDraftKey = "xingyue-workflow-run-drafts";

interface DraftStore {
  version: 1;
  drafts: Record<string, WorkflowRunDraft>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Explicitly copy only recoverable writing data. Connection settings and keys
// must never become part of a local draft or a backup of that draft.
function parseDraft(value: unknown): WorkflowRunDraft {
  if (!isObject(value)
    || !["workflowId", "input", "context", "output", "bookId", "chapterId", "error"].every(field => typeof value[field] === "string")
    || !Array.isArray(value.rounds) || value.rounds.some(round => typeof round !== "string")
    || !Number.isInteger(value.roundCount) || Number(value.roundCount) < 1 || Number(value.roundCount) > 10
    || value.rounds.length > 10
    || !Number.isInteger(value.savedRounds) || Number(value.savedRounds) < 0 || Number(value.savedRounds) > value.rounds.length
    || (value.language !== "zh" && value.language !== "en")
    || typeof value.interrupted !== "boolean") throw new Error("工作流运行草稿格式不正确。");

  return {
    workflowId: value.workflowId as string,
    input: value.input as string,
    context: value.context as string,
    output: value.output as string,
    rounds: [...value.rounds] as string[],
    roundCount: Number(value.roundCount),
    savedRounds: Number(value.savedRounds),
    language: value.language,
    bookId: value.bookId as string,
    chapterId: value.chapterId as string,
    error: value.error as string,
    interrupted: value.interrupted,
  };
}

function parseStore(raw: string | null): DraftStore {
  if (raw === null) return { version: 1, drafts: {} };
  const value: unknown = JSON.parse(raw);
  if (!isObject(value) || value.version !== 1 || !isObject(value.drafts)) throw new Error("现有工作流运行草稿已损坏，未覆盖原数据。");
  return { version: 1, drafts: Object.fromEntries(Object.entries(value.drafts).map(([identity, draft]) => [identity, parseDraft(draft)])) };
}

export function readWorkflowRunDraft(storage: Pick<Storage, "getItem">, identity: string): WorkflowRunDraft | null {
  try {
    const store = parseStore(storage.getItem(workflowRunDraftKey));
    return Object.hasOwn(store.drafts, identity) ? store.drafts[identity] : null;
  } catch { return null; }
}

export function writeWorkflowRunDraft(storage: Pick<Storage, "getItem" | "setItem">, identity: string, draft: WorkflowRunDraft): void {
  if (!identity) throw new Error("缺少工作流运行草稿标识。");
  const parsed = parseDraft(draft);
  const store = parseStore(storage.getItem(workflowRunDraftKey));
  // localStorage.setItem is atomic: quota failures leave the previous value
  // intact. Do not clear the store or delete other drafts to make space.
  storage.setItem(workflowRunDraftKey, JSON.stringify({ version: 1, drafts: { ...store.drafts, [identity]: parsed } }));
}
