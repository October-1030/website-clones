import { createHmac, timingSafeEqual } from "node:crypto";

export const sessionCookieName = "xingyue-session";
export const sessionMaxAge = 30 * 24 * 60 * 60;

interface SessionPayload {
  sub: "owner";
  exp: number;
}

function authSecret(): string {
  return process.env.AUTH_SECRET?.trim() || "";
}

function digest(value: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(value).digest();
}

function safeTextEqual(left: string, right: string, secret: string): boolean {
  return timingSafeEqual(digest(left, secret), digest(right, secret));
}

export function authIsConfigured(): boolean {
  return Boolean(process.env.APP_USERNAME?.trim() && process.env.APP_PASSWORD && authSecret().length >= 32);
}

export function credentialsAreValid(username: string, password: string): boolean {
  const secret = authSecret();
  const expectedUsername = process.env.APP_USERNAME?.trim() || "";
  const expectedPassword = process.env.APP_PASSWORD?.trim() || "";
  if (!expectedUsername || !expectedPassword || secret.length < 32) return false;
  return safeTextEqual(username.trim().toLowerCase(), expectedUsername.toLowerCase(), secret)
    && safeTextEqual(password.trim(), expectedPassword, secret);
}

export function createSessionToken(now = Date.now()): string {
  const secret = authSecret();
  if (secret.length < 32) throw new Error("登录保护尚未配置。");
  const payload: SessionPayload = { sub: "owner", exp: Math.floor(now / 1000) + sessionMaxAge };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = digest(encoded, secret).toString("base64url");
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token: string | undefined, now = Date.now()): boolean {
  const secret = authSecret();
  if (!token || secret.length < 32) return false;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return false;
  const expected = digest(encoded, secret);
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<SessionPayload>;
    return payload.sub === "owner" && typeof payload.exp === "number" && payload.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}
