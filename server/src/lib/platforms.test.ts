import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("platform profiles validate boundaries and a failed CQ member does not block the next", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-platforms-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  const { seedIfEmpty } = await import("./seed");
  const { getDb, resetDbForTests } = await import("./db");
  const { savePlatform, toPlatformConfig } = await import("./platforms");
  const { runTask } = await import("./runner");
  try {
    seedIfEmpty();
    const connection = { platform_id: "semantica-test", name: "Semantica test", adapter_type: "semantica-bridge", endpoint: "http://127.0.0.1:8765", params: { mode: "graph_to_ontology" } };
    const profile = savePlatform(connection);
    assert.equal(toPlatformConfig(profile).params.mode, "graph_to_ontology");
    assert.equal(savePlatform({ name: "Renamed profile" }, profile.id).name, "Renamed profile");
    assert.throws(() => savePlatform({ ...connection, platform_id: "../escape" }), /平台标识/);
    assert.throws(() => savePlatform({ ...connection, platform_id: "bad-url", endpoint: "http:\/\/name:secret@localhost:8765" }), /账号/);
    assert.throws(() => savePlatform({ ...connection, platform_id: "bad-secret", params: { nested: { api_key: "sensitive" } } }), /明文密钥/);
    assert.throws(() => savePlatform({ ...connection, platform_id: "bad-token", params: { access_token: "sensitive" } }), /明文密钥/);
    assert.throws(() => savePlatform({ platform_id: "changed" }, profile.id), /不能修改/);

    const auto = {platform_id: "auto-ontology-test", name: "AutoOntology", adapter_type: "auto-ontology-bridge", endpoint: "http://127.0.0.1:8766", model_name: "fixture-model", params: {mode: "schema_to_terms", provider: "openai", timeout_ms: 60000}};
    assert.equal(toPlatformConfig(savePlatform(auto)).adapter_type, "auto-ontology-bridge");
    for (const params of [{mode: "text_to_ontology"}, {provider: "anthropic"}, {relationships: true}, {timeout_ms: 99}, {timeout_ms: 60001}, {timeout_ms: true}, {timeout_ms: "1000"}, {timeout_ms: Infinity}]) {
      assert.throws(() => savePlatform({...auto, platform_id: "invalid-auto", params}), /AutoOntology/);
    }

    const generated = [undefined, "", "   "].map((key, index) => savePlatform({
      ...(key === undefined ? {} : {platform_id: key}), name: `本地平台 ${index}`, adapter_type: "local-manual",
    }));
    assert.equal(new Set(generated.map((row) => row.platform_id)).size, generated.length);
    for (const row of generated) {
      assert.match(row.platform_id, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
      assert.match(row.platform_id, /^platform-/);
      assert.equal(toPlatformConfig(row).adapter_type, "local-manual");
      assert.equal(savePlatform({name: "只改名称"}, row.id).platform_id, row.platform_id);
      assert.throws(() => savePlatform({platform_id: ""}, row.id), /平台标识/);
      assert.throws(() => savePlatform({platform_id: "another-id"}, row.id), /不能修改/);
    }
    for (const key of ["../escape", "bad id", "-leading", "中文", "x".repeat(81), 42]) {
      assert.throws(() => savePlatform({platform_id: key, name: "非法标识", adapter_type: "local-manual"}), /平台标识/);
    }
    assert.throws(() => savePlatform({platform_id: generated[0].platform_id, name: "重复标识", adapter_type: "local-manual"}), /已存在/);
    assert.throws(() => savePlatform({name: "", adapter_type: "local-manual"}), /请填写平台名称/);

    const missing = savePlatform({ platform_id: "missing-build", name: "Missing build", adapter_type: "local-manual" });
    const db = getDb();
    const reference = db.prepare("SELECT id FROM platforms WHERE platform_id='local-ref'").get() as { id: string };
    const { createAttempt } = await import("./attempts");
    const taskId = createAttempt({eval_set_id:"smt-x200-weld-20260816", platform_ids:[missing.id,reference.id]});
    await runTask(taskId);
    const statuses = db.prepare("SELECT platform_id,status FROM task_platforms WHERE task_id=?").all(taskId) as Array<{ platform_id: string; status: string }>;
    assert.equal(statuses.find((row) => row.platform_id === missing.id)?.status, "failed");
    assert.equal(statuses.find((row) => row.platform_id === reference.id)?.status, "completed");
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM results WHERE task_id=? AND grade='correct'").get(taskId) as { n: number }).n, 10);
    assert.equal((db.prepare("SELECT status FROM tasks WHERE id=?").get(taskId) as { status: string }).status, "failed");
  } finally {
    resetDbForTests();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
