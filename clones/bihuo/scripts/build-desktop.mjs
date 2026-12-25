import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Windows x64 required");
function run(exe, args, options = {}) {
  const child = spawnSync(exe, args, { windowsHide: true, stdio: "inherit", ...options });
  if (child.error || child.status !== 0) throw child.error ?? new Error(exe + " failed: " + child.status);
}

if (!process.argv.includes("--reuse-standalone")) {
  run(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    env: { ...process.env, BIHUO_DESKTOP_BUILD: "1" },
  });
}
const sdk = resolve(".tmp/wv/sdk");
const archive = resolve(".tmp/wv/nuget.zip");
mkdirSync(resolve(".tmp/wv"), { recursive: true });
if (!existsSync(archive)) {
  run("curl.exe", ["-fsS", "--retry", "2", "--max-time", "90", "-o", archive,
    "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3650.58/microsoft.web.webview2.1.0.3650.58.nupkg"]);
}
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== "911a472128c82ac8baa0c486c23342cc9dd6e7dc50d754e676726642ca065c60") {
  throw new Error("WebView2 SDK checksum mismatch");
}
mkdirSync(sdk, { recursive: true });
run("tar.exe", ["-xf", archive, "-C", sdk, "lib/net462", "build/native/x64", "LICENSE.txt"]);
const name = "GeoDesk-x64";
const root = resolve("out", name);
const work = join(root, "workspace");
if (existsSync(root)) {
  if (!existsSync(join(root, "workspace", "server.js")) || !existsSync(join(root, "node.exe"))) throw new Error("输出目录已被其他文件占用。");
  renameSync(root, resolve(".tmp", "previous-desktop-" + Date.now()));
}
mkdirSync(work, { recursive: true });
for (const part of [".next", "node_modules", "package.json", "server.js"]) {
  cpSync(join(".next/standalone", part), join(work, part), { recursive: true });
}
cpSync("public", join(work, "public"), { recursive: true });
cpSync(".next/static", join(work, ".next/static"), { recursive: true });
cpSync(process.execPath, join(root, "node.exe"));
const nodeLicense = join(process.execPath, "..", "LICENSE");
if (existsSync(nodeLicense)) cpSync(nodeLicense, join(root, "Node-LICENSE.txt"));
cpSync(join(sdk, "LICENSE.txt"), join(root, "WebView2-LICENSE.txt"));
cpSync(join(sdk, "NOTICE.txt"), join(root, "WebView2-NOTICE.txt"));
const libraries = ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll"];
for (const file of libraries) cpSync(join(sdk, "lib/net462", file), join(root, file));
cpSync(join(sdk, "build/native/x64/WebView2Loader.dll"), join(root, "WebView2Loader.dll"));
await build({
  entryPoints: ["scripts/geo-mcp.mjs"], bundle: true, platform: "node", format: "esm",
  target: "node24", outfile: join(work, "scripts/geo-mcp.mjs"),
  banner: { js: 'import { createRequire } from "node:module";const require = createRequire(import.meta.url);' },
});
run(join(process.env.WINDIR, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), [
  "/nologo", "/target:winexe", "/platform:x64", "/codepage:65001", "/optimize+",
  ...libraries.map(file => "/reference:" + join(root, file)),
  "/out:" + join(root, "GeoDesk.exe"), resolve("desktop/GeoDesk.cs"),
]);
cpSync("desktop/README.txt", join(root, "README.txt"));
const files = readdirSync(root, { recursive: true });
if (files.some(file => /(^|[\\/])(?:\.env(?:\..*)?|API\.txt|research|\.git|\.tmp|Bihuo-GEO-.*)(?:[\\/]|$)/i.test(file))) {
  throw new Error("检测到不应分发的本机文件。");
}
run(join(root, "GeoDesk.exe"), ["--self-test"], { timeout: 100000 });
const log = join(root, "smoke.log");
if (!readFileSync(log, "utf8").startsWith("OK ")) throw new Error("Desktop smoke test failed.");
renameSync(log, resolve(".tmp", "desktop-smoke-" + Date.now() + ".log"));
run("tar.exe", ["-acf", name + ".zip", name], { cwd: resolve("out") });
console.log("已生成 " + root + ".zip");
