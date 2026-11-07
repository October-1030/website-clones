import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { sessionCookieName, verifySessionToken } from "@/lib/auth";

const publicRoutes = new Set(["/", "/login", "/api/auth/login"]);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (publicRoutes.has(pathname)) return NextResponse.next();
  const authenticated = verifySessionToken(request.cookies.get(sessionCookieName)?.value);
  if (pathname.startsWith("/api/")) {
    if (authenticated) return NextResponse.next();
    return NextResponse.json({ error: "登录已失效，请重新登录。" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  // Legacy non-hash deep links enter the same client guard and preserve their target.
  const destination = new URL("/", request.url);
  destination.hash = pathname + search;
  return NextResponse.redirect(destination);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|seo/|images/|videos/).*)"],
};
