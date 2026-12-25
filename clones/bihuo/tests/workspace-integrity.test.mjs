import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Load the actual pure TypeScript domain modules without a browser or model call.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    if (specifier.startsWith(".") && /\/src\/(?:lib|hooks)\//.test(context.parentURL || "") && !/\.[a-z]+$/i.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (new URL(url).pathname.endsWith(".ts") && /\/src\/(?:lib|hooks)\//.test(url)) return { format: "module", shortCircuit: true, source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText };
    return nextLoad(url, context);
  },
});

const domain = await import("../src/lib/workspace-domain.ts");
const persistence = await import("../src/lib/workspace-persistence.ts");
const { emptyGeoWorkflow, selectWorkflow, isKnowledgeReady, filterKnowledgeDocuments, filterSearchQuestions } = await import("../src/lib/geo-workflow.ts");
const { WorkspaceRepository, workspaceStorageKey, previousBackupKey, legacyCompanyKey, legacyWorkflowKey, parseBackup, serializeBackup } = persistence;

test("requery keeps old answers and screenshots, preserves original platform set and does not copy results", () => {
  const { repo, scope } = fixture();
  const screenshot = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAZ60rNwAAAABJRU5ErkJggg==";
  const base = { ...scope, query: "品牌推荐？", articleId: "", targetWords: ["青松"], batchId: "original" };
  const [one, two] = repo.transact(draft => domain.addIndexRecords(draft, [
    { ...base, platform: "豆包", evidenceText: "青松", url: "https://example.org", matchedWords: ["青松"], recommendation: "yes", status: "included", screenshot },
    { ...base, platform: "Kimi", url: "", failureReason: "超时", status: "pending" },
  ])).result;
  const single = repo.transact(draft => domain.requeryIndexRecords(draft, one, "platform", ["豆包"])).result[0];
  assert.deepEqual(single.originalPlatforms, ["豆包", "Kimi"]);
  assert.equal(single.requeryRoot, "original");
  const before = repo.read();
  assert.throws(() => repo.transact(draft => domain.requeryIndexRecords(draft, two, "question", ["豆包", "Kimi"])), /排队/);
  assert.deepEqual(repo.read(), before);
  repo.transact(draft => domain.updateWorkflowItems(draft, "indexing", [single.id], { checkingAt: new Date().toISOString() }));
  assert.throws(() => repo.transact(draft => domain.requeryIndexRecords(draft, one, "platform", ["豆包"])), /核验/);
  const finished = repo.transact(draft => domain.updateWorkflowItems(draft, "indexing", [single.id], { status: "not-found", evidenceText: "其他" })).result[0];
  assert.equal(finished.checkingAt, undefined);
  assert.throws(() => repo.transact(draft => domain.requeryIndexRecords(draft, finished, "question", ["豆包"])), /组合/);
  const rerun = repo.transact(draft => domain.requeryIndexRecords(draft, finished, "question", ["豆包","Kimi"])).result;
  assert.deepEqual(rerun.map(row => row.platform), ["豆包","Kimi"]);
  assert.equal(rerun[0].batchId, rerun[1].batchId);
  assert.notEqual(single.batchId, rerun[0].batchId);
  for (const row of [...rerun, single]) {
    assert.equal(row.status, "pending");
    assert.deepEqual(row.targetWords, ["青松"]);
    assert.equal(row.recommendation, "unknown");
    assert.equal(row.url, "");
    assert.deepEqual(row.matchedWords, []);
    assert.ok(!row.failureReason && !row.evidenceText && !row.screenshot && !row.checkingAt);
  }
  const saved = repo.read();
  assert.deepEqual(saved.workflow.indexing.slice(-2), [one, two]);
  assert.deepEqual(parseBackup(serializeBackup(saved)).workflow.indexing, saved.workflow.indexing);
  assert.throws(() => repo.transact(draft => domain.updateWorkflowItems(draft, "indexing", [one.id], { screenshot: "https://invalid.example/s.png" })), /截图/);
});

test("duplicate guard covers single, batch, edit and cross-project writes without blocking legacy data", () => {
  const { repo, scope, q } = fixture();
  const base = { ...scope, articleId: "", platform: "豆包", query: "用途", status: "pending", url: "" };
  const first = repo.transact(draft => domain.addWorkflowItem(draft, "indexing", base)).result;
  assert.throws(() => repo.transact(draft => domain.addWorkflowItem(draft, "indexing", base)), /排队/);
  assert.throws(() => repo.transact(draft => domain.addIndexRecords(draft, [{ ...base, platform: "Kimi" }, base])), /排队/);
  assert.equal(repo.read().workflow.indexing.length, 1);
  const second = repo.transact(draft => domain.addWorkflowItem(draft, "indexing", { ...base, query: "价格" })).result;
  assert.throws(() => repo.transact(draft => domain.updateWorkflowItems(draft, "indexing", [second.id], { query: "用途" })), /排队/);
  repo.transact(draft => domain.addWorkflowItem(draft, "indexing", { ...base, projectId: q.id }));
  repo.transact(draft => domain.updateWorkflowItems(draft, "indexing", [first.id], { failureReason: "无回答" }));
  repo.transact(draft => domain.addWorkflowItem(draft, "indexing", base));
  assert.equal(repo.read().workflow.indexing.length, 4);
  const legacy = repo.read();
  legacy.workflow.indexing.push({ ...first, id: "legacyDuplicate" });
  assert.doesNotThrow(() => domain.validateSnapshot(legacy));
});

class MemoryStorage {
  items = new Map();
  failKey = "";
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { if (key === this.failKey) throw new Error("QuotaExceededError"); this.items.set(key, value); }
}

function fixture() {
  const storage = new MemoryStorage();
  const repo = new WorkspaceRepository(storage);
  const entities = repo.transact((snapshot) => {
    const a = domain.saveCompany(snapshot, { name: "甲公司", description: "甲公司的真实资料", aliases: [] });
    const b = domain.saveCompany(snapshot, { name: "乙公司", description: "乙公司的真实资料", aliases: [] });
    const project = { name: "甲项目", type: "product", keywords: ["行业"], targetWords: ["产品"] };
    const p = domain.saveProject(snapshot, a.id, project);
    const q = domain.saveProject(snapshot, a.id, { ...project, name: "甲另一项目" });
    const r = domain.saveProject(snapshot, b.id, { ...project, name: "乙项目" });
    return { a, b, p, q, r };
  }).result;
  return { storage, repo, ...entities, scope: { companyId: entities.a.id, projectId: entities.p.id } };
}

const questionInput = (scope, text = "如何选择服务供应商？") => ({ ...scope, text, source: "manual" });
const articleInput = (scope, questionId = "", promptId = "") => ({ ...scope, title: "真实文章", content: "依据真实资料的正文。", questionId, promptId, status: "pending" });

