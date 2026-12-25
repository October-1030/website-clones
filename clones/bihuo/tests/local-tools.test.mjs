import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assistantSnapshot, snapshotSchema } from "../src/lib/assistant-snapshot.ts";

const server = fileURLToPath(new URL("../scripts/geo-mcp.mjs", import.meta.url));
const names = ["geo_accounts", "geo_indexing", "geo_overview", "geo_publications"];
const privateText = "PRIVATE_FIXTURE_ONLY";
const createdAt = "2026-10-10T10:10:10.000Z";

function fixture() {
  const accounts = [
    { platform: "甲平台", account: "甲号" }, { platform: "乙平台", account: "乙号" },
    { platform: "甲平台", account: "丙号" },
  ];
  const project = { id: "p", name: "虚构项目", accountRoster: accounts.map(item => ({ ...item, secret: privateText })) };
  const company = { id: "c", name: "测试公司", description: privateText, projects: [project] };
  const scope = { companyId: company.id, projectId: project.id };
  const other = [{ ...scope, projectId: "different" }, { ...scope, companyId: "different" }, {}];
  const task = {
    ...scope, articleId: "a", platform: "甲平台", account: "甲号", scheduledAt: "", createdAt,
    failureReason: privateText, resultUrl: "https://example.test/" + privateText, failureHistory: [{ reason: privateText, at: createdAt }],
  };
  const check = { ...scope, platform: "甲平台", query: "测试问题", url: "", evidenceText: privateText, targetWords: [privateText] };
  const data = {
    articles: [{ ...scope, id: "a", title: "可见标题", content: privateText }, ...other.map((item, i) => ({ ...item, id: "outside-" + i, title: privateText }))],
    questions: [{ ...scope, text: privateText }, ...other],
    publications: [
      { ...task, status: "published", views: 10, interactions: 0 },
      { ...task, status: "queued", views: 999, interactions: 999 },
      { ...task, status: "published", platform: "乙平台", account: "乙号", views: 20 },
      { ...task, status: "failed", account: "丙号", articleId: "outside-0" },
      ...other.map(item => ({ ...item, platform: privateText, status: "published" })),
    ],
    indexing: [
      { ...check, status: "included", url: "https://example.test/" + privateText, matchedWords: ["命中词"], recommendation: "no" },
      { ...check, status: "pending", failureReason: privateText },
      { ...check, platform: "乙平台", status: "not-found", recommendation: "yes" },
      ...other.map(item => ({ ...item, platform: privateText, query: privateText })),
    ],
    reports: [{ ...scope, content: privateText }], knowledge: [{ ...scope, content: privateText }],
    tasks: [{ ...scope, input: privateText }], prompts: [{ content: privateText }],
  };
  return { company, project, data, accounts, snapshot: assistantSnapshot(company, project, data) };
}

// The child process receives only a newly allocated fixture path, never a user workspace path.
async function connect(t) {
  const directory = await mkdtemp(join(tmpdir(), "geo-mcp-test-"));
  const file = join(directory, "虚构摘要.json");
  const client = new Client({ name: "geo-fixture-test", version: "1.0.0" });
  t.after(async () => {
    try { await client.close(); }
    finally {
      await rm(file, { force: true });
      await rmdir(directory);
    }
  });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [server, file], cwd: directory, stderr: "pipe",
  }));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  async function query(name, args) {
    const reply = await call(name, args);
    assert.ok(!reply.isError, JSON.stringify(reply.content));
    assert.equal(reply.content[0].type, "text");
    assert.ok(!reply.content[0].text.includes(privateText));
    return JSON.parse(reply.content[0].text);
  }
  return { directory, file, client, query, call };
}

