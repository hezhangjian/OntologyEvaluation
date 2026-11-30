import { useSearchParams } from "react-router";
import type { CaseDetail } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonDetail } from "ontology-evaluation-server/shared/comparison-types";
import { GraphPane, useAttachment } from "./graph-view";
import { diffGraphs } from "./parse";
import { currentResults, leftSources, originalSources, type GraphSource } from "./sources";
import { dateText } from "../../app/cases/_components";

function missingSelection(id: string): GraphSource {
  return { id, title: "所选记录不可用", label: "所选记录不可用", reference: id, note: "所选记录不可用，未替换为其他资料。请选择另一份记录。" };
}

function labeledChoices(choices: GraphSource[]) {
  const counts = new Map<string, number>();
  for (const choice of choices) counts.set(choice.label, (counts.get(choice.label) ?? 0) + 1);
  const revised = choices.map(choice => counts.get(choice.label) === 1 || !choice.recordedAt ? choice : { ...choice, label: `${choice.label} · ${dateText(choice.recordedAt)}` });
  const serial = new Map<string, number>();
  return revised.map((choice, index) => {
    if (!revised.some((other, i) => i !== index && other.label === choice.label)) return choice;
    const n = (serial.get(choice.label) ?? 0) + 1;
    serial.set(choice.label, n);
    return { ...choice, label: `${choice.label} · #${n}` };
  });
}

function SourcePicker({ label, choices, explicit, onChange, automatic }: { label: string; choices: GraphSource[]; explicit: string | null; automatic: string; onChange: (value: string) => void }) {
  return <label className="model-graph-picker">{label}<select className="case-input" value={explicit ?? ""} onChange={event => onChange(event.target.value)}>
    <option value="">{automatic}</option>
    {explicit && !choices.some(option => option.id === explicit) && <option value={explicit}>所选记录不可用</option>}
    {choices.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
  </select></label>;
}

export function OriginalGraph({ data, comparison }: { data: CaseDetail; comparison: ComparisonDetail | null }) {
  const [query, setQuery] = useSearchParams();
  const { choices: originals, defaultId } = originalSources(data, comparison);
  const choices = labeledChoices(originals);
  const explicit = query.get("graph-before");
  const source = choices.find(item => item.id === (explicit ?? defaultId)) ?? (explicit ? missingSelection(explicit) : undefined);
  const preview = useAttachment(source);
  return <section className="case-panel model-graph-workspace" aria-label="建模前图谱"><h3>建模前图谱</h3>
    <GraphPane label="原始输入" source={source} preview={preview} choices={choices.length || explicit ? <SourcePicker label="原始资料 / 初始模型" choices={choices} explicit={explicit} automatic="自动选择原件" onChange={id => {
      const next = new URLSearchParams(query); if (id) next.set("graph-before", id); else next.delete("graph-before"); setQuery(next, { preventScrollReset: true });
    }} /> : undefined} />
  </section>;
}

export function GraphComparison({ results, scope, preferPrior = false, defaultResultId }: { results: ReturnType<typeof currentResults>; scope?: string; preferPrior?: boolean; defaultResultId?: string }) {
  const [query, setQuery] = useSearchParams();
  const suffix = scope ? "-snapshot" : "";
  const leftKey = `graph-left${suffix}`, rightKey = `graph-right${suffix}`;
  const sameScope = !scope || query.get("graph-round") === scope;
  const explicitLeft = sameScope ? query.get(leftKey) : null;
  const explicitRight = sameScope ? query.get(rightKey) : null;
  const result = explicitRight ? results.find(item => item.id === explicitRight) : results.find(item => item.id === defaultResultId) ?? results[0];
  const resultChoices = labeledChoices(results);
  const right = resultChoices.find(item => item.id === result?.id) ?? (explicitRight ? missingSelection(explicitRight) : undefined);
  const { choices: sources, defaultId } = result ? leftSources(result, results, preferPrior) : { choices: [], defaultId: undefined };
  const choices = labeledChoices(sources);
  const left = choices.find(item => item.id === (explicitLeft ?? defaultId)) ?? (explicitLeft ? missingSelection(explicitLeft) : undefined);
  const leftPreview = useAttachment(left);
  const rightPreview = useAttachment(right);
  function change(key: string, value: string) {
    const next = new URLSearchParams(query);
    if (!scope && !next.has("tab")) next.set("tab", "after");
    if (scope && !sameScope) { next.set("graph-round", scope); next.delete(leftKey); next.delete(rightKey); }
    if (value) next.set(key, value); else next.delete(key);
    if (key === rightKey && explicitLeft && choices.some(item => item.id === explicitLeft)) {
      const nextResult = value ? results.find(item => item.id === value) : results.find(item => item.id === defaultResultId) ?? results[0];
      if (!nextResult || !leftSources(nextResult, results, preferPrior).choices.some(item => item.id === explicitLeft)) next.delete(leftKey);
    }
    setQuery(next, { preventScrollReset: true });
  }

  const title = scope ? "本轮快照图谱" : "建模结果对比";
  if (!right && results.length === 0) return <section className="case-panel model-graph-workspace" aria-label={title}><h3>{title}</h3><p className="case-help">{scope ? "本轮没有保存可展示的结果。" : "还没有建模结果。可从资料开始建模，或在下方导入已有本体。"}</p></section>;
  const diff = leftPreview.graph && rightPreview.graph ? diffGraphs(leftPreview.graph, rightPreview.graph) : undefined;
  return <section className="case-panel model-graph-workspace" aria-label={title}>
    <h3>{title}</h3>{scope && <p className="case-help">右侧固定为本轮保存的结果，不随当前版本更新。</p>}
    <div className="model-graph-grid">
      <GraphPane label="左侧对照" source={left} preview={left ? leftPreview : { message: "没有记录可自动展示的来源。可手动选择其他已保存结果作为对照。" }} choices={<SourcePicker label="左侧 · 原始资料 / 对照版本" choices={choices} explicit={explicitLeft} automatic="自动选择来源或早期版本" onChange={id => change(leftKey, id)} />} />
      <GraphPane label="右侧结果" source={right} preview={rightPreview} choices={<SourcePicker label="右侧 · 平台 / 结果版本" choices={resultChoices} explicit={explicitRight} automatic={scope ? "本轮默认结果" : "默认最新结果"} onChange={id => change(rightKey, id)} />} />
    </div>
    {diff === null && <p className="case-help">两侧是不同层次的结构，只展示建模转换，不计算节点增减或质量分。</p>}
    {diff && (diff.length ? <details className="model-graph-raw"><summary>结构差异 · {diff.length} 项（变化不代表改进）</summary><ul className="model-graph-diff">{diff.map(({ kind, category, label }, i) => <li key={i}><strong>{kind}{category}：</strong>{label}</li>)}</ul></details> : <p className="case-help">未发现已识别结构或模型信息的差异；不代表语义等同。</p>)}
  </section>;
}
