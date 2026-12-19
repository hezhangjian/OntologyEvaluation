import type {
  QualityGateConfig,
  QualityGateConfigInput,
  QualityGateResult,
  ReportSummary,
} from '@ontology-evaluation/api/types';
import { ValidationError } from './errors.js';

export function normalizeQualityGate(
  raw: QualityGateConfigInput | QualityGateConfig | null | undefined,
): QualityGateConfig | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const out: QualityGateConfig = {};
  let hasAny = false;

  if (raw.minAfterAccuracy !== undefined && raw.minAfterAccuracy !== null) {
    const n = Number(raw.minAfterAccuracy);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      throw new ValidationError(
        "Quality gate 'minAfterAccuracy' must be a number between 0 and 1.",
      );
    }
    out.minAfterAccuracy = Number(n.toFixed(4));
    hasAny = true;
  }

  if (raw.minUplift !== undefined && raw.minUplift !== null) {
    const n = Number(raw.minUplift);
    if (!Number.isFinite(n) || n < -1 || n > 1) {
      throw new ValidationError(
        "Quality gate 'minUplift' must be a number between -1 and 1.",
      );
    }
    out.minUplift = Number(n.toFixed(4));
    hasAny = true;
  }

  if (raw.maxRegressions !== undefined && raw.maxRegressions !== null) {
    const n = Number(raw.maxRegressions);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      throw new ValidationError(
        "Quality gate 'maxRegressions' must be a non-negative integer.",
      );
    }
    out.maxRegressions = n;
    hasAny = true;
  }

  if (
    raw.minOntologyQualityScore !== undefined &&
    raw.minOntologyQualityScore !== null
  ) {
    const n = Number(raw.minOntologyQualityScore);
    if (!Number.isFinite(n) || n < 0 || n > 100 || !Number.isInteger(n)) {
      throw new ValidationError(
        "Quality gate 'minOntologyQualityScore' must be an integer between 0 and 100.",
      );
    }
    out.minOntologyQualityScore = n;
    hasAny = true;
  }

  return hasAny ? out : null;
}

export function evaluateQualityGate(
  gate: QualityGateConfig | null | undefined,
  summary: ReportSummary | null | undefined,
  ontologyQualityScore?: number | null,
): QualityGateResult | null {
  if (!gate || !summary) {
    return null;
  }
  const hasMinAfter =
    typeof gate.minAfterAccuracy === 'number' &&
    Number.isFinite(gate.minAfterAccuracy);
  const hasMinUplift =
    typeof gate.minUplift === 'number' && Number.isFinite(gate.minUplift);
  const hasMaxReg =
    typeof gate.maxRegressions === 'number' &&
    Number.isFinite(gate.maxRegressions);
  const hasMinOntScore =
    typeof gate.minOntologyQualityScore === 'number' &&
    Number.isFinite(gate.minOntologyQualityScore);

  if (!hasMinAfter && !hasMinUplift && !hasMaxReg && !hasMinOntScore) {
    return null;
  }

  const reasons: string[] = [];
  const afterAcc = summary.afterAccuracy ?? 0;
  const delta = summary.accuracyDelta ?? 0;
  const regressed = summary.regressedCount ?? 0;

  if (hasMinAfter && afterAcc < gate.minAfterAccuracy!) {
    reasons.push(
      `After accuracy ${(afterAcc * 100).toFixed(1)}% is below threshold ${(gate.minAfterAccuracy! * 100).toFixed(1)}%.`,
    );
  }
  if (hasMinUplift && delta < gate.minUplift!) {
    reasons.push(
      `Accuracy uplift ${(delta * 100).toFixed(1)}pp is below threshold ${(gate.minUplift! * 100).toFixed(1)}pp.`,
    );
  }
  if (hasMaxReg && regressed > gate.maxRegressions!) {
    reasons.push(
      `Regressions (${regressed}) exceed maximum allowed (${gate.maxRegressions!}).`,
    );
  }
  if (hasMinOntScore) {
    if (
      ontologyQualityScore === null ||
      ontologyQualityScore === undefined ||
      !Number.isFinite(ontologyQualityScore)
    ) {
      reasons.push(
        `No generated ontology artifact returned to meet minimum ontology quality score ${gate.minOntologyQualityScore!}/100.`,
      );
    } else if (ontologyQualityScore < gate.minOntologyQualityScore!) {
      reasons.push(
        `Generated ontology quality score ${ontologyQualityScore}/100 is below threshold ${gate.minOntologyQualityScore!}/100.`,
      );
    }
  }

  return {
    configured: true,
    passed: reasons.length === 0,
    reasons,
  };
}
