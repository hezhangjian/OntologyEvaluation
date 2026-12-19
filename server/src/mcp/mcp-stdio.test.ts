import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const STDIO_ENTRY = join(SERVER_DIR, 'src', 'mcp-stdio.ts');

function runStdioSession(
  input: string,
  dbPath: string,
  extraEnv?: Record<string, string>,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveDone, reject) => {
    const child = spawn(
      process.execPath,
      ['--no-warnings', '--import', 'tsx', STDIO_ENTRY],
      {
        cwd: SERVER_DIR,
        env: {
          ...process.env,
          OE_DB_PATH: dbPath,
          OE_STORAGE_DIR: join(dbPath, '..', 'storage'),
          ...extraEnv,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (status) => resolveDone({ status, stdout, stderr }));
    child.stdin.end(input, 'utf8');
  });
}

describe('Local Stdio MCP Transport (src/mcp-stdio.ts)', () => {
  let tempDir = '';

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oe-mcp-stdio-'));
  });

  after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('handles newline-delimited JSON-RPC initialize, tools/list, and seed_sample_dataset cleanly', async () => {
    const requests =
      [
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            clientInfo: { name: 'stdio-test', version: '1.0.0' },
          },
        }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'seed_sample_dataset',
            arguments: { template: 'data_governance' },
          },
        }),
      ].join('\n') + '\n';

    const proc = await runStdioSession(requests, join(tempDir, 'ndjson.db'));
    assert.equal(proc.status, 0, `Expected exit 0, stderr: ${proc.stderr}`);

    const lines = proc.stdout.trim().split('\n').filter(Boolean);
    assert.equal(
      lines.length,
      3,
      `Expected 3 clean JSON-RPC lines, got:\n${proc.stdout}`,
    );

    const initResp = JSON.parse(lines[0]!) as {
      id: number;
      result: { serverInfo: { name: string } };
    };
    assert.equal(initResp.id, 1);
    assert.ok(initResp.result.serverInfo.name.length > 0);

    const listResp = JSON.parse(lines[1]!) as {
      id: number;
      result: { tools: Array<{ name: string }> };
    };
    assert.equal(listResp.id, 2);
    assert.equal(listResp.result.tools.length, 21);

    const seedResp = JSON.parse(lines[2]!) as {
      id: number;
      result: { structuredContent: { name: string; qaPairCount: number } };
    };
    assert.equal(seedResp.id, 3);
    assert.equal(
      seedResp.result.structuredContent.name,
      'Data Governance SKOS',
    );
    assert.equal(seedResp.result.structuredContent.qaPairCount, 6);
  });

  it('handles Content-Length framed JSON-RPC requests and parse errors cleanly', async () => {
    const pingBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 'p1',
      method: 'ping',
    });
    const badBody = '{not-json';
    const framed =
      `Content-Length: ${Buffer.byteLength(pingBody, 'utf8')}\r\n\r\n${pingBody}` +
      `Content-Length: ${Buffer.byteLength(badBody, 'utf8')}\r\n\r\n${badBody}`;

    const proc = await runStdioSession(framed, join(tempDir, 'framed.db'));
    assert.equal(proc.status, 0, `Expected exit 0, stderr: ${proc.stderr}`);
    assert.ok(proc.stdout.includes('Content-Length:'));
    assert.ok(proc.stdout.includes('"id":"p1"'));
    assert.ok(proc.stdout.includes('-32700'));
  });
});
