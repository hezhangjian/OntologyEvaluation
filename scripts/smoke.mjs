#!/usr/bin/env node
/**
 * Headless smoke: seed → start one eval task → poll → assert accuracy == 1.
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:15052 pnpm smoke
 *
 * Optional:
 *   START_SERVER=1   launch the production API and built portal on a private loopback port
 *   START_SERVER uses a new temporary data directory; existing data is never reset.
 *   SMOKE_TIMEOUT_MS=60000
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { smokeEnvironment, startSmokeServer } from "./smoke-server.mjs";
const SEED_EVAL_SET_ID = "smt-x200-weld-20260816";
const SEED_PLATFORM_KEY = "local-ref";
let BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:15052").replace(
  /\/$/,
  "",
);
const START_SERVER = process.env.START_SERVER === "1";
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 60_000);
const testDataRoot = START_SERVER
  ? fs.mkdtempSync(path.join(os.tmpdir(), "ontology-smoke-"))
  : null;

let server;

async function main() {
  if (process.env.RESET_DATA === "1") {
    throw new Error("RESET_DATA is no longer supported. Use START_SERVER=1 for isolated test data.");
  }

  if (START_SERVER) {
    server = startSmokeServer(smokeEnvironment(testDataRoot));
    BASE_URL = await server.ready;
  }

  await waitForReady();
  console.log("smoke: POST /api/seed");
  const seed = await json("POST", "/api/seed");
  console.log("smoke: seed →", seed);

  const evalSets = await json("GET", "/api/eval-sets");
  const platforms = await json("GET", "/api/platforms");

  const evalSet =
    evalSets.sets?.find((s) => s.id === SEED_EVAL_SET_ID) ?? evalSets.sets?.[0];
  const platform =
    platforms.platforms?.find((p) => p.platform_id === SEED_PLATFORM_KEY) ??
    platforms.platforms?.[0];

  if (!evalSet?.id || !platform?.id) {
    throw new Error("missing seed eval set or local-ref platform");
  }
  if (evalSet.id !== SEED_EVAL_SET_ID) {
    throw new Error(`expected seed eval set ${SEED_EVAL_SET_ID}, got ${evalSet.id}`);
  }
  if (platform.platform_id !== SEED_PLATFORM_KEY) {
    throw new Error(
      `expected platform ${SEED_PLATFORM_KEY}, got ${platform.platform_id}`,
    );
  }

  console.log(
    `smoke: POST /api/tasks eval=${evalSet.id} platform=${platform.platform_id}`,
  );
  const started = await json("POST", "/api/tasks", {
    eval_set_id: evalSet.id,
    platform_ids: [platform.id],
  });
  const taskId = started.id;
  if (!taskId) throw new Error(`task start failed: ${JSON.stringify(started)}`);

  const deadline = Date.now() + TIMEOUT_MS;
  let status = "pending";
  let taskError = null;
  while (Date.now() < deadline) {
    const list = await json("GET", "/api/tasks");
    const task = list.tasks?.find((t) => t.id === taskId);
    status = task?.status ?? "missing";
    taskError = task?.error ?? null;
    console.log(`smoke: poll status=${status}`);
    if (status === "completed" || status === "failed") {
      if (status === "failed") {
        throw new Error(`task failed: ${taskError ?? "unknown"}`);
      }
      break;
    }
    await delay(400);
  }
  if (status !== "completed") {
    throw new Error(`timeout waiting for task ${taskId} (last=${status})`);
  }

  const results = await json(
    "GET",
    `/api/results?task_id=${encodeURIComponent(taskId)}`,
  );
  const summary = results.summary?.find(
    (s) => s.platform_id === SEED_PLATFORM_KEY,
  );
  console.log("smoke: summary →", summary);
  if (!summary || summary.accuracy !== 1) {
    throw new Error(
      `expected accuracy==1, got ${summary?.accuracy} (correct=${summary?.correct}/${summary?.total})`,
    );
  }
  if (summary.correct !== 10 || summary.total !== 10) {
    throw new Error(
      `expected 10/10 correct on seed CQ, got ${summary.correct}/${summary.total}`,
    );
  }

  console.log("PASS smoke: seed CQ accuracy==1 (10/10)");
}

async function waitForReady() {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const probe = await fetch(`${BASE_URL}/api/platforms`);
      if (probe.ok) return;
      lastErr = new Error(`HTTP ${probe.status}`);
    } catch (err) {
      lastErr = err;
    }
    await delay(300);
  }
  throw new Error(`server not ready at ${BASE_URL}: ${lastErr}`);
}

async function json(method, pathName, body) {
  const res = await fetch(`${BASE_URL}${pathName}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `${method} ${pathName} → non-JSON (${res.status}): ${text.slice(0, 200)}`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `${method} ${pathName} → ${res.status}: ${data.error ?? text}`,
    );
  }
  return data;
}

try { await main(); }
catch (err) { console.error("FAIL smoke:", err?.message ?? err); process.exitCode = 1; }
finally {
  await server?.stop();
  if (testDataRoot) fs.rmSync(testDataRoot, {recursive:true, force:true});
}