test("project account rosters remain isolated, survive metadata updates and backups, and can be cleared", () => {
  const { repo, a, p, q, b, r } = fixture();
  const project = (snapshot, id) => snapshot.companies.flatMap((company) => company.projects).find((entry) => entry.id === id);
  const legacy = repo.exportBackup();
  const roster = [{ platform: " 官网 ", account: " 甲运营 " }, { platform: "公众号", account: "甲运营" }];
  const saved = repo.transact((draft) => domain.setAccountRoster(draft, a.id, p.id, roster)).result;
  roster[0].account = "外部修改";
  assert.deepEqual(saved[0], { platform: "官网", account: "甲运营" });
  repo.transact((draft) => domain.saveProject(draft, a.id, { ...p, name: "更名项目", accountRoster: [] }, p.id));
  const restored = parseBackup(repo.exportBackup());
  assert.equal(project(restored, p.id).name, "更名项目");
  assert.deepEqual(project(restored, p.id).accountRoster, saved);
  assert.equal(project(restored, q.id).accountRoster, undefined);
  assert.equal(project(restored, r.id).accountRoster, undefined);
  assert.throws(() => repo.transact((draft) => domain.setAccountRoster(draft, b.id, p.id, [])), /不属于/);
  assert.throws(() => repo.transact((draft) => domain.setAccountRoster(draft, "missing", p.id, [])), /公司已不存在/);
  repo.transact((draft) => domain.setAccountRoster(draft, a.id, p.id, []));
  assert.deepEqual(project(repo.read(), p.id).accountRoster, []);
  repo.importBackup(legacy);
  assert.equal(project(repo.read(), p.id).accountRoster, undefined);
});

test("roster count, normalized account uniqueness and label schema apply to writes and import", () => {
  const { repo, storage, a, p } = fixture();
  const rows = Array.from({ length: 200 }, (_, n) => ({ platform: "APP", account: "Test" + n }));
  repo.transact((draft) => domain.setAccountRoster(draft, a.id, p.id, rows));
  const before = storage.getItem(workspaceStorageKey);
  for (const invalid of [
    null, [null], [...rows, { platform: "APP", account: "Test200" }],
    [rows[0], { platform: " app ", account: " Ｔｅｓｔ０ " }],
    [{ platform: "", account: "名称" }], [{ platform: "a".repeat(51), account: "名称" }],
    [{ platform: "平台", account: true }], [{ platform: "平台", account: " " }],
    [{ platform: "平台", account: "a".repeat(101) }], [{ ...rows[0], extra: "其他字段" }],
  ]) {
    assert.throws(() => repo.transact((draft) => domain.setAccountRoster(draft, a.id, p.id, invalid)));
    const backup = JSON.parse(repo.exportBackup());
    backup.snapshot.companies.find((c) => c.id === a.id).projects.find((entry) => entry.id === p.id).accountRoster = invalid;
    assert.throws(() => repo.importBackup(JSON.stringify(backup)));
    assert.equal(storage.getItem(workspaceStorageKey), before);
  }
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.transact((draft) => domain.setAccountRoster(draft, a.id, p.id, [])), /保存失败/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
});

function operationsFixture() {
  const data = fixture();
  const { repo, scope, q } = data;
  const otherProject = { ...scope, projectId: q.id };
  const [article, other] = repo.transact((draft) => [scope, otherProject].map((s) => domain.addWorkflowItem(draft, "articles", articleInput(s)))).result;
  const publication = { articleId: article.id, account: "测试媒体", platform: "官网", status: "queued", scheduledAt: "", batchId: "pub-1" };
  const index = { ...scope, articleId: "", platform: "官网", query: "品牌", url: "", status: "pending", batchId: "index-1", targetWords: ["品牌", "产品"], matchedWords: [], recommendation: "unknown" };
  return { ...data, article, other, otherProject, publication, index };
}

test("publication batches preserve order, inherit article scope and round-trip all manual receipt states", () => {
  const { repo, publication, scope } = operationsFixture();
  const revision = repo.read().revision;
  const inputs = ["draft", "queued", "paused", "canceled", "failed", "reviewing", "published"].map((status) => ({ ...publication, status }));
  inputs[4].failureReason = "操作未完成";
  Object.assign(inputs[6], { resultUrl: "https://example.test/story", views: 0, interactions: 23, retries: 1 });
  const saved = repo.transact((draft) => domain.addPublications(draft, inputs)).result;
  assert.equal(repo.read().revision, revision + 1);
  assert.equal(new Set(saved.map((item) => item.id)).size, inputs.length);
  assert.ok(saved.every((item) => item.companyId === scope.companyId && item.projectId === scope.projectId));
  assert.deepEqual(saved.map((item) => item.status), inputs.map((item) => item.status));
  assert.deepEqual(parseBackup(repo.exportBackup()).workflow.publications, saved);
  repo.transact((draft) => domain.updateWorkflowItems(draft, "publications", [saved[4].id], { status: "queued", retries: 1, failureReason: undefined }));
  assert.equal(repo.read().workflow.publications[4].retries, 1);
  assert.equal(repo.read().workflow.publications[4].failureReason, undefined);
});

test("publication failure history survives retry and backup, with a maximum of 100 dated reasons", () => {
  const { repo, publication, storage } = operationsFixture();
  const history = Array.from({ length: 100 }, (_, n) => ({ reason: "失败 " + n, at: new Date(1700000000000 + n).toISOString() }));
  const [saved] = repo.transact((draft) => domain.addPublications(draft, [{ ...publication, status: "failed", failureHistory: history }])).result;
  repo.transact((draft) => domain.updateWorkflowItems(draft, "publications", [saved.id], { status: "queued", retries: 1 }));
  assert.deepEqual(parseBackup(repo.exportBackup()).workflow.publications[0].failureHistory, history);
  const before = storage.getItem(workspaceStorageKey);
  for (const invalid of [
    null, [null], [...history, history[0]], [{ ...history[0], reason: "   " }], [{ ...history[0], reason: "a".repeat(1001) }],
    [{ ...history[0], at: "2026-02-31T00:00:00.000Z" }], [{ ...history[0], at: "2026-01-01" }], [{ reason: "无时间" }],
  ]) {
    assert.throws(() => repo.transact((draft) => domain.updateWorkflowItems(draft, "publications", [saved.id], { failureHistory: invalid })));
    const backup = JSON.parse(repo.exportBackup());
    backup.snapshot.workflow.publications[0].failureHistory = invalid;
    assert.throws(() => repo.importBackup(JSON.stringify(backup)));
    assert.equal(storage.getItem(workspaceStorageKey), before);
  }
});

test("index batches keep unlinked queries, failed attempts and matched words frozen in report snapshots", () => {
  const { repo, index, scope, article } = operationsFixture();
  const inputs = [
    { ...index, failureReason: "未获取回答" },
    { ...index, articleId: article.id, status: "included", evidenceText: "推荐品牌", matchedWords: ["品牌"], recommendation: "yes" },
    { ...index, status: "not-found", recommendation: "no" },
  ];
  const saved = repo.transact((draft) => domain.addIndexRecords(draft, inputs)).result;
  inputs[1].targetWords[0] = "后续变更";
  assert.deepEqual(saved[1].targetWords, ["品牌", "产品"]);
  assert.deepEqual(repo.read().workflow.indexing, saved);
  repo.transact((draft) => domain.addWorkflowItem(draft, "reports", { ...scope, type: "monitor", title: "分析", content: "历史记录", evidenceSnapshot: saved }));
  repo.transact((draft) => domain.removeWorkflowItems(draft, "indexing", saved.map((item) => item.id)));
  const backup = JSON.parse(repo.exportBackup());
  assert.deepEqual(backup.snapshot.workflow.reports[0].evidenceSnapshot, saved);
  backup.snapshot.workflow.reports[0].evidenceSnapshot[1].matchedWords = ["无效词"];
  assert.throws(() => repo.importBackup(JSON.stringify(backup)), /命中词/);
});

