import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ApiError, apiFetch, configureApiClient } from '../src/fetcher.ts';

describe('@ontology-evaluation/api fetcher', () => {
  afterEach(() => {
    configureApiClient({
      baseUrl: '',
      headers: undefined,
      fetch: undefined,
    });
  });

  it('normalizes baseUrl, merges headers, and parses JSON responses', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    configureApiClient({
      baseUrl: 'https://api.example.com///',
      headers: { 'X-Client': 'oe-test', 'X-Override': 'global' },
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          headers: new Headers(init?.headers),
        });
        return new Response(JSON.stringify({ ok: true, count: 3 }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      },
    });

    const result = await apiFetch<{ ok: boolean; count: number }>('v1/health', {
      headers: { 'X-Override': 'local' },
    });
    assert.deepEqual(result, { ok: true, count: 3 });
    assert.equal(calls[0]?.url, 'https://api.example.com/v1/health');
    assert.equal(calls[0]?.headers.get('x-client'), 'oe-test');
    assert.equal(calls[0]?.headers.get('x-override'), 'local');
  });

  it('passes absolute URLs through, handles 204, and returns Blob for binary responses', async () => {
    let seenUrl = '';
    configureApiClient({
      baseUrl: 'https://ignored.example.com',
      fetch: async (input) => {
        seenUrl = String(input);
        return new Response(null, { status: 204 });
      },
    });

    const res = await apiFetch<void>('https://other.example.com/ping');
    assert.equal(res, undefined);
    assert.equal(seenUrl, 'https://other.example.com/ping');

    configureApiClient({
      fetch: async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
    });
    const blob = await apiFetch<Blob>('/api/v1/binary');
    assert.equal(blob.size, 4);
  });

  it('throws structured ApiError on JSON errors and malformed JSON bodies', async () => {
    configureApiClient({
      fetch: async () =>
        new Response(JSON.stringify({ message: 'Not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await assert.rejects(
      () => apiFetch('/api/v1/missing'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 404);
        assert.deepEqual(err.data, { message: 'Not found' });
        return true;
      },
    );

    configureApiClient({
      fetch: async () =>
        new Response('<html>Bad Gateway</html>', {
          status: 502,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await assert.rejects(
      () => apiFetch('/api/v1/upstream'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 502);
        assert.equal(err.data, '<html>Bad Gateway</html>');
        return true;
      },
    );

    configureApiClient({
      fetch: async () =>
        new Response('{truncated', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await assert.rejects(
      () => apiFetch('/api/v1/truncated'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 200);
        assert.equal(err.data, '{truncated');
        return true;
      },
    );
  });
});
