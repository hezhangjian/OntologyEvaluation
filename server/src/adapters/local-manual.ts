import fs from "node:fs";
import path from "node:path";
import type {
  AdapterAnswer,
  AdapterContext,
  Health,
  PlatformAdapter,
} from "./types";

/**
 * Semi-automatic adapter for platforms without an API.
 * Expects under runs/<platformId>/<build>/:
 *   - ontology.ttl (required for build)
 *   - answers.csv  (optional; columns: cq_id,answer)
 */
export class LocalManualAdapter implements PlatformAdapter {
  readonly platformId: string;
  private corpusVersion: string | null = null;
  private readonly ctx: AdapterContext;

  constructor(platformId: string, ctx: AdapterContext) {
    this.platformId = platformId;
    this.ctx = ctx;
  }

  health(): Health {
    return {
      ok: true,
      message: "本地答题方式可用。可提交网页答案；已有文件模式会在评测时检查文件。",
      capabilities: ["supports_external_build", "supports_export_owl", "supports_nl_qa"],
    };
  }

  ingest(corpusVersion: string): void {
    this.corpusVersion = corpusVersion;
  }

  build(): string {
    const buildVersion = this.corpusVersion ?? "manual";
    const dir = path.join(
      this.ctx.runsRoot,
      this.platformId,
      buildVersion,
    );
    const ttl = path.join(dir, "ontology.ttl");
    if (!fs.existsSync(ttl)) {
      throw new Error(
        `未找到本地构建文件 ${ttl}。可改用网页提交答案，或准备好文件后重新评测。`,
      );
    }
    return buildVersion;
  }

  exportOntology(buildVersion: string, destPath: string): boolean {
    const src = path.join(
      this.ctx.runsRoot,
      this.platformId,
      buildVersion,
      "ontology.ttl",
    );
    if (!fs.existsSync(src)) return false;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(src, destPath);
    return true;
  }

  answer(cqId: string, _question: string, buildVersion: string): AdapterAnswer {
    const started = Date.now();
    const csvPath = path.join(
      this.ctx.runsRoot,
      this.platformId,
      buildVersion,
      "answers.csv",
    );
    if (!fs.existsSync(csvPath)) {
      return {
        text: null,
        bindings: null,
        evidence: null,
        latency_ms: Date.now() - started,
        raw: { reason: "answers.csv missing" },
      };
    }

    const map = parseAnswersCsv(fs.readFileSync(csvPath, "utf8"));
    const text = map.get(cqId) ?? null;
    return {
      text,
      bindings: null,
      evidence: null,
      latency_ms: Date.now() - started,
      raw: { source: csvPath, found: text !== null },
    };
  }
}

function parseAnswersCsv(content: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return map;

  const header = splitCsvLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const idIdx = header.indexOf("cq_id");
  const ansIdx = header.indexOf("answer");
  if (idIdx < 0 || ansIdx < 0) {
    throw new Error("answers.csv must have cq_id,answer columns");
  }

  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const id = cols[idIdx]?.trim();
    const answer = cols[ansIdx]?.trim();
    if (id && answer) map.set(id, answer);
  }
  return map;
}

/** Minimal CSV splitter that respects double quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}