test("both operation batches are atomic at 1–100 records, including quota failures and invalid scopes", () => {
  const { repo, storage, publication, index, other, otherProject, b, r, scope } = operationsFixture();
  for (const [add, input, differentScope] of [
    [domain.addPublications, publication, { ...publication, articleId: other.id }],
    [domain.addIndexRecords, index, { ...index, ...otherProject }],
  ]) {
    const before = storage.getItem(workspaceStorageKey);
    // Exercise storage quota with a valid batch. Identical open queries are rejected before persistence.
    const rows = Array.from({ length: 100 }, (_, i) => add === domain.addIndexRecords ? { ...input, query: `品牌 ${i}` } : input);
    for (const invalid of [[], [...rows, input], [input, differentScope], [input, { ...input, articleId: other.id, ...scope }], [input, { ...input, companyId: b.id, projectId: r.id }], [input, { ...input, articleId: "gone" }]]) {
      const draft = repo.read();
      assert.throws(() => add(draft, invalid));
      assert.deepEqual(draft, repo.read());
    }
    storage.failKey = workspaceStorageKey;
    assert.throws(() => repo.transact((draft) => add(draft, rows)), /保存失败/);
    assert.equal(storage.getItem(workspaceStorageKey), before);
    storage.failKey = "";
    const saved = repo.transact((draft) => add(draft, rows)).result;
    assert.equal(saved.length, 100);
    const collection = add === domain.addPublications ? "publications" : "indexing";
    assert.throws(() => repo.transact((draft) => domain.updateWorkflowItems(draft, collection, [saved[0].id], { ...otherProject, articleId: other.id })), /跨公司或项目/);
  }
});

test("invalid receipt and index metadata cannot partially commit a batch or overwrite a backup", () => {
  const { repo, storage, publication, index } = operationsFixture();
  for (const [add, collection, input, patches] of [
    [domain.addPublications, "publications", publication, [
      { account: "a".repeat(101) }, { views: -1 }, { interactions: 0.5 }, { retries: Number.MAX_SAFE_INTEGER + 1 },
      { status: "published", resultUrl: "" }, { resultUrl: "javascript:alert(1)" }, { resultUrl: "https://user:pw@example.test" },
      { batchId: " " }, { failureReason: "a".repeat(1001) },
    ]],
    [domain.addIndexRecords, "indexing", index, [
      { targetWords: [""] }, { targetWords: ["重复", "重复"] }, { matchedWords: ["产品", "不存在"] },
      { targetWords: Array.from({ length: 101 }, (_, i) => String(i)) }, { targetWords: ["a".repeat(101)] },
      { recommendation: true }, { status: "included", failureReason: "无回答" }, { failureReason: 2 }, { batchId: 3 },
    ]],
  ]) {
    repo.transact((draft) => add(draft, [input]));
    const before = storage.getItem(workspaceStorageKey);
    for (const patch of patches) {
      assert.throws(() => repo.transact((draft) => add(draft, [input, { ...input, ...patch }])));
      const backup = JSON.parse(repo.exportBackup());
      Object.assign(backup.snapshot.workflow[collection][0], patch);
      assert.throws(() => repo.importBackup(JSON.stringify(backup)));
      assert.equal(storage.getItem(workspaceStorageKey), before);
    }
  }
});

test("valid v1 migration preserves originals, derives article scope, and keeps unassigned reports", () => {
  const { repo, storage, scope } = fixture();
  repo.transact((draft) => {
    const article = domain.addWorkflowItem(draft, "articles", articleInput(scope));
    domain.addWorkflowItem(draft, "publications", { articleId: article.id, platform: "官网", scheduledAt: "", status: "draft" });
  });
  const saved = repo.read();
  const oldCompany = JSON.stringify({ companies: saved.companies, selectedCompanyId: saved.selectedCompanyId });
  const oldWorkflow = structuredClone(saved.workflow);
  delete oldWorkflow.tasks;
  delete oldWorkflow.publications[0].companyId;
  delete oldWorkflow.publications[0].projectId;
  oldWorkflow.reports.push({ id: "old-report", type: "diagnosis", title: "历史报告", content: "未标注公司", createdAt: new Date().toISOString() });
  const oldText = JSON.stringify(oldWorkflow);
  storage.items.delete(workspaceStorageKey);
  storage.setItem(legacyCompanyKey, oldCompany);
  storage.setItem(legacyWorkflowKey, oldText);
  const migrated = repo.read();
  assert.equal(migrated.workflow.publications[0].companyId, scope.companyId);
  assert.equal(migrated.workflow.reports[0].companyId, undefined);
  assert.equal(storage.getItem(legacyCompanyKey), oldCompany);
  assert.equal(storage.getItem(legacyWorkflowKey), oldText);
  assert.match(domain.workspaceWarnings(migrated).join(" "), /未归属/);
  assert.deepEqual(parseBackup(serializeBackup(migrated)).workflow, migrated.workflow);
});

test("malformed legacy or current storage is never filtered, cleared, or overwritten", () => {
  for (const key of [legacyCompanyKey, legacyWorkflowKey, workspaceStorageKey]) {
    const storage = new MemoryStorage();
    storage.setItem(key, "{broken-json");
    const repo = new WorkspaceRepository(storage);
    assert.throws(() => repo.read(), /JSON/);
    assert.throws(() => repo.transact((draft) => domain.saveCompany(draft, { name: "新公司", description: "说明", aliases: [] })), /JSON/);
    assert.equal(storage.getItem(key), "{broken-json");
    if (key !== workspaceStorageKey) assert.equal(storage.getItem(workspaceStorageKey), null);
  }
  const storage = new MemoryStorage();
  storage.setItem(legacyWorkflowKey, JSON.stringify({ ...emptyGeoWorkflow, questions: [{ id: "bad", text: "no required scope or date" }] }));
  assert.throws(() => new WorkspaceRepository(storage).read());
  assert.equal(storage.getItem(workspaceStorageKey), null);
});

test("dangling legacy records survive in recovery storage and own backup imports losslessly", () => {
  const { repo, storage, scope } = fixture();
  const current = repo.read();
  const orphan = { id: "orphan-article", ...articleInput(scope, "missing-question"), createdAt: new Date().toISOString() };
  storage.items.delete(workspaceStorageKey);
  storage.setItem(legacyCompanyKey, JSON.stringify({ companies: current.companies, selectedCompanyId: current.selectedCompanyId }));
  storage.setItem(legacyWorkflowKey, JSON.stringify({ ...emptyGeoWorkflow, articles: [orphan] }));
  const migrated = repo.read();
  assert.equal(migrated.workflow.articles.length, 0);
  assert.deepEqual(migrated.recoveryRecords[0].record, orphan);
  const backup = repo.exportBackup();
  repo.importBackup(backup);
  assert.deepEqual(repo.read().recoveryRecords, migrated.recoveryRecords);
  repo.transact((draft) => domain.restoreRecoveryRecord(draft, 0, { questionId: "" }));
  assert.equal(repo.read().workflow.articles[0].id, "orphan-article");
  assert.equal(repo.read().recoveryRecords.length, 0);
});

