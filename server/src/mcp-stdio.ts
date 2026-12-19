import {
  openDatabase,
  openStorage,
  resolveDatabasePath,
  type OpenedStorage,
} from './db/index.js';
import {
  handleMcpJsonRpcPayload,
  initializeMcpContext,
  type McpContext,
} from './mcp/mcp-core.js';

// Redirect accidental console.log calls to stderr so stdout JSON-RPC framing stays intact
console.log = (...args: unknown[]) => {
  console.error(...args);
};

const remoteServerUrl = process.env.OE_REMOTE_URL?.trim().replace(/\/+$/, '');
let remoteSessionId: string | null = null;
let localContext: McpContext | null = null;
let localStorage: OpenedStorage | null = null;

function getOrOpenLocalContext(): McpContext {
  if (localContext) {
    return localContext;
  }
  const dbPath = resolveDatabasePath();
  const db = openDatabase(dbPath);
  const storage = openStorage(dbPath);
  const ctx: McpContext = {
    db,
    dbPath,
    storageDir: storage.storageDir,
  };
  initializeMcpContext(ctx);
  localContext = ctx;
  localStorage = storage;
  return ctx;
}

function closeLocalContext(): void {
  if (localContext) {
    try {
      localContext.db.$client.close();
    } catch {
      // Ignore shutdown close errors
    }
    localContext = null;
  }
  if (localStorage) {
    try {
      localStorage.cleanup();
    } catch {
      // Ignore cleanup errors
    }
    localStorage = null;
  }
}

async function dispatchPayload(payload: unknown): Promise<unknown> {
  if (remoteServerUrl) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (remoteSessionId) {
      headers['Mcp-Session-Id'] = remoteSessionId;
    }
    const res = await fetch(`${remoteServerUrl}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const nextSession = res.headers.get('mcp-session-id');
    if (nextSession) {
      remoteSessionId = nextSession;
    }
    if (res.status === 202) {
      return null;
    }
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Remote MCP server returned HTTP ${res.status}: ${text.slice(0, 200)}`,
      );
    }
    return text.trim() ? (JSON.parse(text) as unknown) : null;
  }
  return handleMcpJsonRpcPayload(getOrOpenLocalContext(), payload);
}

function writeStdioResponse(resp: unknown, useContentLength: boolean): void {
  if (resp === null || resp === undefined) {
    return;
  }
  const json = JSON.stringify(resp);
  if (useContentLength) {
    const byteLen = Buffer.byteLength(json, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function extractRequestId(
  parsed: unknown,
): string | number | null | undefined {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const id = (parsed as Record<string, unknown>).id;
    if (typeof id === 'string' || typeof id === 'number' || id === null) {
      return id;
    }
  }
  return undefined;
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
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON.' },
      },
      useContentLength,
    );
    return;
  }

  try {
    const resp = await dispatchPayload(parsed);
    writeStdioResponse(resp, useContentLength);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[ontology-evaluation-mcp] ${message}\n`);
    const id = extractRequestId(parsed);
    if (id !== undefined) {
      writeStdioResponse(
        {
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message },
        },
        useContentLength,
      );
    }
  }
}

let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
let processingChain = Promise.resolve();

function findHeaderSeparator(buf: Buffer<ArrayBufferLike>): {
  index: number;
  sepLen: number;
} | null {
  const crlfEnd = buf.indexOf('\r\n\r\n');
  const lfEnd = buf.indexOf('\n\n');
  if (crlfEnd !== -1 && (lfEnd === -1 || crlfEnd <= lfEnd)) {
    return { index: crlfEnd, sepLen: 4 };
  }
  if (lfEnd !== -1) {
    return { index: lfEnd, sepLen: 2 };
  }
  return null;
}

function pumpStdinBuffer(): void {
  while (buffer.length > 0) {
    // Support HTTP-style Content-Length framing as well as newline-delimited JSON
    const leadingText = buffer
      .subarray(0, Math.min(buffer.length, 64))
      .toString('ascii');
    if (/^(?:Content-Length|Content-Type):/i.test(leadingText)) {
      const sep = findHeaderSeparator(buffer);
      if (!sep) {
        return;
      }
      const headerBlock = buffer.subarray(0, sep.index).toString('ascii');
      const lengthMatch = headerBlock.match(
        /(?:^|\r?\n)Content-Length:\s*(\d+)/i,
      );
      if (!lengthMatch) {
        buffer = buffer.subarray(sep.index + sep.sepLen);
        continue;
      }
      const contentLen = Number(lengthMatch[1]);
      const totalNeeded = sep.index + sep.sepLen + contentLen;
      if (buffer.length < totalNeeded) {
        return;
      }
      const msgBytes = buffer.subarray(sep.index + sep.sepLen, totalNeeded);
      buffer = buffer.subarray(totalNeeded);
      const msgText = msgBytes.toString('utf8');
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
    const lineText = lineBytes.toString('utf8').trim();
    if (!lineText) {
      continue;
    }
    processingChain = processingChain.then(() =>
      handleRawJsonMessage(lineText, false),
    );
  }
}

process.stdin.on('data', (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  pumpStdinBuffer();
});

process.stdin.on('end', () => {
  void processingChain.finally(() => {
    closeLocalContext();
    process.exit(0);
  });
});
