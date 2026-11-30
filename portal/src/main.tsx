import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { AppShell } from "./components/app-shell";
import RootLayout from "./app/layout";
import Loading from "./app/loading";
import ErrorPage from "./app/error";
import Home from "./app/page";
import ModelingHome from "./components/modeling-home";
import CasesLayout from "./app/cases/layout";
import Cases from "./app/cases/page";
import Case from "./app/cases/[id]/page";
import Compare from "./app/cases/[id]/compare/page";
import Run from "./app/cases/[id]/runs/[runId]/page";
import Platforms from "./app/platforms/page";
import EvalSets, { loader as evalSetsLoader } from "./app/eval-sets/page";
import Tasks, { loader as tasksLoader } from "./app/tasks/page";
import Results, { loader as resultsLoader } from "./app/results/page";
import "./app/globals.css";
import "./features/model-graph/graph.css";

const router = createBrowserRouter([{
  Component: RootLayout,
  HydrateFallback: () => <AppShell><Loading /></AppShell>,
  children: [{
    ErrorBoundary: ErrorPage,
    children: [
      { index: true, Component: Home },
      { path: "platform-comparison", Component: Home },
      { path: "modeling", Component: ModelingHome },
      { path: "cases", Component: CasesLayout, children: [
        { index: true, Component: Cases },
        { path: ":id", Component: Case },
        { path: ":id/compare", Component: Compare },
        { path: ":id/runs/:runId", Component: Run },
      ] },
      { path: "platforms", Component: Platforms },
      { path: "eval-sets", Component: EvalSets, loader: evalSetsLoader },
      { path: "tasks", Component: Tasks, loader: tasksLoader },
      { path: "results", Component: Results, loader: resultsLoader },
      { path: "*", element: <p role="alert">未找到此页面。</p> },
    ],
  }],
}]);

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