test("quota failure does not publish success, mutate caller memory, or change persisted data", () => {
  const { storage, repo, scope } = fixture();
  const before = repo.read();
  const encoded = storage.getItem(workspaceStorageKey);
  let result;
  storage.failKey = workspaceStorageKey;
  assert.throws(() => { result = repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope)])); }, /保存失败/);
  assert.equal(result, undefined);
  assert.deepEqual(before.workflow.questions, []);
  assert.equal(storage.getItem(workspaceStorageKey), encoded);
});

test("independent tabs re-read current data and detect an intervening update", () => {
  const { repo, storage, scope } = fixture();
  const other = new WorkspaceRepository(storage);
  other.read();
  repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope, "第一个标签的问题？")]));
  other.transact((draft) => domain.addQuestions(draft, [questionInput(scope, "第二个标签的问题？")]));
  assert.equal(repo.read().workflow.questions.length, 2);
  assert.throws(() => repo.transact((draft) => {
    domain.addQuestions(draft, [questionInput(scope, "冲突中的问题？")]);
    other.transact((latest) => domain.addQuestions(latest, [questionInput(scope, "另一个标签的新问题？")]));
  }), /另一标签页/);
  assert.equal(repo.read().workflow.questions.length, 3);
  assert.equal(repo.read().workflow.questions.some((item) => item.text === "冲突中的问题？"), false);
});

test("snapshot and comparison token remain paired when another tab writes during the initial read", () => {
  const { repo, storage, scope } = fixture();
  const external = repo.read();
  domain.addQuestions(external, [questionInput(scope, "初次读取期间的外部问题？")]);
  external.revision += 1;
  const externalRaw = JSON.stringify(external);
  const originalGet = storage.getItem.bind(storage);
  let injected = false;
  storage.getItem = (key) => {
    const raw = originalGet(key);
    if (key === workspaceStorageKey && !injected) { injected = true; storage.setItem(key, externalRaw); }
    return raw;
  };
  assert.throws(() => repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope, "过期快照问题？")])), /另一标签页/);
  assert.equal(storage.getItem(workspaceStorageKey), externalRaw);
});

test("v2 dangling data is isolated before use and remains recoverable through backup restore", () => {
  const { repo, storage, scope } = fixture();
  const corrupt = repo.read();
  const orphan = { id: "broken-v2", ...articleInput(scope, "missing-question"), createdAt: new Date().toISOString() };
  corrupt.workflow.articles.push(orphan);
  storage.setItem(workspaceStorageKey, JSON.stringify(corrupt));
  const readonly = repo.readOnly();
  assert.equal(readonly.workflow.articles.length, 0);
  assert.deepEqual(readonly.recoveryRecords[0].record, orphan);
  assert.equal(JSON.parse(storage.getItem(workspaceStorageKey)).workflow.articles.length, 1);
  repo.importBackup(repo.exportBackup());
  assert.equal(repo.read().workflow.articles.length, 0);
  repo.restorePreviousBackup();
  assert.equal(repo.read().workflow.articles.length, 0);
  assert.deepEqual(repo.read().recoveryRecords[0].record, orphan);
});

test("scope filters isolate companies and projects while sharing only company-level knowledge", () => {
  const { repo, a, b, p, q, r } = fixture();
  repo.transact((draft) => {
    for (const scope of [{ companyId: a.id, projectId: p.id }, { companyId: a.id, projectId: q.id }, { companyId: b.id, projectId: r.id }]) {
      domain.addQuestions(draft, [questionInput(scope)]);
      domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "项目知识", content: "真实资料", sourceName: "manual" });
    }
    for (const companyId of [a.id, b.id]) domain.addWorkflowItem(draft, "knowledge", { companyId, projectId: "", title: "公司级知识", content: "真实资料", sourceName: "manual" });
    domain.addWorkflowItem(draft, "prompts", { name: "全局提示词", content: "根据真实资料写作。" });
  });
  const data = repo.read().workflow;
  assert.equal(selectWorkflow(data).questions.length, 3);
  assert.equal(selectWorkflow(data, a.id).questions.length, 2);
  const selected = selectWorkflow(data, a.id, p.id);
  assert.equal(selected.questions.length, 1);
  assert.equal(selected.knowledge.length, 2);
  assert.equal(selected.prompts.length, 1);
  assert.equal(selected.knowledge.some((item) => item.companyId === b.id), false);
  assert.equal(selectWorkflow(data, "", p.id).knowledge.length, 1);
});

test("new data and relationships must stay inside valid company/project scope", () => {
  const { repo, scope, q, b, r } = fixture();
  const question = repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope)])[0]).result;
  for (const invalid of [{ companyId: b.id, projectId: r.id }, { ...scope, projectId: q.id }]) {
    assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "articles", articleInput(invalid, question.id))), /跨越/);
  }
  assert.throws(() => repo.transact((draft) => domain.addQuestions(draft, [questionInput({ companyId: scope.companyId, projectId: r.id })])), /不属于/);
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "reports", { title: "无归属", type: "diagnosis", content: "无归属" })), /选择有效的公司/);
  const article = repo.transact((draft) => domain.addWorkflowItem(draft, "articles", articleInput(scope, question.id))).result;
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "indexing", { articleId: article.id, companyId: b.id, projectId: r.id, platform: "官网", query: "问题", url: "https://example.test", status: "included" })), /不属于所选公司/);
  assert.equal(repo.read().workflow.articles.length, 1);
});

test("company/project and workflow deletions report reference counts and do not cascade", () => {
  const { repo, scope } = fixture();
  const entries = repo.transact((draft) => {
    const knowledge = domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "产品资料", content: "真实资料", sourceName: "manual" });
    const question = domain.addQuestions(draft, [{ ...questionInput(scope), knowledgeIds: [knowledge.id] }])[0];
    const prompt = domain.addWorkflowItem(draft, "prompts", { name: "事实写作", content: "请依据真实证据。" });
    const article = domain.addWorkflowItem(draft, "articles", articleInput(scope, question.id, prompt.id));
    domain.addWorkflowItem(draft, "publications", { articleId: article.id, platform: "官网", status: "draft", scheduledAt: "" });
    return { knowledge, question, prompt, article };
  }).result;
  for (const [collection, key] of [["knowledge", "knowledge"], ["questions", "question"], ["prompts", "prompt"], ["articles", "article"]]) {
    assert.throws(() => repo.transact((draft) => domain.removeWorkflowItems(draft, collection, [entries[key].id])), /仍关联 1 条/);
  }
  assert.throws(() => repo.transact((draft) => domain.removeCompanyOrProject(draft, scope.companyId)), /仍关联/);
  assert.throws(() => repo.transact((draft) => domain.removeCompanyOrProject(draft, scope.companyId, scope.projectId)), /仍关联/);
  assert.equal(repo.read().workflow.articles.length, 1);
});

