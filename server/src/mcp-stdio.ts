import { handleMcpJsonRpcPayload } from "./mcp/mcp-core.js";

// Ensure accidental console.log calls never corrupt stdout JSON-RPC framing
console.log = (...args: unknown[]) => {
  console.error(...args);
};

const remoteServerUrl = process.env.OE_REMOTE_URL?.trim().replace(/\/+$/, "");

async function dispatchPayload(payload: unknown): Promise<unknown> {
  if (remoteServerUrl) {
    const res = await fetch(`${remoteServerUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 202) {
      return null;
    }
    const text = await res.text();
    return text.trim() ? (JSON.parse(text) as unknown) : null;
  }
  return handleMcpJsonRpcPayload(payload);
}

function writeStdioResponse(resp: unknown, useContentLength: boolean): void {
  if (resp === null || resp === undefined) {
    return;
  }
  const json = JSON.stringify(resp);
  if (useContentLength) {
    const byteLen = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function handleRawJsonMessage(
  rawJson: string,
  useContentLength: boolean,
): Promise<void> {
  const trimmed = rawJson.trim();
  if (!trimmed) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeStdioResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON." },
      },
      useContentLength,
    );
    return;
  }

  try {
    const resp = await dispatchPayload(parsed);
    writeStdioResponse(resp, useContentLength);
  } catch (err) {
    process.stderr.write(
      `[ontology-evaluation-mcp] ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
}

let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
let processingChain = Promise.resolve();

function pumpStdinBuffer(): void {
  while (buffer.length > 0) {
    const headerMatch = buffer
      .subarray(0, Math.min(buffer.length, 128))
      .toString("ascii")
      .match(/^Content-Length:\s*(\d+)\r?\n/i);

    if (headerMatch) {
      const crlfEnd = buffer.indexOf("\r\n\r\n");
      const lfEnd = buffer.indexOf("\n\n");
      let headerEnd = -1;
      let sepLen = 0;
      if (crlfEnd !== -1 && (lfEnd === -1 || crlfEnd <= lfEnd)) {
        headerEnd = crlfEnd;
        sepLen = 4;
      } else if (lfEnd !== -1) {
        headerEnd = lfEnd;
        sepLen = 2;
      }
      if (headerEnd === -1) {
        // Wait for complete header
        return;
      }
      const contentLen = Number(headerMatch[1]);
      const totalNeeded = headerEnd + sepLen + contentLen;
      if (buffer.length < totalNeeded) {
        return;
      }
      const msgBytes = buffer.subarray(headerEnd + sepLen, totalNeeded);
      buffer = buffer.subarray(totalNeeded);
      const msgText = msgBytes.toString("utf8");
      processingChain = processingChain.then(() =>
        handleRawJsonMessage(msgText, true),
      );
      continue;
    }

    const newlineIdx = buffer.indexOf(0x0a);
    if (newlineIdx === -1) {
      return;
    }
    const lineBytes = buffer.subarray(0, newlineIdx);
    buffer = buffer.subarray(newlineIdx + 1);
    const lineText = lineBytes.toString("utf8").trim();
    if (!lineText) {
      continue;
    }
    processingChain = processingChain.then(() =>
      handleRawJsonMessage(lineText, false),
    );
  }
}

process.stdin.on("data", (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  pumpStdinBuffer();
});

process.stdin.on("end", () => {
  void processingChain.finally(() => {
    process.exit(0);
  });
});
