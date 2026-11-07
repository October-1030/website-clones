import assert from "node:assert/strict";
import test from "node:test";
import { createSessionToken, credentialsAreValid, verifySessionToken } from "../src/lib/auth.ts";

const original = { username: process.env.APP_USERNAME, password: process.env.APP_PASSWORD, secret: process.env.AUTH_SECRET };

test.after(() => {
  if (original.username === undefined) delete process.env.APP_USERNAME; else process.env.APP_USERNAME = original.username;
  if (original.password === undefined) delete process.env.APP_PASSWORD; else process.env.APP_PASSWORD = original.password;
  if (original.secret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = original.secret;
});

test("auth credentials and signed sessions reject tampering and expiry", () => {
  process.env.APP_USERNAME = "writer";
  process.env.APP_PASSWORD = "private-password";
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  assert.equal(credentialsAreValid("writer", "private-password"), true);
  assert.equal(credentialsAreValid(" Writer ", " private-password "), true);
  assert.equal(credentialsAreValid("writer", "wrong"), false);

  const now = Date.UTC(2026, 8, 9);
  const token = createSessionToken(now);
  assert.equal(verifySessionToken(token, now + 1000), true);
  assert.equal(verifySessionToken(`${token.slice(0, -1)}x`, now + 1000), false);
  assert.equal(verifySessionToken(token, now + 31 * 24 * 60 * 60 * 1000), false);
});
