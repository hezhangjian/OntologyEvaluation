import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FastifyRequest } from 'fastify';
import {
  ConflictError,
  NotFoundError,
  UpstreamError,
  ValidationError,
  generateId,
  generateSortableId,
} from './errors.js';
import {
  buildContentDisposition,
  resolveServerOrigin,
} from './http-utils.js';
import {
  classifyAnswerChange,
  gradeQaComparisons,
  gradeSingleAnswer,
} from './scorer.js';
import {
  computeLatencyPercentiles,
  exactMcNemarPValue,
  wilsonInterval95,
} from './stats.js';
import {
  assertSafeOutboundUrl,
  isSameHttpOrigin,
  isValidHttpUrl,
  safeOutboundFetch,
} from './url-guard.js';

describe('Shared server utilities', () => {
  it('generates domain IDs and monotonic sortable IDs with structured HTTP errors', () => {
    const id = generateId('eval');
    assert.match(id, /^eval_[0-9a-f]{12}$/);

    const sortable = Array.from({ length: 16 }, () => generateSortableId('qa'));
    const sorted = [...sortable].sort();
    assert.deepEqual(sortable, sorted);

    assert.equal(new ValidationError('bad').statusCode, 400);
    assert.equal(new NotFoundError().statusCode, 404);
    assert.equal(new ConflictError('dup').statusCode, 409);
    assert.equal(new UpstreamError('down').statusCode, 502);
  });

  it('sanitizes download headers and x-forwarded-proto origins', () => {
    const disposition = buildContentDisposition('bad"name;evil\\测试.md');
    assert.ok(!disposition.includes('bad"name'));
    assert.ok(disposition.includes("filename*=UTF-8''"));

    const evilReq = {
      headers: {
        'x-forwarded-proto': 'javascript, https',
        host: 'localhost:15051',
      },
    } as unknown as FastifyRequest;
    assert.equal(resolveServerOrigin(evilReq), 'http://127.0.0.1:15052');

    const httpsReq = {
      headers: {
        'x-forwarded-proto': 'https',
        host: 'eval.example.com',
      },
    } as unknown as FastifyRequest;
    assert.equal(resolveServerOrigin(httpsReq), 'https://eval.example.com');
  });

  it('guards outbound URLs against cloud metadata SSRF and cross-origin secret leaks', async () => {
    assert.equal(isValidHttpUrl('https://example.com'), true);
    assert.equal(isValidHttpUrl('ftp://example.com'), false);
    assert.equal(
      isSameHttpOrigin('http://localhost:8000/a', 'http://localhost:8000/b'),
      true,
    );
    assert.equal(
      isSameHttpOrigin('http://localhost:8000/a', 'http://localhost:8001/a'),
      false,
    );

    for (const blocked of [
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://100.100.100.200/latest/meta-data',
      'http://[fd00:ec2::254]/latest',
      'file:///etc/passwd',
    ]) {
      assert.throws(() => assertSafeOutboundUrl(blocked), ValidationError);
    }

    const seenCalls: Array<{ url: string; auth: string | null }> = [];
    const res = await safeOutboundFetch(
      'https://origin-a.example.com/v1/models',
      {
        headers: {
          Authorization: 'Bearer secret-token',
          'X-Api-Key': 'secret-key',
        },
      },
      async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        seenCalls.push({ url, auth: headers.get('authorization') });
        if (url.startsWith('https://origin-a.example.com')) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://origin-b.example.com/target' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    );
    assert.equal(res.status, 200);
    assert.equal(seenCalls.length, 2);
    assert.equal(seenCalls[0]?.auth, 'Bearer secret-token');
    assert.equal(seenCalls[1]?.auth, null);
  });

  it('computes Wilson 95% confidence intervals, exact McNemar p-values, and latency percentiles', () => {
    const ci = wilsonInterval95(8, 10);
    assert.ok(ci.low > 0.45 && ci.low < 0.8);
    assert.ok(ci.high > 0.8 && ci.high <= 1);
    assert.deepEqual(wilsonInterval95(0, 0), { low: 0, high: 0 });

    assert.equal(exactMcNemarPValue(0, 0), 1);
    assert.ok(exactMcNemarPValue(8, 0) < 0.01);
    assert.equal(exactMcNemarPValue(4, 4), 1);

    const latency = computeLatencyPercentiles([10, 20, 30, 40, 200]);
    assert.equal(latency.avgMs, 60);
    assert.equal(latency.p50Ms, 30);
    assert.equal(latency.p95Ms, 200);
  });

  it('grades bilingual text, numeric matches, negations, and dimension breakdowns', () => {
    assert.equal(gradeSingleAnswer('128,500', 'Total is 128500 USD').status, 'correct');
    assert.equal(gradeSingleAnswer('128,500', 'Total is 128000 USD').status, 'wrong');
    assert.equal(gradeSingleAnswer('SMT-03', '并非SMT-03产线').status, 'wrong');
    assert.equal(gradeSingleAnswer('SMT-03', '问题出在 SMT-03 产线').status, 'correct');

    assert.equal(classifyAnswerChange('wrong', 0, 'correct', 1), 'improved');
    assert.equal(classifyAnswerChange('correct', 1, 'wrong', 0), 'regressed');
    assert.equal(classifyAnswerChange('partial', 0.5, 'partial', 0.55), 'unchanged');

    const { summary, items } = gradeQaComparisons(
      [
        {
          id: 'qa_1',
          question: 'What is the revenue?',
          answer: '128500',
          category: 'aggregation',
          difficulty: 'hard',
        },
        {
          id: 'qa_2',
          question: 'Which line failed?',
          answer: 'SMT-03',
          category: 'lookup',
          difficulty: 'easy',
        },
      ],
      [
        {
          qaPairId: 'qa_1',
          beforeAnswer: 'unknown',
          afterAnswer: '128,500',
          beforeLatencyMs: 120,
          afterLatencyMs: 180,
        },
        {
          qaPairId: 'qa_2',
          beforeAnswer: 'SMT-03',
          afterAnswer: 'SMT-03',
          beforeLatencyMs: 80,
          afterLatencyMs: 90,
        },
      ],
    );

    assert.equal(items.length, 2);
    assert.equal(summary.beforeAccuracy, 0.5);
    assert.equal(summary.afterAccuracy, 1);
    assert.equal(summary.improvedCount, 1);
    assert.equal(summary.avgAfterLatencyMs, 135);
    assert.equal(summary.categoryBreakdown?.length, 2);
  });
});
