import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHttpApp } from "./app";

test("production SPA serves known comparison and evaluation routes only for HTML navigation", async t => {
  const portalDir = await fs.mkdtemp(path.join(os.tmpdir(), "ontology-portal-routes-"));
  t.after(() => fs.rm(portalDir, { recursive: true, force: true }));
  const document = "<!doctype html><title>Portal test</title>";
  await fs.writeFile(path.join(portalDir, "index.html"), document);
  const app = await createHttpApp({ portalDir });
  t.after(() => app.close());
  const headers = { accept: "text/html" };

  for (const url of ["/", "/platform-comparison?diff=1", "/platform-comparison/", "/modeling", "/cases?new=1&intent=compare", "/cases/demo/compare", "/cases/demo/runs/run-1", "/eval-sets", "/tasks", "/results", "/platforms"]) {
    const response = await app.inject({ url, headers });
    assert.equal(response.statusCode, 200, url);
    assert.equal(response.body, document, url);
    assert.equal(response.headers.vary, "Accept", url);
  }

  const head = await app.inject({ method: "HEAD", url: "/platform-comparison", headers });
  assert.equal(head.statusCode, 200);
  assert.equal(head.body, "");
  for (const url of ["/api/missing", "/assets/missing.js", "/platform-comparison/unknown"]) {
    assert.equal((await app.inject({ url, headers })).statusCode, 404, url);
  }
  assert.equal((await app.inject({ url: "/platform-comparison", headers: { accept: "application/json, text/html;q=0" } })).statusCode, 404);
  assert.equal((await app.inject({ method: "POST", url: "/modeling", headers })).statusCode, 404);
});