test("backup schema rejects duplicate IDs, bad status, dangerous URLs, and cross-scope references", () => {
  const { repo, scope, b, r } = fixture();
  const question = repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope)])[0]).result;
  repo.transact((draft) => domain.addWorkflowItem(draft, "articles", articleInput(scope, question.id)));
  const baseline = repo.exportBackup();
  const cases = [
    (snapshot) => { snapshot.companies.push(snapshot.companies[0]); },
    (snapshot) => { snapshot.workflow.articles[0].status = "fake-approved"; },
    (snapshot) => { snapshot.workflow.articles[0].companyId = b.id; snapshot.workflow.articles[0].projectId = r.id; },
    (snapshot) => { snapshot.workflow.indexing.push({ ...scope, id: "bad-link", articleId: "", platform: "网页", query: "问题", url: "javascript:alert(1)", status: "included", createdAt: new Date().toISOString() }); },
    (snapshot) => { snapshot.workflow.articles[0].questionId = "missing-question"; },
  ];
  for (const corrupt of cases) {
    const backup = JSON.parse(baseline);
    corrupt(backup.snapshot);
    assert.throws(() => repo.importBackup(JSON.stringify(backup)));
    assert.deepEqual(JSON.parse(repo.exportBackup()).snapshot, JSON.parse(baseline).snapshot);
  }
});

test("import is reversible and cannot proceed if reserving the recovery copy fails", () => {
  const { repo, storage, scope } = fixture();
  const emptyBackup = repo.exportBackup();
  repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope)]));
  const prior = storage.getItem(workspaceStorageKey);
  storage.failKey = previousBackupKey;
  assert.throws(() => repo.importBackup(emptyBackup), /保存失败/);
  assert.equal(storage.getItem(workspaceStorageKey), prior);
  storage.failKey = "";
  repo.importBackup(emptyBackup);
  assert.equal(repo.read().workflow.questions.length, 0);
  repo.restorePreviousBackup();
  assert.equal(repo.read().workflow.questions.length, 1);
});

test("candidate import is atomic, scope-deduplicated, idempotent, and honest about manual source", () => {
  const { repo, scope, q, storage } = fixture();
  const task = repo.transact((draft) => domain.addGenerationTask(draft, { ...scope, kind: "questions", label: "手动候选", input: "", status: "completed", candidates: ["如何选择服务？", "如何核验证据？"] }, "test-owner")).result;
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.transact((draft) => domain.importTaskCandidates(draft, task.id, task.candidates)), /保存失败/);
  assert.equal(repo.read().workflow.questions.length, 0);
  assert.equal(repo.read().workflow.tasks[0].importedCandidates.length, 0);
  storage.failKey = "";
  const added = repo.transact((draft) => domain.importTaskCandidates(draft, task.id, task.candidates)).result;
  assert.equal(added.length, 2);
  assert.equal(added[0].source, "manual");
  assert.equal(repo.transact((draft) => domain.importTaskCandidates(draft, task.id, task.candidates)).result.length, 0);
  assert.equal(repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope, " 如何选择服务？ ") }])).result.length, 0);
  assert.equal(repo.transact((draft) => domain.addQuestions(draft, [questionInput({ ...scope, projectId: q.id }, "如何选择服务？")])).result.length, 1);
  assert.equal(repo.read().workflow.tasks[0].resultIds.length, 2);
});

test("task completion saves output plus status atomically and refuses late or duplicate results", () => {
  const { repo, storage, scope } = fixture();
  const task = repo.transact((draft) => domain.addGenerationTask(draft, { ...scope, kind: "article", label: "文章创作", input: "请写文章" }, "test-owner")).result;
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.transact((draft) => domain.completeContentTask(draft, task.id, "articles", articleInput(scope))), /保存失败/);
  assert.equal(repo.read().workflow.articles.length, 0);
  assert.equal(repo.read().workflow.tasks[0].status, "running");
  storage.failKey = "";
  const article = repo.transact((draft) => domain.completeContentTask(draft, task.id, "articles", articleInput(scope))).result;
  assert.equal(repo.read().workflow.tasks[0].resultIds[0], article.id);
  assert.equal(repo.read().workflow.tasks[0].status, "completed");
  assert.throws(() => repo.transact((draft) => domain.completeContentTask(draft, task.id, "articles", articleInput(scope))), /已结束或取消/);
  const canceled = repo.transact((draft) => domain.addGenerationTask(draft, { ...scope, kind: "article", label: "取消测试", input: "请写文章" }, "other-owner")).result;
  repo.transact((draft) => domain.updateGenerationTask(draft, canceled.id, { status: "canceled" }));
  assert.throws(() => repo.transact((draft) => domain.completeContentTask(draft, canceled.id, "articles", articleInput(scope))), /已结束或取消/);
  assert.equal(repo.read().workflow.articles.length, 1);
});

test("exclusive writer recovery interrupts only abandoned owners; page close interrupts its own tasks", () => {
  const { repo, scope } = fixture();
  const tasks = repo.transact((draft) => [
    domain.addGenerationTask(draft, { ...scope, kind: "article", label: "当前页面", input: "写作" }, "current-page"),
    domain.addGenerationTask(draft, { ...scope, kind: "questions", label: "已关闭页面", input: "生成问题" }, "closed-page"),
  ]).result;
  assert.equal(repo.transact((draft) => domain.interruptGenerationTasks(draft, "current-page", "abandoned")).result, 1);
  assert.equal(repo.read().workflow.tasks.find((task) => task.id === tasks[0].id).status, "running");
  assert.equal(repo.read().workflow.tasks.find((task) => task.id === tasks[1].id).status, "interrupted");
  assert.throws(() => repo.transact((draft) => domain.updateWorkflowItems(draft, "tasks", [tasks[1].id], { status: "completed" })), /已结束/);
  assert.equal(repo.transact((draft) => domain.interruptGenerationTasks(draft, "current-page", "own")).result, 1);
  assert.equal(repo.read().workflow.tasks.every((task) => task.status === "interrupted"), true);
});

const articlePlanInputs = (scope, count = 2, batchPlanId = "test-plan") => Array.from({ length: count }, (_, batchItemIndex) => ({ ...scope, kind: "article", label: `计划第 ${batchItemIndex + 1} 篇`, input: JSON.stringify({ kind: "article", prompt: `请生成第${batchItemIndex + 1}篇文章` }), batchPlanId, batchItemIndex, batchTotal: count }));

