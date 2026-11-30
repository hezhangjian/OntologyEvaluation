export type View = "versions" | "results" | "schedule";

export function comparisonLocation<T extends { id: string }>(search: URLSearchParams, runs: readonly T[]) {
  const requestedView = search.get("view");
  const view: View = requestedView === "results" || requestedView === "schedule" ? requestedView : "versions";
  const runId = search.get("run");
  const activeRun = runId === null ? runs[0] : runs.find(run => run.id === runId);
  return { view, activeRun, invalidRun: runId !== null && !activeRun };
}

export function comparisonSearch(search: URLSearchParams, view: View, runId?: string) {
  const next = new URLSearchParams(search);
  next.set("view", view);
  if (runId !== undefined) next.set("run", runId);
  return next;
}
