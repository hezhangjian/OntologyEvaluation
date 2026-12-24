export interface DuplicateCheckQuestion {
  id?: string;
  question?: string;
}

export interface QuestionDuplicateSummary {
  /** All question IDs belonging to a duplicate group (including the first copy). */
  duplicateIds: Set<string>;
  /** Redundant copies after the first occurrence — safe candidates for deduplication. */
  extraDuplicateIds: string[];
  /** Number of duplicate question clusters detected. */
  groupCount: number;
}

export function normalizeQuestionForDedup(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[?？.。!！]+$/g, "")
    .trim();
}

export function detectDuplicateQuestions(
  questions: readonly DuplicateCheckQuestion[],
): QuestionDuplicateSummary {
  const byNorm = new Map<string, string[]>();
  for (const q of questions) {
    if (!q.id || !q.question) continue;
    const norm = normalizeQuestionForDedup(q.question);
    if (!norm) continue;
    const bucket = byNorm.get(norm) ?? [];
    bucket.push(q.id);
    byNorm.set(norm, bucket);
  }

  const duplicateIds = new Set<string>();
  const extraDuplicateIds: string[] = [];
  let groupCount = 0;

  for (const ids of byNorm.values()) {
    if (ids.length < 2) continue;
    groupCount += 1;
    for (let i = 0; i < ids.length; i += 1) {
      duplicateIds.add(ids[i]!);
      if (i > 0) extraDuplicateIds.push(ids[i]!);
    }
  }

  return { duplicateIds, extraDuplicateIds, groupCount };
}
