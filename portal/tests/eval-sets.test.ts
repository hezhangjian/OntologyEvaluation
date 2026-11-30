import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("eval set paths use isolated storage, confine defaults and allow explicit document mounts", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "eval-set-paths-"));
  const storage = path.join(temp, "storage");
  const mount = path.join(temp, "mounted-pack");
  process.env.ONTOLOGY_DATA_ROOT = storage;
  const { POST, PATCH } = await import("../../server/src/api/eval-sets/route");
  const { resetDbForTests } = await import("ontology-evaluation-server/lib/db");
  t.after(() => { resetDbForTests(); fs.rmSync(temp, { recursive: true, force: true }); });
  const request = (method: string, body: object) => new Request("http://localhost/api/eval-sets", {
    method, body: JSON.stringify(body),
  });
  const create = (corpus_version: string, docs_root?: string) => POST(request("POST", {
    id: "path-test", name: "Synthetic pack", version: "v1", corpus_version, docs_root,
  }));

  assert.equal((await create("../corpus-other/escaped")).status, 400);
  assert.ok(!fs.existsSync(path.join(storage, "docs/corpus-other")));
  fs.mkdirSync(mount);
  fs.symlinkSync(mount, path.join(storage, "docs/corpus/link"));
  assert.equal((await create("link/escaped")).status, 400);
  assert.ok(!fs.existsSync(path.join(mount, "escaped")));

  const created = await create("v1", "packs/current");
  assert.equal(created.status, 201);
  const { set } = await created.json();
  for (const [raw, message] of [["{",/有效 JSON/],["null",/对象/],['{"id":42}',/评测集/],['{"id":"   "}',/评测集/]] as const) {
    const r = await PATCH(new Request("http://localhost/api/eval-sets",{method:"PATCH",body:raw}));
    assert.equal(r.status,400); assert.match((await r.json()).error,message);
  }
  assert.equal((await PATCH(request("PATCH",{id:set.id,docs_root:null}))).status,400);
  assert.equal((await PATCH(request("PATCH",{id:set.id,lock:"true"}))).status,400);
  assert.equal(set.docs_root, path.join(storage, "packs/current"));
  assert.ok(fs.statSync(path.join(storage, "packs/current")).isDirectory());
  const patch = (docs_root: string, lock = false) => PATCH(request("PATCH", { id: set.id, docs_root, lock }));
  assert.equal((await patch("../escaped")).status,400);
  assert.ok(!fs.existsSync(path.join(temp,"escaped")));
  assert.equal((await (await patch("")).json()).set.docs_root, path.join(storage, "docs/corpus/v1"));
  assert.equal((await (await patch("packs/next")).json()).set.docs_root, path.join(storage, "packs/next"));
  assert.equal((await (await patch(mount, true)).json()).set.docs_root, mount);
  assert.ok((await (await PATCH(request("PATCH",{id:set.id,lock:false}))).json()).set.locked_at);
  assert.equal((await patch("packs/locked")).status, 409);
});
