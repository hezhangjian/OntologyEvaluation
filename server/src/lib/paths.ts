import fs from "node:fs";
import path from "node:path";

function workspaceRoot(start: string): string {
  let dir = path.resolve(start);
  while (!fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("Start the application inside its pnpm workspace");
    dir = parent;
  }
  return dir;
}
export const ROOT = workspaceRoot(process.cwd());
// Keep existing installations compatible; tests and separate deployments can
// isolate all mutable files without copying or deleting the project directory.
export const STORAGE_ROOT = process.env.ONTOLOGY_DATA_ROOT
  ? path.resolve(ROOT, process.env.ONTOLOGY_DATA_ROOT)
  : ROOT;
export const DATA_DIR = path.join(STORAGE_ROOT, "data");
export const DB_PATH = path.join(DATA_DIR, "ontology-evaluation.sqlite");
export const CORPUS_DIR = path.join(STORAGE_ROOT, "docs", "corpus");
export const RUNS_DIR = path.join(STORAGE_ROOT, "runs");

export function ensureDataDirs(): void {
  for (const dir of [DATA_DIR, CORPUS_DIR, RUNS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function runDir(platformId: string, buildVersion: string): string {
  return path.join(RUNS_DIR, platformId, buildVersion);
}