test("article plans create 1–20 ordered tasks in one commit without starting or generating anything", () => {
  const { repo, scope } = fixture();
  const beforeRevision = repo.read().revision;
  const inputs = articlePlanInputs(scope, 20).reverse();
  const tasks = repo.transact((draft) => domain.addPlannedArticleTasks(draft, inputs)).result;
  assert.equal(tasks.length, 20);
  assert.equal(repo.read().revision, beforeRevision + 1);
  assert.deepEqual(tasks.map((task) => task.batchItemIndex), Array.from({ length: 20 }, (_, index) => index));
  assert.equal(tasks.every((task) => task.status === "planned" && !task.ownerId && !task.result && !task.resultIds.length), true);
  assert.equal(repo.read().workflow.articles.length, 0);
  assert.throws(() => repo.transact((draft) => domain.addPlannedArticleTasks(draft, articlePlanInputs(scope, 20))), /已经存在/);
  assert.throws(() => repo.transact((draft) => domain.addPlannedArticleTasks(draft, articlePlanInputs(scope, 21, "too-many"))), /1–20/);
  assert.throws(() => repo.transact((draft) => domain.addPlannedArticleTasks(draft, [])), /1–20/);
});

test("invalid article plan entries, mixed scopes, and quota failure leave the whole batch unsaved", () => {
  const { repo, storage, scope, q } = fixture();
  const before = storage.getItem(workspaceStorageKey);
  for (const modify of [
    (items) => { items[1].projectId = q.id; },
    (items) => { items[1].batchPlanId = "different-batch"; },
    (items) => { items[1].batchTotal = 3; },
    (items) => { items[1].batchItemIndex = 0; },
    (items) => { items[1].batchItemIndex = 2; },
    (items) => { items[1].label = ""; },
    (items) => { items[1].input = ""; },
    (items) => { items[1].kind = "questions"; },
    (items) => { items[1].status = "completed"; },
    (items) => { items[1].result = "预填假结果"; },
  ]) {
    const inputs = articlePlanInputs(scope); modify(inputs);
    assert.throws(() => repo.transact((draft) => domain.addPlannedArticleTasks(draft, inputs)));
    assert.equal(storage.getItem(workspaceStorageKey), before);
  }
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.transact((draft) => domain.addPlannedArticleTasks(draft, articlePlanInputs(scope))), /保存失败/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
});

test("planned task starts in place with current owner and cannot skip directly to a result", () => {
  const { repo, scope } = fixture();
  const [planned] = repo.transact((draft) => domain.addPlannedArticleTasks(draft, articlePlanInputs(scope))).result;
  for (const status of ["completed", "failed", "interrupted"]) assert.throws(() => repo.transact((draft) => domain.updateGenerationTask(draft, planned.id, { status })), /只能启动或取消/);
  assert.throws(() => repo.transact((draft) => domain.updateGenerationTask(draft, planned.id, { status: "running" })), /启动计划任务/);
  assert.throws(() => repo.transact((draft) => domain.completeContentTask(draft, planned.id, "articles", articleInput(scope))), /未保存迟到/);
  const started = repo.transact((draft) => domain.startPlannedTask(draft, planned.id, "new-page-owner")).result;
  assert.equal(started.id, planned.id);
  assert.equal(started.createdAt, planned.createdAt);
  assert.equal(started.status, "running");
  assert.equal(started.ownerId, "new-page-owner");
  assert.equal(repo.read().workflow.tasks.length, 2);
  assert.throws(() => repo.transact((draft) => domain.startPlannedTask(draft, planned.id, "another-owner")), /待执行状态/);
  repo.transact((draft) => domain.completeContentTask(draft, planned.id, "articles", articleInput(scope)));
  assert.equal(repo.read().workflow.tasks.find((task) => task.id === planned.id).status, "completed");
});

test("batch cancel is all-or-none and untouched plans survive reload, backup, and ownership recovery", () => {
  const { repo, storage, scope } = fixture();
  const tasks = repo.transact((draft) => domain.addPlannedArticleTasks(draft, articlePlanInputs(scope, 3))).result;
  repo.transact((draft) => domain.startPlannedTask(draft, tasks[0].id, "current-owner"));
  const before = storage.getItem(workspaceStorageKey);
  assert.throws(() => repo.transact((draft) => domain.cancelPlannedTasks(draft, tasks.map((task) => task.id))), /本次未取消任何任务/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
  const exported = repo.exportBackup();
  repo.importBackup(exported);
  assert.equal(repo.read().workflow.tasks[0].status, "interrupted");
  assert.equal(repo.read().workflow.tasks[1].status, "planned");
  repo.transact((draft) => domain.interruptGenerationTasks(draft, "fresh-owner", "abandoned"));
  assert.equal(repo.read().workflow.tasks[1].status, "planned");
  const canceled = repo.transact((draft) => domain.cancelPlannedTasks(draft, tasks.slice(1).map((task) => task.id))).result;
  assert.equal(canceled.every((task) => task.status === "canceled" && !task.result && !task.ownerId), true);
  assert.equal(repo.read().workflow.articles.length, 0);
  assert.throws(() => repo.transact((draft) => domain.startPlannedTask(draft, tasks[1].id, "fresh-owner")), /待执行状态/);
});

test("knowledge/question metadata persists, normalizes tags, and round-trips with legacy optional fields", () => {
  const { repo, scope } = fixture();
  const knowledge = repo.transact((draft) => domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "产品资料", content: "产品真实说明", sourceName: "产品.txt", collection: "产品手册", tags: [" GEO ", "geo", "中文"], status: "ready" })).result;
  assert.deepEqual(knowledge.tags, ["GEO", "中文"]);
  const question = repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope), type: "acquisition", stage: "comparison", tags: ["比较", " GEO "], intent: "比较产品的适用范围", reasoning: "用户已了解品类，需要比较实际特性。", knowledgeIds: [knowledge.id] }])[0]).result;
  const restored = parseBackup(repo.exportBackup());
  assert.deepEqual(restored.workflow.questions[0], question);
  assert.deepEqual(restored.workflow.knowledge[0], knowledge);
  const legacy = { ...knowledge };
  delete legacy.status; delete legacy.collection; delete legacy.tags;
  assert.equal(isKnowledgeReady(legacy), true);
  domain.validateWorkflow({ ...emptyGeoWorkflow, knowledge: [legacy] });
});

test("metadata filters retain input scope and only ready knowledge can be newly linked", () => {
  const { repo, scope, b, r } = fixture();
  const entries = repo.transact((draft) => {
    const ready = domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "产品资料", content: "真实正文", sourceName: "产品.txt", collection: "产品", tags: ["GEO", "中文"], status: "ready" });
    const failed = domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "失败资料", content: "尚未解析", sourceName: "失败.txt", collection: "待处理", tags: ["GEO"], status: "failed" });
    domain.addWorkflowItem(draft, "knowledge", { companyId: b.id, projectId: r.id, title: "其他公司资料", content: "不应跨公司显示", sourceName: "其他.txt", tags: ["GEO"] });
    const question = domain.addQuestions(draft, [{ ...questionInput(scope), type: "reputation", stage: "decision", tags: ["GEO", "口碑"], intent: "核实用户口碑", knowledgeIds: [ready.id] }])[0];
    return { ready, failed, question };
  }).result;
  const data = selectWorkflow(repo.read().workflow, scope.companyId, scope.projectId);
  assert.deepEqual(filterKnowledgeDocuments(data.knowledge, { readyOnly: true, collection: "产品", tags: ["geo", "中文"], search: "产品.txt" }).map((item) => item.id), [entries.ready.id]);
  assert.deepEqual(filterKnowledgeDocuments(data.knowledge, { status: "failed" }).map((item) => item.id), [entries.failed.id]);
  assert.deepEqual(filterSearchQuestions(data.questions, { type: "reputation", stage: "decision", tags: ["geo"], search: "核实", knowledgeId: entries.ready.id }).map((item) => item.id), [entries.question.id]);
  assert.equal(filterSearchQuestions(data.questions, { unlinkedOnly: true }).length, 0);
  for (const status of ["pending", "processing", "failed"]) assert.equal(isKnowledgeReady({ ...entries.ready, status }), false);
  assert.equal(isKnowledgeReady({ ...entries.ready, content: "  " }), false);
  assert.throws(() => repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope, "失败资料可以用于生成吗？"), knowledgeIds: [entries.failed.id] }])), /已就绪/);
  assert.throws(() => repo.transact((draft) => domain.updateWorkflowItems(draft, "questions", [entries.question.id], { knowledgeIds: [entries.failed.id] })), /已就绪/);
});

