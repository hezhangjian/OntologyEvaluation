import { getDb, type EvalSetRow, type QuestionRow } from "./db";

export type SetOption = EvalSetRow & {question_count:number};
export function library(selected?: string) {
  const db = getDb();
  const sets = db.prepare(`SELECT es.*, (SELECT count(*) FROM questions q WHERE q.eval_set_id=es.id) AS question_count FROM eval_sets es ORDER BY created_at DESC`).all() as SetOption[];
  const set = selected ? sets.find(s => s.id === selected) : sets[0];
  const questions = set ? db.prepare("SELECT * FROM questions WHERE eval_set_id=? ORDER BY cq_id").all(set.id) as QuestionRow[] : [];
  return {sets,set,questions};
}
