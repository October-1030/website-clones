import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { assertLocalRequest } from "@/lib/server/minimax";
import { snapshotSchema } from "@/lib/assistant-snapshot";

export const runtime = "nodejs";
const limit = 4_000_000;

function locationFor(request: Request) {
  assertLocalRequest(request);
  const host = request.headers.get("host");
  if (!host || !/^(?:localhost|127\.0\.0\.1):\d+$/.test(host)) throw new Error();
  const origin = new URL("http://" + host);
  if (request.method !== "GET" && (request.headers.get("origin") !== origin.origin ||
      request.headers.get("x-geo-action") !== "snapshot")) throw new Error();
  const directory = join(/* turbopackIgnore: true */ homedir(), ".bihuo-geo");
  return { directory, file: join(directory, "summary-" + origin.port + ".json") };
}
function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function denied() { return json({ error: "仅允许本机工作台操作。" }, 403); }

export async function GET(request: Request) {
  let location;
  try { location = locationFor(request); } catch { return denied(); }
  const config = { mcpServers: { "geo-local": {
    command: process.execPath, args: [join(/* turbopackIgnore: true */ process.cwd(), "scripts", "geo-mcp.mjs"), location.file],
  } } };
  try {
    const { generatedAt, company, project } = snapshotSchema.parse(JSON.parse(await readFile(/* turbopackIgnore: true */ location.file, "utf8")));
    return json({ config, shared: { generatedAt, company, project } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return json({ config, shared: null });
    return json({ config, shared: null, error: "无法读取旧摘要，请重新共享或撤销。" });
  }
}

export async function POST(request: Request) {
  let location;
  try { location = locationFor(request); } catch { return denied(); }
  if (request.headers.get("content-type") !== "application/json") return json({ error: "需要 JSON 摘要。" }, 415);
  const size = Number(request.headers.get("content-length"));
  if (!size || size > limit) return json({ error: "摘要为空或超过 4 MB。" }, 413);
  const payload = snapshotSchema.safeParse(await request.json().catch(() => null));
  if (!payload.success) return json({ error: "摘要字段无效，请检查记录数量和长度。" }, 400);
  const temp = location.file + "." + randomUUID();
  try {
    await mkdir(location.directory, { recursive: true, mode: 0o700 });
    const generatedAt = new Date().toISOString();
    await writeFile(temp, JSON.stringify({ ...payload.data, generatedAt }), { mode: 0o600, flag: "wx" });
    await rename(temp, location.file);
    return json({ generatedAt });
  } catch {
    await rm(temp, { force: true }).catch(() => undefined);
    return json({ error: "本机摘要写入失败，原摘要仍保留。" }, 500);
  }
}

export async function DELETE(request: Request) {
  let location;
  try { location = locationFor(request); } catch { return denied(); }
  try {
    await rm(location.file, { force: true });
    return json({ shared: null });
  } catch { return json({ error: "撤销失败，请检查文件是否被占用。" }, 500); }
}
