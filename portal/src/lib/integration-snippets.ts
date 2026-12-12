import type { IntegrationMode } from "@ontology-evaluation/api/types";

export const ALL_INTEGRATION_MODES: readonly IntegrationMode[] = [
  "mcp",
  "http_sync",
  "http_staged",
  "http_async",
  "push_api",
  "file_upload",
];

export function getDefaultDemoBaseUrl(mode: IntegrationMode): string {
  const serverBase = "http://127.0.0.1:15052";
  if (mode === "http_sync") return `${serverBase}/mock/http-sync`;
  if (mode === "http_staged") return `${serverBase}/mock/http-staged`;
  if (mode === "http_async") return `${serverBase}/mock/http-async`;
  return "";
}

export interface IntegrationDocSpec {
  endpointsSummary: string;
  contractSnippet: string;
  pythonSnippet: string;
}

export function buildIntegrationDoc(
  mode: IntegrationMode,
  options?: {
    baseUrl?: string;
    evaluationId?: string;
    serverUrl?: string;
  },
): IntegrationDocSpec {
  const serverUrl = (options?.serverUrl || "http://127.0.0.1:15052").replace(
    /\/+$/,
    "",
  );
  const baseUrl = (options?.baseUrl || "http://127.0.0.1:8080").replace(
    /\/+$/,
    "",
  );
  const evalId = options?.evaluationId || "eval_xxxxxxxx";

  switch (mode) {
    case "mcp":
      return {
        endpointsSummary: `Streamable HTTP MCP : ${serverUrl}/mcp\nLegacy SSE MCP      : ${serverUrl}/mcp/sse\nLocal Stdio MCP     : pnpm --silent --dir /path/to/OntologyEvaluation mcp\n\nTools: write_report | list_datasets | get_dataset_context | create_dataset | list_reports | get_report`,
        contractSnippet: `// Option A: Streamable HTTP MCP Config (recommended when server is running)
{
  "mcpServers": {
    "ontology-evaluation": {
      "url": "${serverUrl}/mcp"
    }
  }
}

// Option B: Local Stdio MCP Config (works without starting HTTP server)
{
  "mcpServers": {
    "ontology-evaluation": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/OntologyEvaluation", "mcp"]
    }
  }
}`,
        pythonSnippet: `// Example MCP Tool Call -> write_report (writes Before vs After report in one step)
{
  "name": "write_report",
  "arguments": {
    "name": "销售订单本体V2评测",
    "platformName": "DataArts Ontology",
    "modelingSummary": "构建 Customer、SalesOrder 2 类实体及 placedBy 关联关系",
    "items": [
      {
        "question": "订单O101所属大区是什么？",
        "expectedAnswer": "华东大区",
        "beforeAnswer": "未检索到大区字段",
        "afterAnswer": "华东大区"
      },
      {
        "question": "订单O102对应的客户信用等级是什么？",
        "expectedAnswer": "AA",
        "beforeAnswer": "未知",
        "afterAnswer": "AA"
      }
    ]
  }
}
// Tip: Pass "datasetId": "ds_xxxx" to match against an uploaded dataset automatically!`,
      };

    case "http_sync":
      return {
        endpointsSummary: `GET  ${baseUrl}/health    -> { "ok": true }\nPOST ${baseUrl}/evaluate  -> { "answers": [{ "questionId", "beforeAnswer", "afterAnswer" }] }`,
        contractSnippet: `// Request sent by OntologyEvaluation -> POST ${baseUrl}/evaluate
{
  "evaluationId": "${evalId}",
  "files": [
    {
      "id": "file_01",
      "filename": "orders.csv",
      "mimeType": "text/csv",
      "content": "order_id,customer_id,amount\\nO101,C01,128500",
      "downloadUrl": "${serverUrl}/api/v1/datasets/ds_01/files/file_01"
    }
  ],
  "questions": [
    { "id": "q_01", "question": "What is the amount of order O101?" }
  ]
}

// Response expected from your platform
{
  "modelingSummary": "Optional note: built 2 entity classes and 6 relations",
  "answers": [
    {
      "questionId": "q_01",
      "beforeAnswer": "Answer before ontology modeling",
      "afterAnswer": "128500"
    }
  ]
}`,
        pythonSnippet: `# Minimal Python adapter (FastAPI / stdlib http.server)
from http.server import BaseHTTPRequestHandler, HTTPServer
import json

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/health"):
            self._json({"ok": True})

    def do_POST(self):
        if self.path.startswith("/evaluate"):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            files = body["files"]         # Raw files (inline text + downloadUrl)
            questions = body["questions"] # [{"id": "...", "question": "..."}]

            # 1) Run baseline QA before ontology modeling
            # 2) Run ontology modeling on files, then run QA with ontology
            answers = [
                {
                    "questionId": q["id"],
                    "beforeAnswer": run_baseline_qa(files, q["question"]),
                    "afterAnswer": run_ontology_qa(files, q["question"]),
                }
                for q in questions
            ]
            self._json({"answers": answers})

    def _json(self, data):
        raw = json.dumps(data).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(raw)

HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()`,
      };

    case "http_staged":
      return {
        endpointsSummary: `GET  ${baseUrl}/health  -> { "ok": true }\nPOST ${baseUrl}/before  -> Step 1: baseline QA before modeling\nPOST ${baseUrl}/model   -> Step 2: build ontology from files, return sessionId\nPOST ${baseUrl}/after   -> Step 3: QA after modeling with sessionId`,
        contractSnippet: `// Step 1: POST ${baseUrl}/before
// Req:  { "evaluationId": "${evalId}", "files": [...], "questions": [{"id": "q_01", "question": "..."}] }
// Resp: { "answers": [{ "questionId": "q_01", "answer": "baseline answer" }] }

// Step 2: POST ${baseUrl}/model
// Req:  { "evaluationId": "${evalId}", "files": [...] }
// Resp: { "sessionId": "ont_session_1", "modelingSummary": "Extracted 5 concepts" }

// Step 3: POST ${baseUrl}/after
// Req:  { "evaluationId": "${evalId}", "sessionId": "ont_session_1", "files": [...], "questions": [...] }
// Resp: { "answers": [{ "questionId": "q_01", "answer": "ontology-backed answer" }] }`,
        pythonSnippet: `# FastAPI example for 3-step lifecycle (Before -> Model -> After)
from fastapi import FastAPI
app = FastAPI()

@app.get("/health")
def health():
    return {"ok": True}

@app.post("/before")
def before_modeling(req: dict):
    return {"answers": [{"questionId": q["id"], "answer": ask_raw(req["files"], q["question"])} for q in req["questions"]]}

@app.post("/model")
def run_modeling(req: dict):
    session_id = build_ontology(req["files"])
    return {"sessionId": session_id, "modelingSummary": "Ontology built"}

@app.post("/after")
def after_modeling(req: dict):
    return {"answers": [{"questionId": q["id"], "answer": ask_with_ontology(req["sessionId"], q["question"])} for q in req["questions"]]}`,
      };

    case "http_async":
      return {
        endpointsSummary: `GET  ${baseUrl}/health          -> { "ok": true }\nPOST ${baseUrl}/tasks           -> { "taskId": "task_123" } (receives callbackUrl)\nGET  ${baseUrl}/tasks/{taskId}  -> { "status": "running" | "completed", "answers": [...] }`,
        contractSnippet: `// 1. Create async task -> POST ${baseUrl}/tasks
{
  "evaluationId": "${evalId}",
  "files": [...],
  "questions": [{ "id": "q_01", "question": "..." }],
  "callbackUrl": "${serverUrl}/api/v1/evaluations/${evalId}/submissions"
}
// Immediate Response:
{ "taskId": "task_123", "status": "running" }

// 2A. Option A - Polling: GET ${baseUrl}/tasks/task_123
{
  "taskId": "task_123",
  "status": "completed",
  "answers": [{ "questionId": "q_01", "beforeAnswer": "...", "afterAnswer": "..." }]
}

// 2B. Option B - Webhook Callback: POST callbackUrl directly when finished!`,
        pythonSnippet: `# Option B (Webhook push when async background job completes):
import urllib.request, json

def on_modeling_job_done(callback_url: str, answers: list[dict]):
    payload = json.dumps({
        "status": "completed",
        "modelingSummary": "Async ontology build completed",
        "answers": answers,  # [{"questionId": "...", "beforeAnswer": "...", "afterAnswer": "..."}]
    }).encode("utf-8")
    req = urllib.request.Request(callback_url, data=payload, headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req)`,
      };

    case "push_api":
      return {
        endpointsSummary: `1. GET  ${serverUrl}/api/v1/evaluations/${evalId}/packages\n2. POST ${serverUrl}/api/v1/evaluations/${evalId}/submissions`,
        contractSnippet: `# Step 1: Pull source files & questions (no expectedAnswer leaked)
curl -s ${serverUrl}/api/v1/evaluations/${evalId}/packages | jq .

# Step 2: Submit beforeAnswer & afterAnswer to generate the comparison report
curl -X POST ${serverUrl}/api/v1/evaluations/${evalId}/submissions \\
  -H "Content-Type: application/json" \\
  -d '{
    "modelingSummary": "Built ontology locally",
    "answers": [
      {
        "questionId": "q_01",
        "beforeAnswer": "Answer before modeling",
        "afterAnswer": "Answer after modeling"
      }
    ]
  }'`,
        pythonSnippet: `# Run directly on your dev laptop or CI without starting any HTTP server:
import json, urllib.request

SERVER = "${serverUrl}"
EVAL_ID = "${evalId}"

# 1. Pull files and test questions
pkg = json.loads(urllib.request.urlopen(f"{SERVER}/api/v1/evaluations/{EVAL_ID}/packages").read())
files = pkg["files"]
questions = pkg["questions"]

# 2. Run your own pipeline before & after ontology modeling
answers = []
for q in questions:
    answers.append({
        "questionId": q["id"],
        "beforeAnswer": my_baseline_answer(files, q["question"]),
        "afterAnswer": my_ontology_answer(files, q["question"]),
    })

# 3. Push results back -> report is generated automatically
req = urllib.request.Request(
    f"{SERVER}/api/v1/evaluations/{EVAL_ID}/submissions",
    data=json.dumps({"answers": answers}).encode("utf-8"),
    headers={"Content-Type": "application/json"},
)
print(urllib.request.urlopen(req).read().decode("utf-8"))`,
      };

    case "file_upload":
      return {
        endpointsSummary: `Option A: Upload 1 combined CSV/JSON (questionId/question, beforeAnswer, afterAnswer)\nOption B: Upload 2 separate CSV/JSON files (Before Modeling file + After Modeling file)`,
        contractSnippet: `# Format A: Combined CSV (recommended - download template from Evaluation page)
questionId,question,beforeAnswer,afterAnswer
q_01,"What is the total return amount?",Unknown,128500

# Format B: Combined JSON
[
  {
    "questionId": "q_01",
    "beforeAnswer": "Unknown",
    "afterAnswer": "128500"
  }
]`,
        pythonSnippet: `# Or upload via curl command if automating CSV export:
curl -X POST ${serverUrl}/api/v1/evaluations/${evalId}/uploads \\
  -F "combinedFile=@results.csv"`,
      };
  }
}
