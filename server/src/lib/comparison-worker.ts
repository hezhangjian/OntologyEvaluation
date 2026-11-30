import { randomUUID } from "node:crypto";
import { readComparisonDocuments, validateGenerationMode } from "./comparison-input";
export { readComparisonDocuments } from "./comparison-input";
import { recordWorkerHeartbeat } from "./case-scheduler";
import {
  evaluateComparisonMember, getComparisonDb, makeLiveComparisonArtifacts, persistLiveMember,
} from "./comparisons";
import type { ComparisonMember, ComparisonRun, PlatformConfig } from "../shared/comparison-types";
import { executeComparisonAdapter } from "./comparison-adapters";

// Each adapter has a <=60-second deadline; the lease is renewed before every member.
export const COMPARISON_LEASE_MS = 90_000;
type Adapter = typeof executeComparisonAdapter;
type ClaimedRun = {run: ComparisonRun; token: string};

/** A crashed/expired worker never silently replays a request that may have reached a remote service. */
export function failExpiredComparisons(now = new Date()): number {
  const db = getComparisonDb();
  return db.transaction(() => {
    const rows = db.prepare("SELECT id,data_json FROM comparison_runs WHERE status='running' AND lease_expires_at<=?")
      .all(now.toISOString()) as Array<{id: string; data_json: string}>;
    for (const row of rows) {
      const run = JSON.parse(row.data_json) as ComparisonRun;
      run.status = run.members.some((member) => member.execution_status === "completed") ? "partial" : "failed";
      run.finished_at = now.toISOString();
      run.error = "执行服务中断或超时，本轮已停止。远程调用可能已经发生；请查看已完成结果，再明确发起重复实验。";
      run.members = run.members.map((member) => member.execution_status === "completed" || member.execution_status === "failed"
        ? member : {...member, execution_status: "failed", error: run.error, input_matches: false});
      db.prepare("UPDATE comparison_runs SET status=?,data_json=?,lease_token=NULL,lease_expires_at=NULL WHERE id=? AND status='running'")
        .run(run.status, JSON.stringify(run), run.id);
    }
    return rows.length;
  }).immediate();
}

export function claimNextComparison(now = new Date()): ClaimedRun | null {
  const db = getComparisonDb();
  return db.transaction(() => {
    const row = db.prepare("SELECT data_json FROM comparison_runs WHERE status='queued' ORDER BY rowid LIMIT 1")
      .get() as {data_json: string} | undefined;
    if (!row) return null;
    const run = JSON.parse(row.data_json) as ComparisonRun;
    const token = randomUUID();
    run.status = "running";
    run.started_at = now.toISOString();
    db.prepare("UPDATE comparison_runs SET status='running',data_json=?,lease_token=?,lease_expires_at=? WHERE id=? AND status='queued'")
      .run(JSON.stringify(run), token, new Date(now.getTime() + COMPARISON_LEASE_MS).toISOString(), run.id);
    return {run, token};
  }).immediate();
}

function renewLease(id: string, token: string): boolean {
  const now = new Date();
  const result = getComparisonDb().prepare(`UPDATE comparison_runs SET lease_expires_at=?
    WHERE id=? AND status='running' AND lease_token=? AND lease_expires_at>?`)
    .run(new Date(now.getTime() + COMPARISON_LEASE_MS).toISOString(), id, token, now.toISOString());
  return result.changes === 1;
}

function redactError(error: unknown, platform: PlatformConfig | null): string {
  let message = error instanceof Error ? error.message : "平台执行失败";
  const secret = platform?.secret_env_name ? process.env[platform.secret_env_name] : null;
  if (secret) message = message.replaceAll(secret, "[REDACTED]");
  return message.slice(0, 2000);
}

