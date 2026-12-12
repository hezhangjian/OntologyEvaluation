# OntologyEvaluation

<img src="portal/public/ontology-evaluation-icon.svg" alt="OntologyEvaluation" width="96" />

**OntologyEvaluation is a lightweight external evaluation tool for ontology platforms, comparing question-answering performance Before Modeling vs. After Modeling.**

## Quick Start

Requires **Node.js >= 24** and **pnpm**.

```bash
pnpm install
pnpm dev
```

- **Portal UI**: `http://localhost:15051`
- **Server API**: `http://localhost:15052`
- **MCP Endpoint (Streamable HTTP)**: `http://localhost:15052/mcp` (SSE also available at `http://localhost:15052/mcp/sse`)

## MCP Server (Direct Report Writing)

Connect any AI Agent or IDE (Antigravity, Claude Code, Cursor, etc.) to read datasets and write **Before Modeling vs. After Modeling** comparison reports directly via MCP.

### Option A: Streamable HTTP MCP (when `pnpm dev` is running)

```json
{
  "mcpServers": {
    "ontology-evaluation": {
      "url": "http://127.0.0.1:15052/mcp"
    }
  }
}
```

### Option B: Local Stdio MCP (no background server required)

```json
{
  "mcpServers": {
    "ontology-evaluation": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/OntologyEvaluation", "mcp"]
    }
  }
}
```

### Built-in MCP Tools

- `write_report` — Writes or updates a **Before Modeling vs. After Modeling** report in one step (supports standalone `items: [{ question, expectedAnswer, beforeAnswer, afterAnswer }]` or binding to an existing `datasetId` / `evaluationId`, with optional `beforeStatus` / `afterStatus` judgment overrides).
- `list_datasets` / `get_dataset_context` / `create_dataset` — List, read source files & questions, or create datasets via MCP.
- `list_reports` / `get_report` — Query generated comparison reports and scorecards.

## Six R&D Integration Modes

| Mode | When to Use | Protocol | Reference Example |
| --- | --- | --- | --- |
| `mcp` | AI Agents or R&D workflows writing Before/After reports directly | Streamable HTTP `/mcp`, SSE `/mcp/sse`, or Stdio `pnpm --silent mcp` (`write_report`) | Built-in MCP Server |
| `http_sync` | Quick HTTP wrapper or fast online QA | `GET /health` + `POST /evaluate` returning `{ answers: [{ questionId, beforeAnswer, afterAnswer }] }` | `examples/http_sync_adapter.py` |
| `http_staged` | Native 3-step ontology lifecycle | `POST /before` → `POST /model` (returns `sessionId`) → `POST /after` | `examples/http_staged_adapter.py` |
| `http_async` | Long-running ontology build jobs | `POST /tasks` → `{ taskId }`, then `GET /tasks/{taskId}` polling or `POST callbackUrl` webhook | Built-in `/mock/http-async` |
| `push_api` | Internal network, dev laptop, or CI (no port exposure) | `GET /api/v1/evaluations/{id}/packages` → run locally → `POST /api/v1/evaluations/{id}/submissions` | `examples/push_api_runner.py` |
| `file_upload` | Zero-code manual evaluation | Download CSV/JSON template from Evaluation page and upload combined or separate before/after files | Web UI |

## API contracts

See `openapi/ontology-evaluation.yaml` and `openapi/README.md` for REST API contracts.
