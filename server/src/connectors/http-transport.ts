import type { HttpConnectorProtocol } from '@ontology-evaluation/api/types';
import type { SubmittedQaAnswer } from '../shared/scorer.js';
import { safeOutboundFetch } from '../shared/url-guard.js';
import type {
  ConnectorEvaluationPackage,
  ConnectorExecutionCallbacks,
  ConnectorExecutionResult,
  ConnectorProbeResult,
} from './sdk.js';

export interface HttpTransportConfig {
  protocol: HttpConnectorProtocol;
  baseUrl: string;
  apiKey: string;
  timeoutSeconds: number;
  maxRetries: number;
  customHeaders: Record<string, string>;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function readNonNegInt(
  obj: Record<string, unknown>,
  keys: readonly string[],
): number | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return Math.round(val);
    }
  }
  return undefined;
}

export function extractSubmittedAnswers(payload: unknown): ConnectorExecutionResult {
  let rawList: unknown[] = [];
  let modelingSummary = '';
  let ontologyText = '';
  let ontologyFileName = '';

  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (isRecord(payload)) {
    modelingSummary = readStr(payload, [
      'modelingSummary',
      'modeling_summary',
      'ontologySummary',
      'ontology_summary',
      'summary',
    ]);
    ontologyText = readStr(payload, [
      'ontologyText',
      'ontology_text',
      'ontologyTtl',
      'ontology_ttl',
    ]).slice(0, 524288);
    ontologyFileName = readStr(payload, [
      'ontologyFileName',
      'ontologyFilename',
      'ontology_file_name',
      'ontology_filename',
    ]).slice(0, 255);

    if (Array.isArray(payload.answers)) {
      rawList = payload.answers;
    } else if (Array.isArray(payload.results)) {
      rawList = payload.results;
    } else if (Array.isArray(payload.items)) {
      rawList = payload.items;
    }
  }

  const answers: SubmittedQaAnswer[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) {
      continue;
    }
    const qaPairId = readStr(entry, [
      'qaPairId',
      'qa_pair_id',
      'questionId',
      'question_id',
      'id',
    ]);
    const question = readStr(entry, ['question', 'prompt', 'query']);
    const beforeAnswer = readStr(entry, [
      'beforeAnswer',
      'before_answer',
      'before',
      'baselineAnswer',
      'baseline',
    ]);
    const afterAnswer = readStr(entry, [
      'afterAnswer',
      'after_answer',
      'after',
      'ontologyAnswer',
    ]);
    const beforeLatencyMs = readNonNegInt(entry, [
      'beforeLatencyMs',
      'before_latency_ms',
    ]);
    const afterLatencyMs = readNonNegInt(entry, [
      'afterLatencyMs',
      'after_latency_ms',
    ]);
    if (qaPairId || question) {
      answers.push({
        ...(qaPairId ? { qaPairId } : {}),
        ...(question ? { question } : {}),
        beforeAnswer,
        afterAnswer,
        ...(beforeLatencyMs !== undefined ? { beforeLatencyMs } : {}),
        ...(afterLatencyMs !== undefined ? { afterLatencyMs } : {}),
      });
    }
  }

  return {
    answers,
    modelingSummary,
    ...(ontologyText ? { ontologyText } : {}),
    ...(ontologyFileName ? { ontologyFileName } : {}),
  };
}

function extractSingleStageMap(
  payload: unknown,
  stage: 'before' | 'after',
): Map<string, string> {
  const map = new Map<string, string>();
  const stageKeys =
    stage === 'before'
      ? ['answer', 'beforeAnswer', 'before_answer', 'before', 'output']
      : ['answer', 'afterAnswer', 'after_answer', 'after', 'output'];

  let rawList: unknown[] | null = null;
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (isRecord(payload)) {
    if (Array.isArray(payload.answers)) {
      rawList = payload.answers;
    } else if (Array.isArray(payload.results)) {
      rawList = payload.results;
    } else if (isRecord(payload.answers)) {
      for (const [key, val] of Object.entries(payload.answers)) {
        if (val !== undefined && val !== null) {
          map.set(key.trim(), String(val).trim());
        }
      }
      return map;
    }
  }

  if (rawList) {
    for (const item of rawList) {
      if (!isRecord(item)) {
        continue;
      }
      const key =
        readStr(item, [
          'qaPairId',
          'qa_pair_id',
          'questionId',
          'question_id',
          'id',
        ]) || readStr(item, ['question', 'prompt']);
      const val = readStr(item, stageKeys);
      if (key) {
        map.set(key, val);
      }
    }
  }
  return map;
}

const RETRYABLE_HTTP_STATUS = new Set([429, 502, 503, 504]);

