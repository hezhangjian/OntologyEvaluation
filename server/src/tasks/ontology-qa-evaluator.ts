import type {
  CreateReportReq,
  DatasetQaPair,
} from '@ontology-evaluation/api/types';
import { callLlmCompletion } from '../settings/llm-client.js';
import type { StoredLlmSettings } from '../settings/llm-store.js';

type ReportItemInput = NonNullable<CreateReportReq['items']>[number];

const BEFORE_MODELING_SYSTEM_PROMPT = [
  'You are an evaluation baseline respondent WITHOUT access to any domain ontology or source contract/document.',
  'Answer the user question concisely based only on general prior knowledge.',
  'Do NOT invent or guess organization-specific thresholds, notice periods, hourly rates, or clause numbers if they are not universally fixed.',
  'Keep the answer concise (1-3 sentences) in the same language as the question.',
].join('\n');

const AFTER_MODELING_SYSTEM_PROMPT = [
  'You are an ontology-grounded Competency Question evaluator.',
  'Answer the user question STRICTLY AND EXCLUSIVELY using the classes, properties, relationships, labels, constraints, and comments defined in the provided OWL/Turtle ontology.',
  'If the ontology captures the relevant entities, relationships, or constraint values, state them accurately and concisely.',
  'If a specific threshold, relationship, or rule is missing from the provided ontology, explicitly state that it is not defined in the generated ontology instead of guessing from external knowledge.',
  'Keep the answer concise (1-4 sentences) in the same language as the question.',
].join('\n');

const DEFAULT_EVAL_CONCURRENCY = 4;

export async function evaluateCompetencyQuestionsWithOntology(params: {
  qaPairs: readonly DatasetQaPair[];
  ontologyText: string;
  llmConfig: StoredLlmSettings;
  signal: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<ReportItemInput[]> {
  const { qaPairs, ontologyText, llmConfig, signal, onProgress } = params;
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const evalConfig: StoredLlmSettings = {
    ...llmConfig,
    temperature: 0,
  };

  const results: ReportItemInput[] = new Array(qaPairs.length);
  let nextIndex = 0;
  let completed = 0;

  const worker = async () => {
    while (!signal.aborted) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= qaPairs.length) {
        return;
      }
      const qa = qaPairs[currentIndex]!;
      const question = (qa.question ?? '').trim();

      const beforeStart = Date.now();
      const beforeAnswer = await callLlmCompletion(
        BEFORE_MODELING_SYSTEM_PROMPT,
        question,
        evalConfig,
        fetchFn,
        signal,
        { responseJson: false },
      );
      const beforeLatencyMs = Date.now() - beforeStart;

      const afterStart = Date.now();
      const afterUserPrompt = [
        '### Generated Ontology (OWL/Turtle)',
        '```turtle',
        ontologyText,
        '```',
        '',
        `### Competency Question\n${question}`,
      ].join('\n');
      const afterAnswer = await callLlmCompletion(
        AFTER_MODELING_SYSTEM_PROMPT,
        afterUserPrompt,
        evalConfig,
        fetchFn,
        signal,
        { responseJson: false },
      );
      const afterLatencyMs = Date.now() - afterStart;

      results[currentIndex] = {
        qaPairId: qa.id,
        question,
        answer: qa.answer,
        beforeAnswer: beforeAnswer.trim(),
        afterAnswer: afterAnswer.trim(),
        beforeLatencyMs,
        afterLatencyMs,
      };

      completed += 1;
      onProgress?.(completed, qaPairs.length);
    }
  };

  const workerCount = Math.min(DEFAULT_EVAL_CONCURRENCY, qaPairs.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return results;
}