test("assistant snapshot only shares the selected project's permitted fields", () => {
  const { snapshot, accounts, company, project, data } = fixture();
  assert.ok(!JSON.stringify(snapshot).includes(privateText));
  assert.deepEqual(snapshot.accounts, accounts);
  assert.equal(snapshot.articles, 1);
  assert.equal(snapshot.questions, 1);
  assert.equal(snapshot.publications.length, 4);
  assert.equal(snapshot.publications[0].title, "可见标题");
  assert.equal(snapshot.publications[3].title, "未关联文章");
  assert.equal(snapshot.checks.length, 3);
  assert.deepEqual(snapshot.checks[0], { platform: "甲平台", query: "测试问题", status: "included", matchedWords: ["命中词"], recommendation: "no", hasLink: true });
  assert.equal(snapshot.checks[1].status, "failed");
  assert.equal(snapshot.checks[1].recommendation, "unknown");
  assert.throws(() => assistantSnapshot(company, { ...project, id: "different" }, data), /不匹配/);
  assert.equal(snapshotSchema.safeParse({ ...snapshot, secret: privateText }).success, false);
  for (const key of ["accounts", "publications", "checks"]) {
    const extra = { ...snapshot[key][0], secret: privateText };
    assert.equal(snapshotSchema.safeParse({ ...snapshot, [key]: [extra] }).success, false);
  }
});

test("MCP advertises four read-only tools and filters before paging without writing the file", { timeout: 20000 }, async (t) => {
  const { client, directory, file, query, call } = await connect(t);
  const { snapshot, accounts } = fixture();
  const encoded = JSON.stringify(snapshot);
  await writeFile(file, encoded);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), names);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.openWorldHint, false);
  }
  const scope = { company: snapshot.company, project: snapshot.project, generatedAt: snapshot.generatedAt };
  const project = { ...scope, projectArticleCount: 1, projectQuestionCount: 1 };
  assert.deepEqual(await query("geo_overview"), {
    ...project, accounts: 3, tasks: 4, published: 2, views: 30, interactions: 0, checks: 3, included: 1, recommended: 1,
  });
  assert.deepEqual(await query("geo_overview", { platform: "甲平台" }), {
    ...project, accounts: 2, tasks: 3, published: 1, views: 10, interactions: 0, checks: 2, included: 1, recommended: 0,
  });
  assert.equal((await query("geo_overview", { platform: "乙平台" })).interactions, null);
  const page = { platform: "甲平台", offset: 1, limit: 1 };
  assert.deepEqual(await query("geo_accounts", page), { ...scope, total: 2, offset: 1, items: [accounts[2]] });
  assert.deepEqual(await query("geo_publications", page), { ...scope, total: 3, offset: 1, items: [JSON.parse(encoded).publications[1]] });
  assert.deepEqual(await query("geo_indexing", page), { ...scope, total: 2, offset: 1, items: [snapshot.checks[1]] });
  assert.deepEqual((await query("geo_accounts", { platform: "甲" })).items, []);
  assert.deepEqual((await query("geo_publications", { offset: 4 })).items, []);
  for (const invalid of [{ limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 1.5 }, { platform: 42 }]) {
    assert.equal((await call("geo_accounts", invalid)).isError, true);
  }
  assert.equal(await readFile(file, "utf8"), encoded);
  assert.deepEqual(await readdir(directory), ["虚构摘要.json"]);
});

test("the same MCP session respects revocation, rejects corrupted snapshots and reads only the replacement", { timeout: 20000 }, async (t) => {
  const { file, query, call } = await connect(t);
  const { snapshot } = fixture();
  async function unavailable() {
    for (const name of names) {
      const reply = await call(name);
      assert.equal(reply.isError, true);
      assert.match(reply.content[0].text, /未共享|已撤销|无效/);
      assert.ok(!JSON.stringify(reply.content).includes(privateText));
      assert.ok(!JSON.stringify(reply.content).includes(snapshot.company));
    }
  }
  await unavailable();
  await writeFile(file, JSON.stringify(snapshot));
  for (const name of names) assert.equal((await query(name)).project, snapshot.project);
  await rm(file);
  await unavailable();
  await writeFile(file, "{");
  await unavailable();
  await writeFile(file, JSON.stringify({ ...snapshot, accounts: [{ ...snapshot.accounts[0], secret: privateText }] }));
  await unavailable();
  const next = { ...snapshot, company: "新公司", project: "新项目", accounts: [], publications: [], checks: [], articles: 0, questions: 0 };
  await writeFile(file, JSON.stringify(next));
  for (const name of names) {
    const result = await query(name);
    assert.equal(result.company, next.company);
    assert.equal(result.project, next.project);
    if (name === "geo_overview") assert.equal(result.tasks, 0);
    else assert.deepEqual(result.items, []);
  }
});
