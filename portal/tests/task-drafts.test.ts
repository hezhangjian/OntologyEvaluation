import assert from "node:assert/strict";
import test from "node:test";
import { decodeDrafts, draftReady, encodeDrafts, type SessionDrafts } from "../src/lib/task-drafts";

test("restored platform drafts keep their own reviewed version, including deselected platforms", () => {
  const old = "a".repeat(64), current = "b".repeat(64);
  const session:SessionDrafts = { selected:["p1"], drafts:{
    p1:{fingerprint:current,mode:"submitted",values:new Map([["Q1","修改后的实际答案"]])},
    p2:{fingerprint:old,mode:"submitted",values:new Map([["Q1","同编号的旧草稿"]])},
    p3:{fingerprint:old,mode:"files",values:new Map()},
  }};
  const restored = decodeDrafts(encodeDrafts(session));
  assert.deepEqual(restored,session);
  assert.equal(draftReady(restored.drafts.p1,current),true);
  assert.equal(draftReady(restored.drafts.p2,current),false);
  assert.equal(draftReady(restored.drafts.p3,current),false);
  assert.throws(() => decodeDrafts('{"selected":["p2"],"drafts":{"p2":{"mode":"files","values":[]}}}'));
});
