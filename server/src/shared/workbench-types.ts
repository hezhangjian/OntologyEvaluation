export type EvalLibrary = ReturnType<typeof import("../lib/eval-sets").listEvalSets>;
export type TasksView = ReturnType<typeof import("../api/workbench").answerTaskData>;
export type ResultsView = ReturnType<typeof import("../api/workbench").answerResultData>;
