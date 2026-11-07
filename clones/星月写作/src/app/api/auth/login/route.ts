import { NextResponse } from "next/server";
import { authIsConfigured, createSessionToken, credentialsAreValid, sessionCookieName, sessionMaxAge } from "@/lib/auth";

export const runtime = "nodejs";

interface AttemptState {
  count: number;
  resetAt: number;
}

const attempts = new Map<string, AttemptState>();
const attemptWindow = 15 * 60 * 1000;
const attemptLimit = 8;

function clientAddress(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const publicUrl = new URL(request.url);
  const host = request.headers.get("host");
  if (host) publicUrl.host = host;
  return origin === publicUrl.origin;
}

function isBlocked(address: string, now: number): boolean {
  const state = attempts.get(address);
  if (!state || state.resetAt <= now) {
    attempts.delete(address);
    return false;
  }
  return state.count >= attemptLimit;
}

function recordFailure(address: string, now: number) {
  const current = attempts.get(address);
  attempts.set(address, !current || current.resetAt <= now
    ? { count: 1, resetAt: now + attemptWindow }
    : { ...current, count: current.count + 1 });
  if (attempts.size > 1000) attempts.delete(attempts.keys().next().value ?? "");
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  const isForm = contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data");
  const failure = (error: string, status: number, code: string) => {
    if (!isForm) return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("error", code);
    return NextResponse.redirect(loginUrl, 303);
  };

  if (!sameOrigin(request)) return failure("请求来源不匹配，请刷新后重试。", 403, "invalid");
  if (!authIsConfigured()) return failure("登录保护尚未配置。", 503, "config");

  const address = clientAddress(request);
  const now = Date.now();
  if (isBlocked(address, now)) {
    return failure("尝试次数过多，请稍后再试。", 429, "blocked");
  }

  let username = "";
  let password = "";
  try {
    if (isForm) {
      const form = await request.formData();
      const formUsername = form.get("username");
      const formPassword = form.get("password");
      if (typeof formUsername !== "string" || typeof formPassword !== "string") throw new Error("invalid");
      username = formUsername.trim();
      password = formPassword.trim();
    } else {
      const raw = await request.text();
      if (raw.length > 2048) throw new Error("invalid");
      const body = JSON.parse(raw) as { username?: unknown; password?: unknown };
      if (typeof body.username !== "string" || typeof body.password !== "string") throw new Error("invalid");
      username = body.username.trim();
      password = body.password.trim();
    }
    if (username.length > 100 || password.length > 200) throw new Error("invalid");
  } catch {
    return failure("请输入账号和密码。", 400, "invalid");
  }

  if (!credentialsAreValid(username, password)) {
    recordFailure(address, now);
    await new Promise(resolve => setTimeout(resolve, 650));
    return failure("账号或密码不正确。", 401, "credentials");
  }

  attempts.delete(address);
  const response = isForm
    ? NextResponse.redirect(new URL("/", request.url), 303)
    : NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(sessionCookieName, createSessionToken(now), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAge,
  });
  return response;
}