function safeMetadata(value: Record<string, unknown> | undefined, platform: PlatformConfig | null): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const secret = platform?.secret_env_name ? process.env[platform.secret_env_name] : null;
  const scrub = (input: unknown, depth: number): unknown => {
    if (depth > 8) return "[MAX_DEPTH]";
    if (typeof input === "string") return (secret ? input.replaceAll(secret, "[REDACTED]") : input).slice(0, 20_000);
    if (Array.isArray(input)) return input.slice(0, 100).map((item) => scrub(item, depth + 1));
    if (input && typeof input === "object") return Object.fromEntries(Object.entries(input).slice(0, 100).map(([key, nested]) => [key,
      /^(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|authorization|credentials?|bearer[_-]?token)$/i.test(key)
        ? "[REDACTED]" : scrub(nested, depth + 1),
    ]));
    return input;
  };
  const metadata = scrub(value, 0) as Record<string, unknown>;
  return JSON.stringify(metadata).length <= 100_000 ? metadata : {note: "执行元数据超过保存上限"};
}

function finishRun(id: string, token: string): boolean {
  const db = getComparisonDb();
  return db.transaction(() => {
    const row = db.prepare("SELECT data_json FROM comparison_runs WHERE id=? AND status='running' AND lease_token=? AND lease_expires_at>?")
      .get(id, token, new Date().toISOString()) as {data_json: string} | undefined;
    if (!row) return false;
    const run = JSON.parse(row.data_json) as ComparisonRun;
    const completed = run.members.filter((member) => member.execution_status === "completed").length;
    run.status = completed === run.members.length ? "completed" : completed ? "partial" : "failed";
    run.finished_at = new Date().toISOString();
    run.error = run.status === "completed" ? null : "部分或全部平台执行失败；已保留每个平台独立的结果与错误。";
    db.prepare("UPDATE comparison_runs SET status=?,data_json=?,lease_token=NULL,lease_expires_at=NULL WHERE id=? AND lease_token=?")
      .run(run.status, JSON.stringify(run), id, token);
    return true;
  }).immediate();
}

/** Claims at most one persisted job. Remote I/O never runs under a SQLite transaction. */
export async function processNextComparison(adapter: Adapter = executeComparisonAdapter): Promise<boolean> {
  recordWorkerHeartbeat();
  failExpiredComparisons();
  const claimed = claimNextComparison();
  if (!claimed) return false;
  const {run, token} = claimed;
  let documents: ReturnType<typeof readComparisonDocuments> | null = null;
  let inputError: unknown;
  try { documents = readComparisonDocuments(run); validateGenerationMode(run.members.map(m => m.platform), documents); } catch (error) { inputError = error; }
  const heartbeat = setInterval(() => recordWorkerHeartbeat(), 15_000);
  try {
    for (let index = 0; index < run.members.length; index++) {
      const member = run.members[index];
      if (member.execution_status === "completed") continue; // frozen manual baseline
      if (!renewLease(run.id, token)) return true;
      recordWorkerHeartbeat();
      const started = Date.now();
      if (!persistLiveMember(run, token, index, {...member, execution_status: "running"})) return true;
      let outcome: ComparisonMember;
      try {
        if (inputError) throw inputError;
        if (!documents || !member.platform) throw new Error("本平台没有可用的桥接配置");
        const response = await adapter(member.platform, {
          request_id: `${run.id}:${member.variant.id}`, case: structuredClone(run.snapshot.case),
          documents: structuredClone(documents), input_hash: run.input_hash,
        });
        const artifacts = makeLiveComparisonArtifacts(run, member.variant.id, response.artifacts);
        outcome = evaluateComparisonMember(run, {
          ...member, artifacts, elapsed_ms: Date.now() - started, provenance: "live",
          metadata: safeMetadata(response.metadata, member.platform),
        });
      } catch (error) {
        outcome = {
          ...member, execution_status: "failed", error: redactError(error, member.platform),
          elapsed_ms: Date.now() - started, input_matches: false,
        };
      }
      if (!persistLiveMember(run, token, index, outcome)) return true;
      recordWorkerHeartbeat();
    }
    finishRun(run.id, token);
    return true;
  } finally {
    clearInterval(heartbeat);
  }
}
