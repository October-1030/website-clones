/** Original production hash routes, from REA original-static.md (2026-11-02). */
export interface ResolvedRoute {
  path: string;
  public: boolean;
  redirect?: string;
}

const publicPages = new Set(["/welcome", "/login", "/register", "/reset"]);
const publicDetail = /^\/(?:bind|creator|lesson)\/[^/]+$/;

export const workspaceNavigation: Record<string, string> = {
  "作品": "/books",
  "创意": "/local/creative",
  "工作流": "/workflow/list",
  "剧本": "/books/scripts",
  "AI扫榜": "/local/rankings",
  "提示词": "/shortcuts/select",
  "知识卡": "/local/knowledge",
  "课程": "/video-courses",
  "创作中心": "/local/creator",
  "星月论坛": "/forum",
};

function normalizePath(value: string): string {
  const path = value.replace(/^#/, "");
  if (!path || path === "/") return "/";
  if (!path.startsWith("/") || path.startsWith("//")) return "/404";
  const [pathname, ...query] = path.split("?");
  return pathname.replace(/\/+$/, "") + (query.length ? "?" + query.join("?") : "");
}

export function resolveRoute(value: string, authenticated: boolean): ResolvedRoute {
  const path = normalizePath(value);
  const pathname = path.split("?")[0];
  if (pathname === "/") return { path, public: true, redirect: authenticated ? "/books" : "/welcome" };
  if (pathname === "/scripts") return { path, public: false, redirect: authenticated ? "/books/scripts" : "/login" };
  if (/^\/case\/[^/]+$/.test(pathname)) return { path, public: false, redirect: authenticated ? "/forum" : "/login" };
  const isPublic = publicPages.has(pathname) || publicDetail.test(pathname);
  if (!isPublic && !authenticated) return { path, public: false, redirect: "/login" };
  if (pathname === "/login" && authenticated) return { path, public: true, redirect: "/books" };
  return { path, public: isPublic };
}

export function readHash(): string {
  return typeof window === "undefined" ? "/" : normalizePath(window.location.hash);
}

/** Replacing a hash must notify subscribers, just as browser back/forward do. */
export function navigateHash(path: string, replace = false): void {
  const next = "#" + normalizePath(path);
  if (window.location.hash === next) return;
  if (replace) {
    const oldURL = window.location.href;
    window.history.replaceState(window.history.state, "", next);
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
  } else window.location.hash = next;
}

export function workspaceRoute(value: string): { page: string; bookId: string | null; available: boolean } {
  const path = normalizePath(value).split("?")[0];
  const chapter = path.match(/^\/chapters\/([^/]+)(?:\/[^/]+)?$/);
  if (chapter) {
    let bookId = chapter[1];
    try { bookId = decodeURIComponent(bookId); } catch { /* Preserve malformed identifiers as absent local IDs. */ }
    return { page: "作品", bookId, available: true };
  }
  if (path === "/books") return { page: "作品", bookId: null, available: true };
  if (path === "/books/scripts" || path === "/scripts") return { page: "剧本", bookId: null, available: true };
  if (/^\/workflow(?:\/|$)/.test(path)) return { page: "工作流", bookId: null, available: true };
  if (/^\/video-courses(?:\/|$)/.test(path) || /^\/lesson\/[^/]+$/.test(path)) return { page: "课程", bookId: null, available: true };
  if (/^\/forum(?:\/|$)/.test(path) || /^\/case\/[^/]+$/.test(path)) return { page: "星月论坛", bookId: null, available: true };
  if (path === "/shortcuts/select") return { page: "提示词", bookId: null, available: true };
  const entry = Object.entries(workspaceNavigation).find(([, route]) => route === path);
  return { page: entry?.[0] || "作品", bookId: null, available: Boolean(entry) };
}
