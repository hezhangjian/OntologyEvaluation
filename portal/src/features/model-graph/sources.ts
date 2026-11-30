import type { CaseArtifact, CaseDetail, CaseDocument, CaseRun } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonArtifact, ComparisonDetail, ComparisonMember, ComparisonRun, ComparisonVariant } from "ontology-evaluation-server/shared/comparison-types";
import { dateText, stageLabel } from "../../app/cases/_components";
import { generationReceipt } from "../../app/cases/[id]/compare/receipt";

export type GraphSource = {
  id: string; title: string; label: string; format?: string; content?: string; href?: string; size?: number;
  note?: string; reference?: string; documents?: GraphSource[]; recordedAt?: string; provenance?: Record<string, string>;
};
type Result = GraphSource & { artifact: CaseArtifact; variant?: ComparisonVariant; parsing?: GraphSource; prior?: GraphSource };

function documentFormat(doc: CaseDocument) {
  if (/\.json$/i.test(doc.filename) || doc.mime_type === "application/json") return "json";
  if (/\.ttl$/i.test(doc.filename) || doc.mime_type === "text/turtle") return "ttl";
  if (/\.(md|markdown)$/i.test(doc.filename) || doc.mime_type === "text/markdown") return "markdown";
  if (/\.txt$/i.test(doc.filename) || doc.mime_type === "text/plain") return "text";
}

function documentSources(caseId: string, ids: string[], documents: CaseDocument[]): GraphSource[] {
  return ids.map(id => {
    const doc = documents.find(doc => doc.id === id);
    const href = `/api/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(id)}`;
    if (!doc) return { id: `doc:${id}`, title: `原件 ${id}`, label: "原件不可用", reference: id, note: "这份记录关联的原件不可用；未替换为当前资料。" };
    return { id: `doc:${id}`, title: doc.filename, label: `原件 · ${doc.filename}`, href, reference: id, format: documentFormat(doc), size: doc.size, recordedAt: doc.created_at,
      provenance: { 上传时间: dateText(doc.created_at), ...(doc.sha256 && { SHA256: doc.sha256 }) } };
  });
}

function artifactSource(artifact: CaseArtifact, documents: CaseDocument[], variant?: ComparisonVariant, generated?: { run: ComparisonRun; member: ComparisonMember }, frozen?: ComparisonRun | CaseRun): Result {
  const model = generated?.member.platform?.model_name;
  const stage = stageLabel(artifact.stage);
  const receipt = generated && generationReceipt(generated.member);
  return {
    id: `artifact:${artifact.id}`, title: artifact.title, label: [variant ? (variant.platform_label || variant.name) : artifact.title, variant?.version, stage].filter(Boolean).join(" · "),
    content: artifact.content, format: artifact.format, reference: artifact.id, note: artifact.source_location, recordedAt: artifact.created_at,
    provenance: { ...(variant && { 平台版本: `${variant.name} · ${variant.version}`, 版本标识: variant.id }), 阶段: stage, 保存时间: dateText(artifact.created_at),
      ...(model && { 请求模型: model }), ...(generated && { 生成轮次: `${dateText(generated.run.created_at)} · ${generated.run.id}` }),
      ...(frozen && { 报告轮次: `${dateText(frozen.created_at)} · ${frozen.id}` }),
      ...(receipt && { 生成回执: [receipt.summary, ...receipt.details].join("\n") }) },
    documents: documentSources(artifact.case_id, artifact.source_document_ids, documents), artifact, variant,
  };
}

function generationFor(artifact: ComparisonArtifact, runs: ComparisonRun[]) {
  if (artifact.origin !== "live") return;
  for (const run of runs) {
    if (run.mode !== "live") continue;
    const member = run.members.find(member => member.variant.id === artifact.variant_id && member.provenance === "live" && member.execution_status === "completed" && member.artifacts.some(item => item.id === artifact.id));
    if (member) return { run, member };
  }
}

function parsingFor(artifact: CaseArtifact, candidates: CaseArtifact[], sameGeneration = false) {
  const parsing = candidates.filter(item => item.stage === "parsing" && item.id !== artifact.id && (sameGeneration || item.created_at <= artifact.created_at));
  return parsing.find(item => item.source_document_ids.some(id => artifact.source_document_ids.includes(id))) ?? (sameGeneration ? parsing[0] : undefined);
}

function earlierArtifact<T extends CaseArtifact>(current: T, candidates: T[]) {
  // The API lists newest entries first, including revisions saved in the same second.
  const index = candidates.findIndex(item => item.id === current.id);
  return candidates.find((item, i) => item.stage === current.stage && (index >= 0 ? i > index : item.created_at < current.created_at));
}

function sortedResults(results: Result[]) {
  // Prefer candidates (the main saved output), then the API's order for revisions.
  return results.filter(result => result.artifact.stage !== "parsing").sort((a, b) => Number(b.artifact.stage === "candidates") - Number(a.artifact.stage === "candidates") || b.artifact.created_at.localeCompare(a.artifact.created_at));
}

