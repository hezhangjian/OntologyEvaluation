import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("root, portal and worker resolve the same default and overridden SQLite paths without opening them", () => {
  const workspace = fileURLToPath(new URL("..", import.meta.url));
  const entry = new URL("../server/src/lib/paths.ts", import.meta.url).href;
  for (const cwd of [workspace, path.join(workspace, "portal"), path.join(workspace, "server")]) {
    for (const override of [undefined, "relative-store", path.join(os.tmpdir(), "storage-override")]) {
      const actual = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
        `import {DB_PATH} from ${JSON.stringify(entry)};process.stdout.write(DB_PATH);`], {cwd, encoding:"utf8", env: override ? {ONTOLOGY_DATA_ROOT:override} : {}});
      assert.equal(actual, path.resolve(workspace, override ?? "", "data/ontology-evaluation.sqlite"));
    }
  }
});

test("demo initialization preserves existing artifacts and isolates all writes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-storage-test-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  const { seedIfEmpty, ensureSeedArtifacts } = await import("../server/src/lib/seed");
  const { getDb, resetDbForTests } = await import("../server/src/lib/db");
  const { DATA_DIR, CORPUS_DIR, RUNS_DIR } = await import("../server/src/lib/paths");
  try {
    assert.equal(DATA_DIR, path.join(root, "data"));
    assert.ok(CORPUS_DIR.startsWith(root + path.sep));
    assert.ok(RUNS_DIR.startsWith(root + path.sep));
    assert.equal(seedIfEmpty().seeded, true);
    const corpus = path.join(CORPUS_DIR, "x200-weld-20260816", "X200-weld-report.md");
    const answers = path.join(RUNS_DIR, "local-ref", "x200-weld-20260816", "answers.csv");
    fs.writeFileSync(corpus, "User corrected source material");
    fs.writeFileSync(answers, "cq_id,answer\nCQ-01,User corrected answer\n");
    assert.equal(seedIfEmpty().seeded, false);
    ensureSeedArtifacts();
    assert.equal(fs.readFileSync(corpus, "utf8"), "User corrected source material");
    assert.match(fs.readFileSync(answers, "utf8"), /User corrected answer/);
    assert.equal((getDb().prepare("SELECT COUNT(*) AS c FROM questions").get() as { c: number }).c, 10);
  } finally {
    resetDbForTests();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
