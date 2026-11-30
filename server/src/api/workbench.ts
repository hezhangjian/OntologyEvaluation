import { listAttempts, report } from "../lib/answer-report";
import { library } from "../lib/eval-library";
import { listAnswerPlatforms } from "../lib/platforms";
import { questionFingerprint } from "../lib/questions";
import { seedIfEmpty } from "../lib/seed";

export function answerTaskData(selected?: string) {
  seedIfEmpty();
  const { sets, set, questions } = library(selected);
  return {
    sets: sets.map(({ id, name, version, question_count }) => ({ id, name, version, question_count })),
    selection: set ? {
      id: set.id,
      fingerprint: questionFingerprint(set.id, questions),
      questions: questions.map(({ cq_id, question }) => ({ cq_id, question })),
    } : null,
    platforms: listAnswerPlatforms(),
    tasks: listAttempts(),
  };
}

export function answerResultData(selected?: string) {
  seedIfEmpty();
  const tasks = listAttempts();
  const task = selected ? tasks.find(t => t.id === selected) : tasks[0];
  return { tasks, data: task ? report(task.id) : null };
}

export function tasksView(request: Request) {
  const selected = new URL(request.url).searchParams.get("eval_set_id");
  return Response.json(answerTaskData(selected ?? undefined));
}

export function resultsView(request: Request) {
  const selected = new URL(request.url).searchParams.get("task_id");
  return Response.json(answerResultData(selected ?? undefined));
}
