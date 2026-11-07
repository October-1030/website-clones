import assert from "node:assert/strict";
import test from "node:test";
import { resolveRoute, workspaceRoute, workspaceNavigation } from "../src/lib/public-routes.ts";

test("anonymous root and every protected production route use the original guard", () => {
  assert.equal(resolveRoute("/", false).redirect, "/welcome");
  for (const route of ["/books", "/books/scripts", "/chapters/book/true", "/video-to-text", "/workflow/create", "/workflow/edit/one", "/workflow/list", "/workflow/run/one", "/workflow/execute/one", "/workflow/execute-group/one", "/workflow/test", "/video-courses", "/video-courses/one", "/forum", "/forum/detail/one", "/vip/annual/one/two", "/sign-result", "/shortcuts/select", "/invite/promotion-checkin/one", "/404", "/500", "/unknown", "/notice/questionnaire", "/local/creative"]) {
    assert.deepEqual(resolveRoute(route, false), { path: route, public: false, redirect: "/login" });
    assert.equal(resolveRoute(route, true).redirect, undefined);
  }
});

test("public routes and parameterized public whitelist remain public", () => {
  for (const route of ["/welcome", "/login", "/register", "/reset", "/bind/key", "/creator/user", "/lesson/course"]) {
    assert.equal(resolveRoute(route, false).public, true);
    assert.equal(resolveRoute(route, false).redirect, undefined);
  }
  assert.equal(resolveRoute("/creator/", false).redirect, "/login");
  assert.equal(resolveRoute("/creator/id/extra", false).redirect, "/login");
  assert.equal(resolveRoute("/login", true).redirect, "/books");
});

test("aliases, malformed routes and trailing slashes normalize safely", () => {
  assert.equal(resolveRoute("/scripts", true).redirect, "/books/scripts");
  assert.equal(resolveRoute("/case/one", true).redirect, "/forum");
  assert.equal(resolveRoute("#/register/", false).path, "/register");
  assert.equal(resolveRoute("//outside.example", false).path, "/404");
  assert.equal(resolveRoute("/login?error=credentials", false).public, true);
});

test("protected URLs preserve local writing feature mappings and editor identifiers", () => {
  assert.deepEqual(workspaceRoute("/chapters/book%20one/true"), { page: "作品", bookId: "book one", available: true });
  assert.equal(workspaceRoute("/workflow/execute-group/run").page, "工作流");
  assert.equal(workspaceRoute("/forum/detail/post").page, "星月论坛");
  assert.equal(workspaceRoute("/video-courses/course").page, "课程");
  for (const [page, route] of Object.entries(workspaceNavigation)) assert.equal(workspaceRoute(route).page, page);
  assert.equal(workspaceRoute("/unknown").available, false);
});
