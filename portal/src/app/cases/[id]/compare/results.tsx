import { Link } from "react-router";
import { useState, type FormEvent } from "react";
import {modeLabel} from "ontology-evaluation-server/shared/platform-catalog";
import type { CaseCheckResult, CheckStatus } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonMember, ComparisonRun } from "ontology-evaluation-server/shared/comparison-types";
import {
  CheckBadge, dateText, EmptyState, ErrorNotice, KIND_LABELS,
  Field, jsonBody, request, stageLabel, SummaryCounts, VERDICT_LABELS,
} from "../../_components";
import { RunBadge } from "./ui";
import { generationReceipt, memberMode } from "./receipt";
import { GraphComparison } from "../../../../features/model-graph/graph-workspace";
import { frozenComparisonResults } from "../../../../features/model-graph/sources";

function ChangeLabel({
  current, reference, comparable, prefix,
}: {
  current?: CheckStatus;
  reference?: CheckStatus;
  comparable: boolean;
  prefix: string;
}) {
  if (!comparable) return <span className="text-zinc-400">{prefix}不可直接比较</span>;
  if (!reference || !current) return <span className="text-zinc-400">{prefix}无可比结果</span>;
  let text = "未变化";
  let color = "text-zinc-500";
  if (reference === "fail" && current === "pass") {
    text = "检查改善"; color = "text-emerald-800";
  } else if (reference === "pass" && current === "fail") {
    text = "检查退步"; color = "text-rose-800";
  } else if (reference === "pending" && current === "pass") {
    text = "补齐覆盖"; color = "text-blue-800";
  } else if (reference === "pending" && current === "fail") {
    text = "补齐判定，未通过"; color = "text-amber-800";
  } else if (current === "pending" && reference !== "pending") {
    text = "转为待判断"; color = "text-amber-800";
  }
  return <span className={color}>{prefix}{text}</span>;
}

function outcome(member: ComparisonMember | undefined, ruleId: string): CaseCheckResult | undefined {
  return member?.results.find((result) => result.rule_id === ruleId);
}

function ready(member?: ComparisonMember) {
  return member?.execution_status === "completed" && member.input_matches;
}

function MemberReceipt({ member }: { member: ComparisonMember }) {
  const receipt = generationReceipt(member);
  if (!receipt) return null;
  return <details className="mt-2 break-words [overflow-wrap:anywhere] text-xs leading-6 text-zinc-500">
    <summary className="cursor-pointer text-teal-800">查看生成回执</summary>
    <p>{receipt.summary}</p>
    <ul className="mt-1 space-y-1">{receipt.details.map(line => <li key={line}>{line}</li>)}</ul>
  </details>;
}