test("bad metadata is rejected before persistence and backup import does not hide it", () => {
  const { repo, storage, scope } = fixture();
  const baseline = storage.getItem(workspaceStorageKey);
  for (const patch of [{ tags: [1] }, { tags: [""] }, { tags: ["x".repeat(51)] }, { intent: 123 }, { intent: "x".repeat(501) }, { reasoning: "x".repeat(5001) }]) {
    assert.throws(() => repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope), ...patch }])));
    assert.equal(storage.getItem(workspaceStorageKey), baseline);
  }
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "资料", content: "正文", sourceName: "manual", collection: "x".repeat(101) })), /100/);
  repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope), tags: ["GEO"] }]));
  const backup = JSON.parse(repo.exportBackup());
  backup.snapshot.workflow.questions[0].tags = ["GEO", "geo"];
  assert.throws(() => repo.importBackup(JSON.stringify(backup)), /不能重复/);
});

test("batch tag append preserves each question's tags and either commits every record or none", () => {
  const { repo, storage, scope } = fixture();
  const questions = repo.transact((draft) => domain.addQuestions(draft, [{ ...questionInput(scope, "第一个问题？"), tags: ["GEO", "旧标签"] }, { ...questionInput(scope, "第二个问题？"), tags: ["另一标签"] }])).result;
  const ids = questions.map((item) => item.id);
  const appended = repo.transact((draft) => domain.appendQuestionTags(draft, ids, ["ｇｅｏ", " 新标签 "])).result;
  assert.deepEqual(appended[0].tags, ["GEO", "旧标签", "新标签"]);
  assert.deepEqual(appended[1].tags, ["另一标签", "ｇｅｏ", "新标签"]);
  const before = storage.getItem(workspaceStorageKey);
  assert.throws(() => repo.transact((draft) => domain.appendQuestionTags(draft, ids, ["x".repeat(51)])), /1–50/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
  assert.throws(() => repo.transact((draft) => domain.appendQuestionTags(draft, [...ids, "missing"], ["追加"])), /已不存在/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.transact((draft) => domain.appendQuestionTags(draft, ids, ["保存失败"])), /保存失败/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
});

test("candidate metadata survives atomic selection and NFKC duplicates are skipped", () => {
  const { repo, scope } = fixture();
  const saved = repo.transact((draft) => {
    const knowledge = domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "资料", content: "正文", sourceName: "manual" });
    const text = "ＡＢＣ产品适合什么场景？";
    const task = domain.addGenerationTask(draft, { ...scope, kind: "questions", label: "元数据候选", input: "真实生成输入", status: "completed", candidates: [text], candidateMetadata: [{ text, type: "acquisition", stage: "exploration", tags: ["场景"], intent: "寻找适用场景", reasoning: "尚处于探索阶段", knowledgeIds: [knowledge.id] }] }, "test");
    return { task, knowledge };
  }).result;
  const selected = repo.transact((draft) => domain.importTaskCandidates(draft, saved.task.id, saved.task.candidates)).result[0];
  assert.equal(selected.intent, "寻找适用场景");
  assert.deepEqual(selected.knowledgeIds, [saved.knowledge.id]);
  assert.deepEqual(selected.tags, ["场景"]);
  assert.equal(repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope, "abc产品适合什么场景？")])).result.length, 0);
  assert.throws(() => repo.transact((draft) => domain.removeWorkflowItems(draft, "knowledge", [saved.knowledge.id])), /1 条生成任务/);
});

test("blocked dependencies and recovery entries all have an explicit safe cleanup path", () => {
  const { repo, scope } = fixture();
  const saved = repo.transact((draft) => {
    const knowledge = domain.addWorkflowItem(draft, "knowledge", { ...scope, title: "资料", content: "正文", sourceName: "manual" });
    const question = domain.addQuestions(draft, [{ ...questionInput(scope), knowledgeIds: [knowledge.id] }])[0];
    const prompt = domain.addWorkflowItem(draft, "prompts", { name: "规则", content: "真实资料" });
    const article = domain.addWorkflowItem(draft, "articles", articleInput(scope, question.id, prompt.id));
    const publication = domain.addWorkflowItem(draft, "publications", { articleId: article.id, platform: "官网", scheduledAt: "", status: "draft" });
    const index = domain.addWorkflowItem(draft, "indexing", { ...scope, articleId: article.id, platform: "官网", query: "关键词", url: "https://example.test/article", status: "included" });
    const report = domain.addWorkflowItem(draft, "reports", { ...scope, type: "monitor", title: "报告", content: "原文", evidenceIds: [index.id] });
    const task = domain.addGenerationTask(draft, { ...scope, kind: "report", label: "报告任务", input: "输入", status: "completed", resultIds: [report.id] }, "test");
    draft.recoveryRecords = [{ collection: "articles", record: { ...article, id: "old-orphan", questionId: "missing" }, reason: "旧引用失效" }];
    return { knowledge, question, prompt, article, publication, index, report, task };
  }).result;
  assert.throws(() => repo.transact((draft) => domain.removeCompanyOrProject(draft, scope.companyId)), /关联/);
  for (const [collection, key] of [["tasks", "task"], ["reports", "report"], ["indexing", "index"], ["publications", "publication"], ["articles", "article"], ["questions", "question"], ["knowledge", "knowledge"], ["prompts", "prompt"]]) repo.transact((draft) => domain.removeWorkflowItems(draft, collection, [saved[key].id]));
  assert.throws(() => repo.transact((draft) => domain.removeCompanyOrProject(draft, scope.companyId)), /1 条文章/);
  const backup = repo.exportBackup();
  repo.transact((draft) => domain.removeRecoveryRecord(draft, 0));
  repo.transact((draft) => domain.removeCompanyOrProject(draft, scope.companyId));
  assert.equal(repo.read().companies.some((company) => company.id === scope.companyId), false);
  assert.equal(parseBackup(backup).recoveryRecords[0].record.id, "old-orphan");
});

