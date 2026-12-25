import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { snapshotSchema } from "../src/lib/assistant-snapshot.ts";

const file = process.argv[2];
if (!file || !isAbsolute(file)) throw new Error("请使用「桌面助手与 MCP」复制的配置，指定本机摘要。");
const server = new McpServer({ name: "geo-local", version: "1.0.0" });
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const inputSchema = {
  platform: z.string().max(100).optional(), offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};

const tools = [
  ["geo_overview", "项目概况与账号、作品数据。仅统计手工登记的发布回执。", "overview"],
  ["geo_accounts", "读取项目账号名册，不含登录信息。", "accounts"],
  ["geo_publications", "读取发布计划、状态、阅读和互动数据。", "publications"],
  ["geo_indexing", "读取收录问题、目标词命中和人工推荐判断。命中不代表推荐。", "checks"],
];

for (const [name, description, key] of tools) {
  server.registerTool(name, { description, inputSchema, annotations }, async ({ platform, offset = 0, limit = 50 }) => {
    try {
      const data = snapshotSchema.parse(JSON.parse(await readFile(file, "utf8")));
      const scope = { company: data.company, project: data.project, generatedAt: data.generatedAt };
      const match = x => !platform || x.platform === platform;
      let result;
      if (key === "overview") {
        const work = data.publications.filter(match);
        const published = work.filter(task => task.status === "published");
        const checks = data.checks.filter(match);
        const sum = field => published.some(row => row[field] != null) ? published.reduce((n, row) => n + (row[field] ?? 0), 0) : null;
        result = { ...scope, projectArticleCount: data.articles, projectQuestionCount: data.questions,
          accounts: data.accounts.filter(match).length, tasks: work.length, published: published.length,
          views: sum("views"), interactions: sum("interactions"), checks: checks.length,
          included: checks.filter(row => row.status === "included").length,
          recommended: checks.filter(row => row.recommendation === "yes").length };
      } else {
        const records = data[key].filter(match);
        result = { ...scope, total: records.length, offset, items: records.slice(offset, offset + limit) };
      }
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch {
      return { isError: true, content: [{ type: "text", text: "摘要未共享、已撤销或无效。请在本机工作台更新摘要。" }] };
    }
  });
}
await server.connect(new StdioServerTransport());
