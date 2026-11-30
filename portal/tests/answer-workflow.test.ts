import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("question ownership, atomic CSV, submitted answers and immutable attempts", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "answer-flow-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  const { resetDbForTests, getDb } = await import("ontology-evaluation-server/lib/db");
  t.after(() => { resetDbForTests(); fs.rmSync(root, { recursive: true, force: true }); });
  const sets = await import("../../server/src/api/eval-sets/route");
  const { writeQuestions, changeQuestion } = await import("ontology-evaluation-server/lib/questions");
  const { createAttempt, retryAttempt } = await import("ontology-evaluation-server/lib/attempts");
  const { report, review } = await import("ontology-evaluation-server/lib/answer-report");
  const { runTask } = await import("ontology-evaluation-server/lib/runner");
  const { savePlatform } = await import("ontology-evaluation-server/lib/platforms");
  const create = async (name: string) => {
    const res = await sets.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ name, lock: true }) }));
    assert.equal(res.status, 201); return (await res.json()).set.id as string;
  };
  const set = await create("检查一"), other = await create("检查二");
  assert.notEqual(set, other);
  const p = savePlatform({ name: "提交平台", platform_id: "submit", adapter_type: "local-manual" });
  const bad = savePlatform({ name: "缺文件", platform_id: "missing", adapter_type: "local-manual" });
  const base = { eval_set_id: set, platform_ids: [bad.id, p.id] };
  assert.throws(() => createAttempt(base), /问题/);
  const csv = '\uFEFF问题编号,问题,标准答案\r\nA,"原问题,含""引号""\n第二行",西门 绿色 入口\r\nB,颜色,\r\nC,时间,明天';
  assert.equal(writeQuestions(set, { csv }), 3);
  assert.throws(() => writeQuestions(set, { csv: "问题编号,问题,标准答案\nD,新题,\nA,重复," }), /第 3 行/);
  assert.throws(() => writeQuestions(set, { eval_set_id: other, question: "跨集" }), /归属/);
  assert.throws(() => writeQuestions(set, { cq_id: "D", question: " " }), /问题/);
  assert.throws(() => writeQuestions(set, { cq_id: "D", question: "x".repeat(30000) }), /长度/);
  const db = getDb();
  const qs = db.prepare("SELECT id,cq_id FROM questions WHERE eval_set_id=? ORDER BY cq_id").all(set) as {id:string; cq_id:string}[];
  assert.equal(qs.length, 3);
  assert.throws(() => changeQuestion(other, qs[0].id, null), /不存在/);
  const readForm = async () => {
    const {sets:options} = await (await sets.GET()).json();
    return options.find((s:{id:string}) => s.id === set).question_fingerprint as string;
  };
  const opened = await readForm();
  const submission = (answers: object[]) => ({ ...base, question_fingerprint:opened, inputs: { [bad.id]: { mode: "files" }, [p.id]: { mode: "submitted", answers } } });
  const attempt = (answers: object[]) => createAttempt(submission(answers));
  assert.throws(() => attempt([{ cq_id: "Z", answer: "未知" }]), /未知/);
  assert.throws(() => attempt([{ cq_id: "A", answer: "重复" }, { cq_id: "A", answer: "" }]), /重复/);
  assert.throws(() => attempt([{ cq_id: "A", answer: " " }]), /实际答案/);
  const id = attempt([{ cq_id: "A", answer: "东门 入口" }, { cq_id: "B", answer: "红色" }]);
  await t.test("in-flight form A conflicts when editor B commits a reference-only change", async () => {
    const tasks = await import("../../server/src/api/tasks/route");
    const editor = await import("../../server/src/api/eval-sets/[id]/questions/[qid]/route");
    const count = () => ["tasks","task_snapshots","task_platforms"].map(t => db.prepare(`SELECT count(*) FROM ${t}`).pluck().get());
    const before = count(), payload = JSON.stringify(submission([{cq_id:"A",answer:"旧草稿"}]));
    // Hold the last bytes of A's real request until B has committed. No sleeps,
    // guessed bad token, or dependency on the server processing arrival order.
    const gate = Promise.withResolvers<void>();
    const body = new ReadableStream({async start(c) { await gate.promise; c.enqueue(new TextEncoder().encode(payload)); c.close(); }});
    const request = {method:"POST",body,duplex:"half"};
    const inFlight = tasks.POST(new Request("http://localhost/api/tasks",request));
    try {
      const edited = await editor.PATCH(new Request("http://localhost",{method:"PATCH",body:JSON.stringify({expected_answer:"东门"})}),
        {params:Promise.resolve({id:set,qid:qs[0].id})});
      assert.equal(edited.status,200);
    } finally { gate.resolve(); }
    const rejected = await inFlight;
    assert.equal(rejected.status,409); assert.match((await rejected.json()).error,/核对/);
    assert.deepEqual(count(),before);
  });
  changeQuestion(set, qs[0].id, { cq_id: "A", question: "已经修改", expected_answer: "东门" });
  changeQuestion(set, qs[1].id, null);
  savePlatform({ name: "新名称" }, p.id);
  await runTask(id);
  const r = report(id);
  assert.equal(r.task.status, "failed");
  assert.deepEqual(r.results.map(x => x.grade), ["wrong", "pending_human", "unanswered"]);
  assert.equal(r.results[0].question, '原问题,含"引号"\n第二行');
  assert.equal(r.results[0].answer_text, "东门 入口");
  assert.equal(r.results[0].expected_answer, "西门 绿色 入口");
  assert.deepEqual(r.summary.map(x => [x.platform_name, x.completed, x.total]), [["缺文件", 0, 3], ["提交平台", 3, 3]]);
  const { GET: exportCsv } = await import("../../server/src/api/results/export/route");
  const csvText = await (await exportCsv(new Request(`http://localhost/?task_id=${id}`))).text();
  assert.match(csvText, /原问题,含""引号""/); assert.doesNotMatch(csvText, /已经修改|新名称/);
  review({ result_id: r.results[0].id, grade: "partial", notes: "也接受东门" });
  await runTask(id);
  const next = retryAttempt(id); assert.notEqual(next, id); await runTask(next);
  assert.equal(report(next).results[0].review_grade, null);
  assert.equal(report(id).results[0].grade, "wrong"); assert.equal(report(id).results[0].review_notes, "也接受东门");

  // Simulate a scoring write failure after the first correct answer.
  const interrupted = createAttempt({eval_set_id:set, platform_ids:[p.id], question_fingerprint:await readForm(), inputs:{[p.id]:{mode:"submitted",answers:[{cq_id:"A",answer:"东门"}]}}});
  db.exec("CREATE TEMP TRIGGER stop_after_first BEFORE INSERT ON results WHEN NEW.cq_id='C' BEGIN SELECT RAISE(FAIL,'synthetic interruption'); END");
  await runTask(interrupted);
  const partial = report(interrupted).summary[0];
  assert.deepEqual([partial.status,partial.completed,partial.total,partial.accuracy],["failed",1,2,0.5]);
});
