export interface ConfidenceInterval {
  low: number;
  high: number;
}

export interface LatencyPercentiles {
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export function wilsonInterval95(
  successes: number,
  total: number,
): ConfidenceInterval {
  if (total <= 0) {
    return { low: 0, high: 0 };
  }
  const k = Math.max(0, Math.min(total, successes));
  const n = total;
  const p = k / n;
  const z = 1.959963984540054;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;

  return {
    low: Number(Math.max(0, center - margin).toFixed(4)),
    high: Number(Math.min(1, center + margin).toFixed(4)),
  };
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i += 1) {
    sum += Math.log(i);
  }
  return sum;
}

function binomialPmfHalf(n: number, k: number): number {
  if (k < 0 || k > n) {
    return 0;
  }
  const logComb = logFactorial(n) - logFactorial(k) - logFactorial(n - k);
  return Math.exp(logComb - n * Math.LN2);
}

export function exactMcNemarPValue(
  improvedCount: number,
  regressedCount: number,
): number {
  const b = Math.max(0, Math.round(improvedCount));
  const c = Math.max(0, Math.round(regressedCount));
  const n = b + c;
  if (n === 0) {
    return 1;
  }

  const minDiscordant = Math.min(b, c);
  let tailProb = 0;
  for (let k = 0; k <= minDiscordant; k += 1) {
    tailProb += binomialPmfHalf(n, k);
  }
  const twoSided = Math.min(1, 2 * tailProb);
  return Number(twoSided.toFixed(6));
}

export function computeLatencyPercentiles(
  samples: readonly number[],
): LatencyPercentiles {
  const valid = samples.filter(
    (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0,
  );
  if (valid.length === 0) {
    return { avgMs: null, p50Ms: null, p95Ms: null };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const avgMs = Math.round(
    sorted.reduce((sum, val) => sum + val, 0) / sorted.length,
  );
  const p50Idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * 0.5) - 1),
  );
  const p95Idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * 0.95) - 1),
  );
  return {
    avgMs,
    p50Ms: Math.round(sorted[p50Idx]!),
    p95Ms: Math.round(sorted[p95Idx]!),
  };
}