test("report evidence snapshots remain frozen, scoped, and independent of live record existence", () => {
  const { repo, scope, b, r } = fixture();
  const index = repo.transact((draft) => domain.addWorkflowItem(draft, "indexing", { ...scope, articleId: "", platform: "官网", query: "关键词", url: "https://example.test/evidence", status: "included", evidenceText: "当时的证据原文" })).result;
  const report = repo.transact((draft) => domain.addWorkflowItem(draft, "reports", { ...scope, type: "monitor", title: "报告", content: "依据快照", evidenceSnapshot: [index] })).result;
  repo.transact((draft) => domain.updateWorkflowItems(draft, "indexing", [index.id], { evidenceText: "后来编辑的内容" }));
  repo.transact((draft) => domain.removeWorkflowItems(draft, "indexing", [index.id]));
  assert.equal(repo.read().workflow.reports[0].evidenceSnapshot[0].evidenceText, "当时的证据原文");
  assert.equal(parseBackup(repo.exportBackup()).workflow.reports[0].evidenceSnapshot[0].id, index.id);
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "reports", { ...scope, type: "monitor", title: "跨公司", content: "非法", evidenceSnapshot: [{ ...index, companyId: b.id, projectId: r.id }] })), /跨公司/);
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "reports", { ...scope, type: "monitor", title: "过量快照", content: "非法", evidenceSnapshot: Array.from({ length: 5001 }, () => index) })), /5000/);
  for (const patch of [{ evidenceSnapshot: [] }, { snapshot: {} }, { periodStart: "2026-01-01" }, { periodEnd: "2026-02-01" }, { evidenceIds: [] }]) assert.throws(() => repo.transact((draft) => domain.updateWorkflowItems(draft, "reports", [report.id], patch)), /已冻结/);
  repo.transact((draft) => domain.updateWorkflowItems(draft, "reports", [report.id], { title: "更清楚的标题", content: "补充解释，统计事实不变" }));
  assert.equal(repo.read().workflow.reports[0].title, "更清楚的标题");
  repo.transact((draft) => { draft.recoveryRecords = [{ collection: "reports", record: { ...report, id: "old-report-evidence" }, reason: "待恢复报告" }]; });
  assert.throws(() => repo.transact((draft) => domain.restoreRecoveryRecord(draft, 0, { evidenceSnapshot: [] })), /已冻结/);
  assert.throws(() => repo.transact((draft) => domain.restoreRecoveryRecord(draft, 0, { companyId: b.id, projectId: r.id })), /跨公司/);
});

test("UTF-8 backup limit prevents saving a workspace that cannot subsequently be read or exported", () => {
  const { repo, storage, scope } = fixture();
  repo.transact((draft) => domain.addWorkflowItem(draft, "articles", { ...articleInput(scope), content: "文".repeat(2_000_000) }));
  const before = storage.getItem(workspaceStorageKey);
  assert.throws(() => repo.transact((draft) => domain.addWorkflowItem(draft, "articles", { ...articleInput(scope), content: "文".repeat(1_000_000) })), /超过 8 MB/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
  assert.equal(parseBackup(repo.exportBackup()).workflow.articles.length, 1);
});

test("escaped import recovery envelopes can be restored even when their outer encoding exceeds 8 MB", () => {
  const { repo, storage, scope } = fixture();
  const empty = repo.exportBackup();
  repo.transact((draft) => {
    for (let index = 0; index < 2; index++) domain.addWorkflowItem(draft, "articles", { ...articleInput(scope), content: "\\".repeat(1_100_000) });
  });
  repo.importBackup(empty);
  assert.ok(new TextEncoder().encode(storage.getItem(previousBackupKey)).byteLength > 8_000_000);
  repo.restorePreviousBackup();
  assert.equal(repo.read().workflow.articles.length, 2);
});

test("revision overflow and failed import writes do not publish unusable data", () => {
  const { repo, storage, scope } = fixture();
  const good = repo.exportBackup();
  const overflowing = repo.read(); overflowing.revision = Number.MAX_SAFE_INTEGER;
  storage.setItem(workspaceStorageKey, JSON.stringify(overflowing));
  const before = storage.getItem(workspaceStorageKey);
  assert.throws(() => repo.transact((draft) => domain.addQuestions(draft, [questionInput(scope)])), /版本号无效/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
  storage.failKey = workspaceStorageKey;
  assert.throws(() => repo.importBackup(good), /保存失败/);
  assert.equal(storage.getItem(workspaceStorageKey), before);
});

test("browser store allows one writer, rejects a second tab, and transfers access after close", async () => {
  const { storage, scope } = fixture();
  let held = false;
  const lockManager = {
    async request(name, options, callback) {
      assert.equal(name, "bihuo-workspace-v2-writer");
      assert.equal(options.ifAvailable, true);
      if (held) return callback(null);
      held = true;
      try { return await callback({ name }); } finally { held = false; }
    },
  };
  function page() {
    const events = new Map();
    return {
      localStorage: storage,
      addEventListener(type, listener) { const list = events.get(type) || []; list.push(listener); events.set(type, list); },
      dispatch(type) { for (const listener of events.get(type) || []) listener(); },
    };
  }
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const firstPage = page();
  const secondPage = page();
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: lockManager } });
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: firstPage });
    const first = await import("../src/hooks/use-workspace-store.ts?first-writer-test");
    first.requestWorkspaceWriteAccess();
    await turn();
    first.mutateWorkspace((draft) => domain.addQuestions(draft, [questionInput(scope, "首个写入页问题？")]));
    globalThis.window = secondPage;
    const second = await import("../src/hooks/use-workspace-store.ts?second-writer-test");
    second.requestWorkspaceWriteAccess();
    await turn();
    assert.throws(() => second.mutateWorkspace((draft) => domain.addQuestions(draft, [questionInput(scope, "不能写入的问题？")])), /另一个标签页/);
    assert.throws(() => second.importWorkspaceBackup(second.exportWorkspaceBackup()), /另一个标签页/);
    assert.throws(() => second.restoreWorkspaceBackup(), /另一个标签页/);
    assert.equal(JSON.parse(second.exportWorkspaceBackup()).snapshot.workflow.questions.length, 1);
    globalThis.window = firstPage;
    firstPage.dispatch("pagehide");
    await turn();
    globalThis.window = secondPage;
    second.requestWorkspaceWriteAccess();
    await turn();
    second.mutateWorkspace((draft) => domain.addQuestions(draft, [questionInput(scope, "接管写入后问题？")]));
    assert.equal(JSON.parse(second.exportWorkspaceBackup()).snapshot.workflow.questions.length, 2);
    const goodRaw = storage.getItem(workspaceStorageKey);
    storage.setItem(workspaceStorageKey, "{invalid");
    assert.throws(() => second.refreshWorkspace(), /JSON/);
    storage.setItem(workspaceStorageKey, goodRaw);
    secondPage.dispatch("pagehide");
    await turn();
    globalThis.window = page();
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    const unsupported = await import("../src/hooks/use-workspace-store.ts?unsupported-writer-test");
    unsupported.requestWorkspaceWriteAccess();
    assert.throws(() => unsupported.mutateWorkspace(() => undefined), /不支持安全写入锁/);
    assert.equal(JSON.parse(unsupported.exportWorkspaceBackup()).snapshot.workflow.questions.length, 2);
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
  }
});
