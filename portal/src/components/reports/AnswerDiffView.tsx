import { useMemo } from "react";

interface DiffSegment {
  text: string;
  kind: "same" | "added" | "removed";
}

function tokenizeBilingual(input: string): string[] {
  // Split into CJK single chars, Latin/number words, or punctuation/whitespace
  return (
    input.match(
      /[\u4e00-\u9fff]|[A-Za-z0-9._-]+|\s+|[^\sA-Za-z0-9\u4e00-\u9fff]/g,
    ) ?? []
  );
}

function computeTokenDiff(before: string, after: string): DiffSegment[] {
  const a = tokenizeBilingual(before);
  const b = tokenizeBilingual(after);
  // Guard LCS memory for very long answers
  if (a.length * b.length > 60_000) {
    return [{ text: after, kind: "same" }];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from(
    { length: m + 1 },
    () => new Uint16Array(n + 1),
  );
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1;
      } else {
        dp[i]![j] =
          dp[i + 1]![j]! >= dp[i]![j + 1]! ? dp[i + 1]![j]! : dp[i]![j + 1]!;
      }
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ text: b[j]!, kind: "same" });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ text: a[i]!, kind: "removed" });
      i += 1;
    } else {
      raw.push({ text: b[j]!, kind: "added" });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ text: a[i]!, kind: "removed" });
    i += 1;
  }
  while (j < n) {
    raw.push({ text: b[j]!, kind: "added" });
    j += 1;
  }

  // Merge adjacent segments of same kind
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === seg.kind) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

export function AnswerDiffView({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const segments = useMemo(
    () => computeTokenDiff(before, after),
    [before, after],
  );

  return (
    <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>
      {segments.map((seg, idx) => {
        if (seg.kind === "added") {
          return (
            <mark
              key={idx}
              style={{
                background: "var(--color-success-soft)",
                color: "var(--color-success)",
                borderRadius: 3,
                padding: "0 3px",
                marginLeft: 1,
                marginRight: 1,
              }}
            >
              {seg.text}
            </mark>
          );
        }
        if (seg.kind === "removed") {
          return (
            <del
              key={idx}
              style={{
                background: "var(--color-danger-soft)",
                color: "var(--color-danger)",
                borderRadius: 3,
                padding: "0 3px",
                marginRight: 2,
                textDecoration: "line-through",
                opacity: 0.85,
              }}
            >
              {seg.text}
            </del>
          );
        }
        return <span key={idx}>{seg.text}</span>;
      })}
    </div>
  );
}