class NonRetryableConnectorHttpError extends Error {}

function delay(ms: number, abortSignal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(abortSignal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortSignal?.reason ?? new Error('Aborted'));
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function probeHttpEndpoint(
  config: Pick<HttpTransportConfig, 'baseUrl' | 'apiKey' | 'customHeaders'>,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ConnectorProbeResult> {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/health`;
  const started = Date.now();

  try {
    const response = await safeOutboundFetch(
      targetUrl,
      {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
        headers: {
          ...config.customHeaders,
          Accept: 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
      },
      fetchImpl,
    );
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        latencyMs,
        message: `GET ${targetUrl} returned HTTP ${response.status}.`,
      };
    }
    return {
      ok: true,
      latencyMs,
      message: `Connected to ${targetUrl} (${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message:
        err instanceof Error ? err.message : 'Failed to reach connector endpoint.',
    };
  }
}

async function callConnectorJson(
  config: HttpTransportConfig,
  pathSuffix: string,
  options: {
    method: 'GET' | 'POST';
    body?: unknown;
    timeoutMs: number;
    abortSignal?: AbortSignal;
    onRetry?: (attempt: number, maxRetries: number, reason: string) => void;
    fetchImpl?: typeof globalThis.fetch;
  },
): Promise<{ data: unknown; elapsedMs: number }> {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}${pathSuffix}`;
  const maxRetries = Math.max(0, Math.min(5, config.maxRetries));
  const started = Date.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.abortSignal?.aborted) {
      throw options.abortSignal.reason ?? new Error('Aborted');
    }
    try {
      const signal = options.abortSignal
        ? AbortSignal.any([
            AbortSignal.timeout(options.timeoutMs),
            options.abortSignal,
          ])
        : AbortSignal.timeout(options.timeoutMs);

      const response = await safeOutboundFetch(
        url,
        {
          method: options.method,
          signal,
          headers: {
            ...config.customHeaders,
            Accept: 'application/json',
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        },
        options.fetchImpl ?? globalThis.fetch,
      );

      const text = await response.text();
      const elapsedMs = Math.max(1, Date.now() - started);
      if (!response.ok) {
        const snippet = text.trim().slice(0, 240);
        const message = `${options.method} ${url} failed with HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`;
        if (!RETRYABLE_HTTP_STATUS.has(response.status)) {
          throw new NonRetryableConnectorHttpError(message);
        }
        throw new Error(message);
      }
      if (!text.trim()) {
        return { data: {}, elapsedMs };
      }
      try {
        return { data: JSON.parse(text) as unknown, elapsedMs };
      } catch {
        throw new NonRetryableConnectorHttpError(
          `${options.method} ${url} did not return valid JSON.`,
        );
      }
    } catch (err) {
      lastError = err;
      if (
        err instanceof NonRetryableConnectorHttpError ||
        options.abortSignal?.aborted ||
        attempt >= maxRetries
      ) {
        throw err;
      }
      const backoffMs = Math.min(4000, 250 * 2 ** attempt);
      const reason = err instanceof Error ? err.message : 'Transient error';
      options.onRetry?.(attempt + 1, maxRetries, reason);
      await delay(backoffMs, options.abortSignal);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`${options.method} ${url} failed.`);
}

export async function executeHttpProtocolEvaluation(
  config: HttpTransportConfig,
  pkg: ConnectorEvaluationPackage,
  callbacks: ConnectorExecutionCallbacks,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> {
  const timeoutMs = Math.max(5_000, config.timeoutSeconds * 1000);
  const caseCount = pkg.qaCases.length;
  const baseUrl = config.baseUrl.replace(/\/+$/, '');

  // Include both canonical documents/qaCases and external adapter files/questions keys.
  const filesCompat = pkg.documents.map((doc) => ({
    id: doc.id,
    fileName: doc.fileName,
    filename: doc.fileName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    content: doc.contentText ?? null,
    contentBase64: doc.contentBase64,
  }));
  const questionsCompat = pkg.qaCases.map((qa) => ({
    id: qa.id,
    question: qa.question,
    ...(qa.category ? { category: qa.category } : {}),
    ...(qa.difficulty ? { difficulty: qa.difficulty } : {}),
  }));

  try {
    if (config.protocol === 'sync') {
      callbacks.onLog?.(
        'before_qa',
        'info',
        `Calling sync endpoint POST ${baseUrl}/evaluate with ${pkg.documents.length} document(s) and ${caseCount} QA case(s)...`,
      );
      const { data: payload, elapsedMs } = await callConnectorJson(
        config,
        '/evaluate',
        {
          method: 'POST',
          timeoutMs,
          abortSignal: callbacks.abortSignal,
          fetchImpl,
          onRetry: (attempt, maxRetries, reason) =>
            callbacks.onLog?.(
              'before_qa',
              'warning',
              `Transient /evaluate error (retry ${attempt}/${maxRetries}): ${reason}`,
            ),
          body: {
            evaluationId: pkg.evaluationId,
            runId: pkg.runId,
            documents: pkg.documents,
            qaCases: pkg.qaCases,
            files: filesCompat,
            questions: questionsCompat,
          },
        },
      );
      if (!callbacks.isStillRunning()) {
        return;
      }
      const parsed = extractSubmittedAnswers(payload);
      if (parsed.answers.length === 0) {
        throw new Error(
          'Connector /evaluate response returned zero answers. Expected { answers: [{ qaPairId, beforeAnswer, afterAnswer }] }.',
        );
      }
      callbacks.onLog?.(
        'after_qa',
        'info',
        `Received ${parsed.answers.length} before/after answer pair(s) from /evaluate in ${elapsedMs}ms.`,
      );
      callbacks.onComplete(parsed);
      return;
    }

    if (config.protocol === 'staged') {
      callbacks.onLog?.(
        'before_qa',
        'info',
        `Stage 1/3 [Baseline QA]: POST ${baseUrl}/before (${caseCount} cases)...`,
      );
      const { data: beforePayload, elapsedMs: beforeMs } =
        await callConnectorJson(config, '/before', {
          method: 'POST',
          timeoutMs,
          abortSignal: callbacks.abortSignal,
          fetchImpl,
          body: {
            evaluationId: pkg.evaluationId,
            runId: pkg.runId,
            documents: pkg.documents,
            qaCases: pkg.qaCases,
            files: filesCompat,
            questions: questionsCompat,
          },
        });
      if (!callbacks.isStillRunning()) {
        return;
      }
      const beforeMap = extractSingleStageMap(beforePayload, 'before');
      callbacks.onBeforeStageComplete?.({ beforeMap, elapsedMs: beforeMs });

      callbacks.onLog?.(
        'modeling',
        'info',
        `Stage 2/3 [Ontology Modeling]: POST ${baseUrl}/model (${pkg.documents.length} documents)...`,
      );
      const { data: modelPayload, elapsedMs: modelMs } = await callConnectorJson(
        config,
        '/model',
        {
          method: 'POST',
          timeoutMs,
          abortSignal: callbacks.abortSignal,
          fetchImpl,
          body: {
            evaluationId: pkg.evaluationId,
            runId: pkg.runId,
            documents: pkg.documents,
            files: filesCompat,
          },
        },
      );
      if (!callbacks.isStillRunning()) {
        return;
      }
      const sessionId = isRecord(modelPayload)
        ? readStr(modelPayload, [
            'sessionId',
            'session_id',
            'ontologyId',
            'ontology_id',
            'id',
          ])
        : '';
      const modelingSummary = isRecord(modelPayload)
        ? readStr(modelPayload, [
            'modelingSummary',
            'modeling_summary',
            'ontologySummary',
            'summary',
          ])
        : '';
      const ontologyText = isRecord(modelPayload)
        ? readStr(modelPayload, [
            'ontologyText',
            'ontology_text',
            'ontologyTtl',
            'ontology_ttl',
          ]).slice(0, 524288)
        : '';
      const ontologyFileName = isRecord(modelPayload)
        ? readStr(modelPayload, [
            'ontologyFileName',
            'ontologyFilename',
            'ontology_file_name',
            'ontology_filename',
          ]).slice(0, 255)
        : '';
      callbacks.onModelingStageComplete?.({
        sessionId,
        modelingSummary,
        elapsedMs: modelMs,
      });

      callbacks.onLog?.(
        'after_qa',
        'info',
        `Stage 3/3 [Post-Modeling QA]: POST ${baseUrl}/after${sessionId ? ` (session ${sessionId})` : ''}...`,
      );
      const { data: afterPayload, elapsedMs: afterMs } = await callConnectorJson(
        config,
        '/after',
        {
          method: 'POST',
          timeoutMs,
          abortSignal: callbacks.abortSignal,
          fetchImpl,
          body: {
            evaluationId: pkg.evaluationId,
            runId: pkg.runId,
            sessionId: sessionId || null,
            documents: pkg.documents,
            qaCases: pkg.qaCases,
            files: filesCompat,
            questions: questionsCompat,
          },
        },
      );
      if (!callbacks.isStillRunning()) {
        return;
      }
      const afterMap = extractSingleStageMap(afterPayload, 'after');
      callbacks.onAfterStageComplete?.({ afterMap, elapsedMs: afterMs });

      const perBeforeMs =
        caseCount > 0 ? Math.max(1, Math.round(beforeMs / caseCount)) : undefined;
      const perAfterMs =
        caseCount > 0 ? Math.max(1, Math.round(afterMs / caseCount)) : undefined;

      const combined: SubmittedQaAnswer[] = pkg.qaCases.map((qa) => ({
        qaPairId: qa.id,
        question: qa.question,
        beforeAnswer: beforeMap.get(qa.id) ?? beforeMap.get(qa.question) ?? '',
        afterAnswer: afterMap.get(qa.id) ?? afterMap.get(qa.question) ?? '',
        ...(perBeforeMs !== undefined ? { beforeLatencyMs: perBeforeMs } : {}),
        ...(perAfterMs !== undefined ? { afterLatencyMs: perAfterMs } : {}),
      }));

      callbacks.onComplete({
        answers: combined,
        modelingSummary,
        ...(ontologyText ? { ontologyText } : {}),
        ...(ontologyFileName ? { ontologyFileName } : {}),
      });
      return;
    }

    if (config.protocol === 'async') {
      callbacks.onLog?.(
        'before_qa',
        'info',
        `Submitting async evaluation job POST ${baseUrl}/tasks...`,
      );
      const { data: createPayload, elapsedMs: submitMs } =
        await callConnectorJson(config, '/tasks', {
          method: 'POST',
          timeoutMs: Math.min(timeoutMs, 30_000),
          abortSignal: callbacks.abortSignal,
          fetchImpl,
          body: {
            evaluationId: pkg.evaluationId,
            runId: pkg.runId,
            documents: pkg.documents,
            qaCases: pkg.qaCases,
            files: filesCompat,
            questions: questionsCompat,
            callbackUrl: pkg.callbackUrl,
            ...(pkg.callbackToken ? { callbackToken: pkg.callbackToken } : {}),
          },
        });
      if (!callbacks.isStillRunning()) {
        return;
      }

      if (isRecord(createPayload) && createPayload.status === 'completed') {
        callbacks.onComplete(extractSubmittedAnswers(createPayload));
        return;
      }

      const taskId = isRecord(createPayload)
        ? readStr(createPayload, ['taskId', 'task_id', 'id'])
        : '';
      if (!taskId) {
        throw new Error(
          "Connector POST /tasks must return { taskId: '...' } for async polling or callback.",
        );
      }
      callbacks.onExternalTaskId?.(taskId);
      callbacks.onLog?.(
        'modeling',
        'info',
        `Remote async task '${taskId}' accepted in ${submitMs}ms. Polling status...`,
      );

      const deadline = Date.now() + timeoutMs;
      const pollIntervalMs = fetchImpl === globalThis.fetch && !process.env.OE_DB_PATH ? 800 : 120;
      let pollCount = 0;
      while (Date.now() < deadline) {
        await delay(pollIntervalMs, callbacks.abortSignal);
        if (!callbacks.isStillRunning()) {
          return;
        }
        pollCount += 1;
        const { data: pollPayload, elapsedMs: pollMs } = await callConnectorJson(
          config,
          `/tasks/${encodeURIComponent(taskId)}`,
          {
            method: 'GET',
            timeoutMs: 15_000,
            abortSignal: callbacks.abortSignal,
            fetchImpl,
          },
        );
        if (!callbacks.isStillRunning()) {
          return;
        }
        if (!isRecord(pollPayload)) {
          continue;
        }
        const status = readStr(pollPayload, ['status', 'state']).toLowerCase();
        if (
          status === 'completed' ||
          status === 'succeeded' ||
          status === 'done'
        ) {
          callbacks.onLog?.(
            'after_qa',
            'info',
            `Async task '${taskId}' completed on poll #${pollCount} (${pollMs}ms).`,
          );
          callbacks.onComplete(extractSubmittedAnswers(pollPayload));
          return;
        }
        if (status === 'failed' || status === 'error') {
          const reason =
            readStr(pollPayload, ['errorMessage', 'error', 'message']) ||
            `Async task '${taskId}' reported failure.`;
          throw new Error(reason);
        }
        if (pollCount === 1 || pollCount % 3 === 0) {
          callbacks.onLog?.(
            'modeling',
            'info',
            `Async task '${taskId}' still running (poll #${pollCount})...`,
          );
        }
      }

      throw new Error(
        `Async task '${taskId}' timed out after ${config.timeoutSeconds}s without completing.`,
      );
    }
  } catch (err) {
    if (!callbacks.isStillRunning() || callbacks.abortSignal?.aborted) {
      return;
    }
    callbacks.onFail(
      err instanceof Error ? err.message : 'Connector evaluation execution failed.',
    );
  }
}