export function originalSources(data: CaseDetail, comparison: ComparisonDetail | null) {
  const preferred = comparison?.input_document_ids ?? [];
  const available = [...new Set([...preferred, ...data.documents.map(doc => doc.id)])];
  const documents = documentSources(data.case.id, available, data.documents);
  const initialArtifacts = [...data.artifacts].reverse().filter((a, i, all) => all.findIndex(b => a.stage === b.stage) === i);
  const initial = initialArtifacts.map(artifact => artifactSource(artifact, data.documents));
  for (const variant of comparison?.variants ?? []) {
    const saved = comparison!.artifacts.filter(artifact => artifact.variant_id === variant.id);
    const artifact = saved.findLast(item => item.stage === "candidates") ?? saved.at(-1);
    if (!artifact) continue;
    const generated = generationFor(artifact, comparison!.runs);
    initial.push(artifactSource(artifact, generated?.run.snapshot.documents ?? data.documents, generated?.member.variant ?? variant, generated));
  }
  const selected = comparison?.input_selection_explicit ? documents.filter(doc => preferred.includes(doc.reference!)) : documents;
  return { choices: [...documents, ...initial.map(source => ({ ...source, label: `初始保存 · ${source.label}` }))], defaultId: selected.find(doc => doc.format === "json")?.id ?? selected[0]?.id ?? documents.find(doc => doc.format === "json")?.id ?? documents[0]?.id };
}

export function currentResults(data: CaseDetail, comparison: ComparisonDetail | null): Result[] {
  const manual = data.artifacts.map(artifact => {
    const result = artifactSource(artifact, data.documents);
    const older = earlierArtifact(artifact, data.artifacts);
    const parsed = parsingFor(artifact, data.artifacts);
    if (older) result.prior = artifactSource(older, data.documents);
    if (parsed) result.parsing = artifactSource(parsed, data.documents);
    return result;
  });
  const platform = comparison?.artifacts.flatMap(artifact => {
    const variant = comparison.variants.find(item => item.id === artifact.variant_id);
    const generated = generationFor(artifact, comparison.runs);
    const documents = generated?.run.snapshot.documents ?? data.documents;
    const result = artifactSource(artifact, documents, generated?.member.variant ?? variant, generated);
    const parsed = generated ? parsingFor(artifact, generated.member.artifacts, true) : artifact.origin === "manual"
      ? parsingFor(artifact, comparison.artifacts.filter(item => item.variant_id === artifact.variant_id && item.origin === "manual")) : undefined;
    if (parsed) result.parsing = artifactSource(parsed, documents, generated?.member.variant ?? variant, generated);
    const older = earlierArtifact(artifact, comparison.artifacts.filter(item => item.variant_id === artifact.variant_id));
    if (older) {
      const previousGeneration = generationFor(older, comparison.runs);
      result.prior = artifactSource(older, previousGeneration?.run.snapshot.documents ?? data.documents, previousGeneration?.member.variant ?? variant, previousGeneration);
    }
    return [result];
  }) ?? [];
  return sortedResults([...platform, ...manual]);
}

export function frozenComparisonResults(run: ComparisonRun, history: ComparisonRun[]): Result[] {
  const position = history.findIndex(item => item.id === run.id);
  const earlierRounds = history.filter((item, i) => position < 0 ? item.created_at < run.created_at : i > position);
  const results = run.members.flatMap(member => member.artifacts.map(artifact => {
    const generated = generationFor(artifact, [run, ...history]);
    const documents = generated?.run.snapshot.documents ?? run.snapshot.documents;
    const result = artifactSource(artifact, documents, member.variant, generated, run);
    const parsed = generated ? parsingFor(artifact, generated.member.artifacts, true) : parsingFor(artifact, member.artifacts);
    if (parsed) result.parsing = artifactSource(parsed, documents, member.variant, generated, run);
    for (const round of earlierRounds) {
      const priorMember = round.members.find(item => item.variant.id === member.variant.id && item.execution_status === "completed");
      const prior = priorMember?.artifacts.find(item => item.stage === artifact.stage && item.id !== artifact.id && item.created_at <= artifact.created_at);
      if (!prior || !priorMember) continue;
      const priorGeneration = generationFor(prior, history);
      result.prior = artifactSource(prior, priorGeneration?.run.snapshot.documents ?? round.snapshot.documents, priorMember.variant, priorGeneration, round);
      break;
    }
    return result;
  }));
  const sorted = sortedResults(results);
  return sorted.length ? sorted : results;
}

export function frozenCaseResults(run: CaseRun, previous: CaseRun | null): Result[] {
  const results = run.snapshot.artifacts.map(artifact => {
    const result = artifactSource(artifact, run.snapshot.documents, undefined, undefined, run);
    const parsed = parsingFor(artifact, run.snapshot.artifacts);
    const earlier = previous?.snapshot.artifacts.find(item => item.stage === artifact.stage && item.id !== artifact.id);
    if (parsed && parsed.id !== artifact.id) result.parsing = artifactSource(parsed, run.snapshot.documents, undefined, undefined, run);
    if (earlier && previous) result.prior = artifactSource(earlier, previous.snapshot.documents, undefined, undefined, previous);
    return result;
  });
  const sorted = sortedResults(results);
  return sorted.length ? sorted : results;
}

export function leftSources(right: Result, results: Result[], preferPrior: boolean) {
  const documents = right.documents ?? [];
  const parsing = right.parsing && right.parsing.id !== right.id ? right.parsing : undefined;
  const prior = right.prior;
  const choices = [...documents, ...(parsing ? [parsing] : []), ...(prior ? [prior] : []), ...results.filter(item => item.id !== right.id && item.id !== prior?.id)];
  // Never replace an explicitly recorded but unavailable attachment with unrelated material.
  const structured = documents.find(doc => doc.format === "json");
  const defaultId = (preferPrior && !("origin" in right.artifact && right.artifact.origin === "live") && !structured && !documents.some(doc => !doc.href) ? prior?.id : undefined)
    ?? structured?.id ?? documents[0]?.id ?? parsing?.id ?? prior?.id;
  return { choices, defaultId };
}