function MemberReviews({member, label, url, onSaved}: {
  member: ComparisonMember;
  label: string;
  url: string;
  onSaved: (run: ComparisonRun) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const reviews = member.reviews ?? [];
  const latest = reviews.at(-1);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setSaving(true);
    setFeedback("");
    try {
      const {run} = await request<{run: ComparisonRun}>(url, jsonBody({...fields, variant_id: member.variant.id}, "PATCH"));
      onSaved(run);
      form.reset();
      setFeedback("人工判断已保存。");
    } catch (error) { setFeedback((error as Error).message); }
    finally { setSaving(false); }
  }
  return <div className="mt-4 border-t border-zinc-200 pt-3 text-sm [overflow-wrap:anywhere]">
    <p>人工判断：{latest ? VERDICT_LABELS[latest.verdict] : "尚未提交"}</p>
    <details className="mt-2">
      <summary className="cursor-pointer text-teal-800">补充人工判断</summary>
      <p className="case-help my-3">每次判断都会保留，不改变逐项检查结果。</p>
      {reviews.length > 0 && <ol aria-label="人工判断历史" className="mb-4 space-y-2">{reviews.map(review => <li key={review.id}>
        <strong>{VERDICT_LABELS[review.verdict]}</strong> · {review.reviewer || "未署名"} · <time dateTime={review.created_at}>{dateText(review.created_at)}</time>
        <p className="whitespace-pre-wrap">{review.explanation}</p>
      </li>)}</ol>}
      <form onSubmit={submit} className="space-y-3" aria-label={`${label} 的人工判断`}>
        <Field label="判断"><select className="case-input" name="verdict" defaultValue="inconclusive">{Object.entries(VERDICT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="理由（必填）"><textarea className="case-input" name="explanation" required maxLength={20000} rows={3} /></Field>
        <Field label="复核人（选填）"><input className="case-input" name="reviewer" maxLength={200} /></Field>
        <button className="case-button" disabled={saving}>{saving ? "正在保存…" : "保存人工判断"}</button>
        <p role="status" className="case-help">{feedback}</p>
      </form>
    </details>
  </div>;
}

export default function ComparisonResults({
  run, history = [], previous, base, busy, onRepeat, onReviewed, compact = false, resultLabels,
}: {
  run: ComparisonRun;
  history?: ComparisonRun[];
  previous: ComparisonRun | undefined;
  base: string;
  busy: boolean;
  compact?: boolean;
  resultLabels?: ReadonlyMap<string, string>;
  onRepeat: (run: ComparisonRun) => Promise<void>;
  onReviewed: (run: ComparisonRun) => void;
}) {
  const baseline = run.members.find((member) => member.variant.id === run.baseline_variant_id);
  const baselineArtifact = baseline?.artifacts.find(artifact => artifact.stage === "candidates") ?? baseline?.artifacts.find(artifact => artifact.stage !== "parsing");
  const label = ({ variant }: ComparisonMember) => resultLabels?.get(variant.id) ?? variant.name;
  const sameBenchmark = !!previous && previous.benchmark_hash === run.benchmark_hash;
  const finished = !["queued", "running"].includes(run.status);
  const modes = new Set(run.members.map(memberMode).filter(Boolean));

  return (
    <div className="case-report space-y-5">
      <section className="case-panel !border-teal-200">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            {!compact && <p className="text-xs font-semibold tracking-widest text-teal-700">COMPARISON RECORD</p>}
            <h3 className="mt-2 text-xl font-semibold">{dateText(run.created_at)} 的{run.members.length === 1 ? run.mode === "live" ? "生成与检查" : "结果检查" : "平台对比"}</h3>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
              <RunBadge status={run.status} />
              <span>{run.mode === "live" ? "调用已配置平台生成" : "检查已有结果"}</span>
              <span>{run.trigger === "scheduled" ? "定期执行" : "手动执行"}</span>
              {baseline && <span>基线：{label(baseline)}</span>}
            </div>
          </div>
          <div className="case-no-print flex flex-wrap gap-2">
            <details className="text-sm"><summary className="cursor-pointer text-teal-800">重跑选项</summary><button className="case-button-secondary mt-2" disabled={busy || !finished} onClick={() => void onRepeat(run)}>{run.mode === "live" ? "重新调用平台生成（可能计费）" : "按本轮条件重新检查"}</button></details>
            <a className="case-button" href={base + "/runs/" + encodeURIComponent(run.id) + "/report"}>下载本轮报告</a>
          </div>
        </div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-teal-800">查看本轮共同输入与问题</summary>
          <p className="case-help mt-2">重跑复用本轮资料和要求。要检查修订后的产物，请用「检查已有结果」。</p>
          <div className="mt-4 grid gap-5 border-t border-zinc-100 pt-4 sm:grid-cols-2">
            <div>
              <p className="case-label">对方提出的问题</p>
              <p className="whitespace-pre-wrap text-sm leading-7">{run.snapshot.case.concern}</p>
              <p className="case-label mt-4">期望达到的结果</p>
              <p className="whitespace-pre-wrap text-sm leading-7">{run.snapshot.case.expected_outcome}</p>
            </div>
            <div>
              <p className="case-label">共同原始资料</p>
              {run.snapshot.documents.length === 0 ? <p className="case-help">本轮没有原始附件。</p> : (
                <ul className="space-y-3">
                  {run.snapshot.documents.map((document) => (
                    <li key={document.id}>
                      <a className="text-sm text-teal-800 underline" href={"/api/cases/" + run.case_id + "/documents/" + document.id}>{document.filename}</a>
                      <p className="mt-1 break-all font-mono text-[10px] text-zinc-500">SHA-256 {document.sha256}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </details>
      </section>
      <GraphComparison key={run.id} scope={run.id} results={frozenComparisonResults(run, history)} defaultResultId={baselineArtifact && `artifact:${baselineArtifact.id}`} />
      <ErrorNotice error={run.error} />
      {!finished && (
        <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-7 text-blue-900">
          {run.status === "queued" ? "已加入队列，等待后台评测服务执行。可以离开页面，完成后回来查看。" : "正在逐个平台收集结果。某个平台失败时，其余平台仍会继续。"}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {run.members.map((member) => (
          <section className="case-panel min-w-0 !p-5" key={member.variant.id}>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-semibold">{label(member)}</h4>
              {member.variant.id === run.baseline_variant_id && <span className="case-badge bg-zinc-100 text-zinc-600">本轮基线</span>}
            </div>
            {!compact && <p className="mt-2 text-xs text-zinc-500">{member.variant.platform_label} · {member.variant.version}</p>}
            <p className="mt-3 text-xs text-zinc-600">
              {member.provenance === "live" ? ({completed:"生成成功", failed:"生成失败", running:"生成中", pending:"等待生成"})[member.execution_status] : "使用已存结果"}

              {member.elapsed_ms !== null && " · 处理耗时 " + (member.elapsed_ms / 1000).toFixed(2) + " 秒"}
            </p>
            <MemberReceipt member={member} />
            {member.provenance !== "live" && !member.platform && (
              <p className="mt-2 text-xs leading-6 text-zinc-500">来源配置缺失或来自多个运行，不据当前平台设置推断生成模型。</p>
            )}
            <div className="mt-4">
              {member.execution_status === "failed" ? (
                <p className="text-sm text-rose-800">此平台执行失败</p>
              ) : member.execution_status === "completed" ? (
                run.snapshot.rules.length ? <SummaryCounts summary={member.summary} /> : <p>{member.provenance === "live" ? "生成完成，尚未配置检查规则" : "尚未配置检查规则"}</p>
              ) : <p className="text-sm text-blue-800">{member.execution_status === "running" ? "正在执行…" : "等待执行…"}</p>}
            </div>
            {member.error && <details className="mt-3 text-xs text-rose-800"><summary>查看错误详情</summary><p>{member.error}</p></details>}
            {member.execution_status === "completed" && (
              <p className={"mt-3 text-xs leading-6 " + (member.input_matches ? "text-zinc-500" : "text-amber-800")}>
                {member.input_matches
                  ? member.artifacts.some((artifact) => artifact.origin === "manual")
                    ? "录入时的资料版本一致；手工部分的外部输入由录入者确认。"
                    : "平台产物的输入与本轮共同资料版本一致。"
                  : "产物所用资料与本轮输入不一致，不计算改善或退步。"}
              </p>
            )}
            {finished && member.execution_status === "completed" && <MemberReviews member={member} label={label(member)} url={`${base}/runs/${encodeURIComponent(run.id)}`} onSaved={onReviewed} />}
          </section>
        ))}
      </div>
      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-900">
        下表比较同一批规则是否满足，不把文字匹配、字段存在或平台自报指标当作整体语义质量分。
        “改善／退步”仅针对可比检查项；“待判断 → 通过”标记为补齐覆盖。
        {modes.size > 1 && " 本轮平台使用了不同输入处理模式，解释结论时还需核对各自承担的建模任务。"}
      </p>
      {run.snapshot.rules.length === 0 ? (
        <EmptyState title="本轮未配置检查规则">本轮没有自动检查结论。<Link className="text-teal-800 underline" to={`/cases/${encodeURIComponent(run.case_id)}?tab=checks`}>配置检查规则 →</Link></EmptyState>
      ) : (
        <section className="case-panel !px-0">
          <div className="px-5 pb-5">
            <h3 className="text-lg font-semibold">逐项规则检查</h3>
            <p className="case-help mt-2">
              {previous
                ? sameBenchmark ? "与上一轮使用相同资料和判定规则，可以核对同一版本的检查变化。" : "上一轮资料或规则不同，不直接判断历史改善或退步。"
                : baseline ? "这是首轮记录；平台间以本轮指定版本为基线。" : "这是单版本检查。"}
            </p>
          </div>
          <div className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700" role="region" aria-label="逐项规则检查表格，可横向滚动" tabIndex={0}>
            <table className="case-table comparison-matrix" aria-label="平台检查结果对比矩阵">
              <thead>
                <tr>
                  <th scope="col">共同检查项</th>
                  {run.members.map((member) => (
                    <th scope="col" key={member.variant.id}>
                      <p className="font-semibold text-zinc-800">{label(member)}</p>
                      <p className="mt-1 text-xs">{!compact && member.variant.version}{member.variant.id === run.baseline_variant_id && " · 基线"}</p>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {run.snapshot.rules.map((rule) => (
                  <tr key={rule.id}>
                    <th scope="row" className="!font-normal">
                      <p className="font-medium text-zinc-800">{rule.label}</p>
                      {!compact && <p className="mt-2 text-xs text-zinc-500">{stageLabel(rule.stage)} · {KIND_LABELS[rule.kind]}</p>}
                      {rule.expected && <p className="mt-2 whitespace-pre-wrap break-words text-xs text-zinc-500">{rule.expected}</p>}
                    </th>
                    {run.members.map((member) => {
                      const result = outcome(member, rule.id);
                      const priorMember = previous?.members.find((item) => item.variant.id === member.variant.id);
                      return (
                        <td key={member.variant.id}>
                          {member.execution_status === "failed" ? <span className="text-rose-800">执行失败</span>
                            : result ? <CheckBadge status={result.status} />
                              : <span className="text-zinc-400">等待结果</span>}
                          {result && <p className="mt-2 text-xs leading-6 text-zinc-500">{result.message}</p>}
                          {result && (
                            <div className="mt-3 space-y-1 text-xs leading-5">
                              {baseline && member.variant.id !== run.baseline_variant_id && (
                                <p><ChangeLabel current={result.status} reference={outcome(baseline, rule.id)?.status} comparable={modes.size <= 1 && !!ready(member) && !!ready(baseline)} prefix="对基线：" /></p>
                              )}
                              {previous && (
                                <p>{!priorMember ? <span className="text-blue-800">此版本未参与上一轮</span> : <ChangeLabel current={result.status} reference={outcome(priorMember, rule.id)?.status} comparable={sameBenchmark && !!ready(member) && !!ready(priorMember)} prefix="对上轮：" />}</p>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="case-panel">
        <h3 className="text-lg font-semibold">各平台的中间结果与证据</h3>
        <p className="case-help mt-2">这里展示本轮冻结的产物。之后重新录入或生成，不会修改这些记录。</p>
        <div className="mt-5 space-y-4">
          {run.members.map((member) => (
            <details className="comparison-artifact rounded-xl border border-zinc-200 p-5" key={member.variant.id}>
              <summary className="font-semibold">
                 {label(member)}
                <span className="ml-3 text-xs font-normal text-zinc-500">{member.variant.version} · {member.artifacts.length} 个阶段结果</span>
              </summary>
              {member.variant.notes && <p className="mb-4 whitespace-pre-wrap text-sm leading-7 text-zinc-600">版本说明：{member.variant.notes}</p>}
              {member.platform && (
                <p className="mb-4 text-xs leading-6 text-zinc-500">
                  {member.provenance === "live" ? "本轮配置快照：" : "来源配置快照："}{member.platform.name}
                  {member.platform.model_name && " · 请求模型 " + member.platform.model_name}
                  {typeof member.platform.params?.provider === "string" && " · 提供方 " + member.platform.params.provider}
                  {typeof member.platform.params?.mode === "string" && " · 模式 " + modeLabel(member.platform.params.mode)}
                </p>
              )}
              {member.provenance !== "live" && !member.platform && (
                <p className="mb-4 text-xs leading-6 text-zinc-500">使用已存结果；来源配置缺失或混合，无法归为单一生成配置。各条产物的来源分别标注如下。</p>
              )}
              {member.artifacts.length === 0 ? <p className="text-sm text-zinc-500">本轮未获得可用的阶段产物。</p> : (
                <div className="space-y-6">
                  {member.artifacts.map((artifact) => (
                    <article key={artifact.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold">{stageLabel(artifact.stage)} · {artifact.title}</h4>
                        <span className="text-xs text-zinc-500">{artifact.origin === "live" ? "平台生成" : "手工导入"}</span>
                      </div>
                      <details className="mt-3"><summary className="cursor-pointer text-sm text-teal-800">查看原始结果</summary><pre className="case-code mt-2">{artifact.content}</pre></details>
                      <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-zinc-600">{artifact.explanation || "未补充解释。"}</p>
                      <p className="mt-3 text-xs leading-6 text-zinc-500">
                        证据：{artifact.source_document_ids.map((id) => run.snapshot.documents.find((document) => document.id === id)?.filename || id).join("、") || "未关联文件"}
                        {artifact.source_location && " · " + artifact.source_location}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </details>
          ))}
        </div>
      </section>
      <details className="case-help"><summary className="cursor-pointer">报告标识与指纹</summary><p className="break-all font-mono">输入指纹 {run.input_hash} · 共同评估条件 {run.benchmark_hash} · 轮次 {run.id}</p></details>
    </div>
  );
}
