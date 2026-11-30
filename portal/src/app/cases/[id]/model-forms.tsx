import { useRef, useState } from "react";
import { CASE_STAGES, type CaseArtifact, type CaseDocument, type CaseRule, type CaseStage, type RuleKind } from "ontology-evaluation-server/shared/case-types";
import { dateText, ErrorNotice, Field, jsonBody, KIND_LABELS, request, stageLabel } from "../_components";
import { MODEL_FORMATS, MODEL_LIMIT, modelContentError, readModelFile } from "../model-import";
import { draftKey } from "../session";
import { useDraft, useFormLock } from "../use-draft";
import { ruleStage } from "../workflow";

export type OnSaved = (message: string) => Promise<void>;
const modelFields = {
  stage: "candidates" as CaseStage, format: "json" as CaseArtifact["format"], title: "", content: "",
  explanation: "", source_location: "", source_document_ids: [] as string[], revisionOf: "", titleSuggestion: "",
};

export function DraftWarning({ failed }: { failed: boolean }) {
  return failed ? <p className="case-help text-amber-800" role="status">浏览器无法更新本标签页的草稿备份。当前输入仍在，请保存后再刷新或离开。</p> : null;
}

export function Process({ artifacts, documents, base, onSaved, openChecks, preferImport }: {
  artifacts: CaseArtifact[]; documents: CaseDocument[]; base: string; onSaved: OnSaved; openChecks: () => void; preferImport: boolean;
}) {
  const draft = useDraft(draftKey(base, "artifact"), modelFields);
  const { value, update } = draft;
  const [addingOverride, setAdding] = useState<boolean | null>(null);
  const adding = addingOverride ?? ((preferImport && !artifacts.length) || Object.entries(value).some(([name, field]) => field !== modelFields[name as keyof typeof modelFields] && (!Array.isArray(field) || field.length > 0)));
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [savedHere, setSavedHere] = useState(false);
  const draftTitle = useRef<HTMLInputElement>(null);
  const lock = useFormLock();
  const blocked = lock.busy || reading;
  const format = Object.hasOwn(MODEL_FORMATS, value.format) ? value.format : "json";
  const contentIssue = value.content.trim() ? modelContentError(format, value.content) : null;

  async function importFile(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file || blocked) return;
    setReading(true);
    try {
      const imported = await readModelFile(file);
      update({ ...imported, title: !value.title.trim() || value.title === value.titleSuggestion ? imported.title : value.title, titleSuggestion: imported.title });
      setError(null);
    } catch (reason) { setError(`「${file.name}」：${(reason as Error).message}`); }
    finally { setReading(false); }
  }

  function revise(artifact: CaseArtifact) {
    if (blocked) return;
    setAdding(true);
    requestAnimationFrame(() => draftTitle.current?.focus());
    if (value.revisionOf === artifact.id) return;
    if (value.content || value.title || value.explanation || value.source_location || value.source_document_ids.length) {
      setError("当前已有草稿。请先保存，或清空草稿后再从其他版本起稿。");
      return;
    }
    const { stage, format, title, content, explanation, source_location, source_document_ids } = artifact;
    update({ stage, format, title: `${title.slice(0, 192)}（修订）`, content, explanation, source_location, source_document_ids, revisionOf: artifact.id });
    setError(null); setSavedHere(false);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const validation = !value.title.trim() ? "请填写本体名称。" : modelContentError(format, value.content);
    if (validation) { setError(validation); return; }
    if (!lock.begin()) return;
    setError(null);
    try {
      const { stage, title, content, explanation, source_location, source_document_ids } = value;
      await request(`${base}/artifacts`, jsonBody({ stage, title, content, explanation, source_location, source_document_ids: source_document_ids.filter(id => documents.some(doc => doc.id === id)), format }));
      draft.clear(); setSavedHere(true); setAdding(false);
      await onSaved("本体结果已追加保存；已有评估报告不会改变。");
    } catch (reason) { setError((reason as Error).message); }
    finally { lock.end(); }
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="case-help">支持导入 JSON、TTL 或直接粘贴，无需上传原始资料。</p>
      <button className="case-button-secondary" disabled={blocked} onClick={() => setAdding(!adding)}>{adding ? "收起录入" : "导入或粘贴本体"}</button>
    </div>
    <DraftWarning failed={draft.storageFailed} />
    {savedHere && !adding && <div className="case-panel !py-4 flex flex-wrap items-center justify-between gap-3"><p>本体已保存。接下来可设置检查要求，或用已有要求重新检查。</p><button className="case-button-secondary" onClick={openChecks}>查看检查要求</button></div>}
    {adding && <form className="case-panel space-y-4" onSubmit={save}>
      <h4 className="font-semibold">{value.revisionOf ? "修订已保存的结果" : "添加已有本体结果"}</h4>
      <p className="case-help">{value.revisionOf ? "正在编辑副本。只有显式保存才会追加新版本，旧结果和报告均保留。" : "原始资料不是必填项。草稿暂存于当前标签页。"}</p>
      <ErrorNotice error={error} />
      <fieldset disabled={blocked} className="space-y-4">
        <Field label="从文件导入（也可直接粘贴）" help="有效文件会替换当前内容，不会改动已保存的结果。"><input className="case-input" type="file" onChange={event => void importFile(event)} /></Field>
        {reading && <p role="status" className="case-help">正在读取本体文件…</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="本体名称"><input ref={draftTitle} className="case-input" value={value.title} onChange={event => update({ title: event.target.value })} required maxLength={200} /></Field>
          <Field label="内容格式"><select className="case-input" value={format} onChange={event => update({ format: event.target.value as CaseArtifact["format"] })}>{Object.entries(MODEL_FORMATS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        </div>
        <Field label="本体内容"><textarea className="case-input font-mono" rows={8} value={value.content} onChange={event => update({ content: event.target.value })} required maxLength={MODEL_LIMIT} /></Field>
        {contentIssue && <ErrorNotice error={contentIssue} />}
        <details>
          <summary className="cursor-pointer text-sm font-medium text-teal-800">阶段、说明与来源 · {stageLabel(value.stage)}</summary>
          <div className="mt-4 space-y-4">
            <Field label="结果阶段"><StageSelect value={value.stage} onChange={stage => update({ stage })} /></Field>
            <Field label="版本或修订说明（选填）"><textarea className="case-input" rows={2} value={value.explanation} onChange={event => update({ explanation: event.target.value })} maxLength={30_000} /></Field>
            {documents.length > 0 && <fieldset className="space-y-2"><legend className="case-label">引用原始资料（最多 50 份）</legend>{documents.map(doc => <label key={doc.id} className="flex items-start gap-2 break-all text-sm"><input type="checkbox" className="mt-1 accent-teal-700" checked={value.source_document_ids.includes(doc.id)} disabled={!value.source_document_ids.includes(doc.id) && value.source_document_ids.length >= 50} onChange={event => update({ source_document_ids: event.target.checked ? [...value.source_document_ids, doc.id] : value.source_document_ids.filter(id => id !== doc.id) })} />{doc.filename}</label>)}</fieldset>}
            <Field label="证据位置（选填）"><input className="case-input" value={value.source_location} onChange={event => update({ source_location: event.target.value })} maxLength={2000} placeholder="例如：评审材料第 6 页" /></Field>
          </div>
        </details>
        <div className="flex flex-wrap gap-3"><button className="case-button" disabled={blocked}>{lock.busy ? "保存中…" : value.revisionOf ? "保存为新修订" : "保存本体结果"}</button>{value.title || value.content || value.revisionOf ? <button className="case-button-secondary" type="button" onClick={() => { draft.clear(); setError(null); }}>清空草稿</button> : null}</div>
      </fieldset>
    </form>}
    {[...CASE_STAGES].sort((a, b) => Number(b.value === "candidates") - Number(a.value === "candidates")).map(stage => {
      const [latest, ...earlier] = artifacts.filter(a => a.stage === stage.value);
      if (!latest) return null;
      return <details key={stage.value} className="rounded-lg border border-zinc-200 p-3">
        <summary className="cursor-pointer break-words font-medium">{stage.value === "candidates" ? `查看原始结果：${latest.title}` : `查看过程：${stage.label}`} <span className="case-help">共 {earlier.length + 1} 版</span></summary>
        <div className="mt-3 space-y-3">
        <ArtifactView artifact={latest} documents={documents} revise={() => revise(latest)} disabled={blocked} />
        {earlier.length > 0 && <details className="border-t border-zinc-200 pt-4"><summary className="cursor-pointer text-sm text-zinc-600">查看此前 {earlier.length} 版</summary><div className="mt-4 space-y-5">{earlier.map(artifact => <ArtifactView key={artifact.id} artifact={artifact} documents={documents} revise={() => revise(artifact)} disabled={blocked} />)}</div></details>}
        </div>
      </details>;
    })}
  </div>;
}

function ArtifactView({ artifact, documents, revise, disabled }: { artifact: CaseArtifact; documents: CaseDocument[]; revise: () => void; disabled: boolean }) {
  const sources = documents.filter(doc => artifact.source_document_ids.includes(doc.id));
  return <article className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="break-words font-medium">{artifact.title}</p><p className="case-help">{MODEL_FORMATS[artifact.format]} · {dateText(artifact.created_at)}</p></div><button className="case-button-secondary" onClick={revise} disabled={disabled}>以此版本起草修订</button></div>
    <pre className="case-code">{artifact.content}</pre>
    {artifact.explanation && <p className="whitespace-pre-wrap break-words text-sm">{artifact.explanation}</p>}
    {(sources.length > 0 || artifact.source_location) && <p className="case-help break-words">证据：{[...sources.map(doc => doc.filename), artifact.source_location].filter(Boolean).join(" · ")}</p>}
  </article>;
}

function StageSelect({ value, onChange }: { value: CaseStage; onChange: (value: CaseStage) => void }) {
  return <select className="case-input" value={value} onChange={event => onChange(event.target.value as CaseStage)}>{CASE_STAGES.map(s => <option value={s.value} key={s.value}>{s.label}</option>)}</select>;
}

export function Rules({ rules, artifacts, base, onSaved }: { rules: CaseRule[]; artifacts: CaseArtifact[]; base: string; onSaved: OnSaved }) {
  const [editing, setEditing] = useState<CaseRule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggleLock = useFormLock();
  async function toggle(rule: CaseRule) {
    if (!toggleLock.begin()) return;
    setError(null);
    try { await request(`${base}/rules`, jsonBody({ id: rule.id, enabled: !rule.enabled }, "PATCH")); await onSaved(rule.enabled ? "检查要求已停用，历史报告保留。" : "检查要求已启用，将用于下一次检查。"); }
    catch (err) { setError((err as Error).message); }
    finally { toggleLock.end(); }
  }
  return <div className="space-y-4">
    <div><h3 className="text-lg font-semibold">检查要求</h3><p className="case-help mt-1">自动检查只核对指定文字或字段是否存在。业务含义请设为人工判断，在报告中补充结论。</p></div>
    <ErrorNotice error={error} />
    <div hidden={!!editing}><RuleForm base={base} artifacts={artifacts} onSaved={onSaved} /></div>
    {editing && <RuleForm key={editing.id} rule={editing} base={base} artifacts={artifacts} onSaved={onSaved} onClose={() => setEditing(null)} />}
    {rules.map(rule => <article key={rule.id} className="case-panel !py-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="break-words font-medium">{rule.label}</p><p className="case-help mt-1">{rule.enabled ? "已启用" : "已停用"}</p></div><div className="flex gap-2"><button className="case-button-secondary" disabled={!!editing || toggleLock.busy} onClick={() => setEditing(rule)}>编辑</button><button className="case-button-secondary" disabled={!!editing || toggleLock.busy} onClick={() => void toggle(rule)}>{rule.enabled ? "停用" : "启用"}</button></div></div>
      {rule.expected && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-zinc-700">{rule.expected}</p>}
    </article>)}
  </div>;
}

function RuleForm({ rule, base, artifacts, onSaved, onClose }: { rule?: CaseRule; base: string; artifacts: CaseArtifact[]; onSaved: OnSaved; onClose?: () => void }) {
  const draft = useDraft(draftKey(base, rule ? `rule:${rule.id}` : "rule:new"), { stage: rule?.stage ?? "", kind: rule?.kind ?? ("contains" as RuleKind), label: rule?.label ?? "", expected: rule?.expected ?? "" });
  const { value, update } = draft;
  const stage = CASE_STAGES.find(s => s.value === value.stage)?.value ?? ruleStage(artifacts);
  const kind = Object.hasOwn(KIND_LABELS, value.kind) ? value.kind : "contains";
  const [error, setError] = useState<string | null>(null);
  const lock = useFormLock();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.label.trim() || (kind !== "manual" && !value.expected.trim())) { setError("请填写检查名称及所需的检查内容。"); return; }
    if (kind === "json_path") {
      const path = value.expected.trim().split(".");
      if (path.length > 30 || path.some(part => !/^[\p{L}\p{N}_-]+$/u.test(part) || ["__proto__", "constructor", "prototype"].includes(part))) {
        setError("JSON 路径请用点号分隔字段名（如 classes.0.name），最多 30 层，不支持表达式。");
        return;
      }
    }
    if (!lock.begin()) return;
    setError(null);
    try {
      await request(`${base}/rules`, jsonBody({ label: value.label, stage, kind, expected: value.expected, ...(rule ? { id: rule.id } : {}) }, rule ? "PATCH" : "POST"));
      draft.clear();
      await onSaved("检查要求已保存。可在「建模后」检查结果。");
      onClose?.();
    } catch (err) { setError((err as Error).message); }
    finally { lock.end(); }
  }
  return <form className="case-panel space-y-4" onSubmit={submit}>
    <h4 className="font-semibold">{rule ? "编辑检查要求" : "添加检查要求"}</h4>
    <DraftWarning failed={draft.storageFailed} />
    <ErrorNotice error={error} />
    <fieldset disabled={lock.busy} className="space-y-4">
      <Field label="检查名称"><input className="case-input" value={value.label} onChange={e => update({ label: e.target.value })} required maxLength={300} placeholder="例如：包含业务必需概念" /></Field>
      {!rule && <div className="flex flex-wrap gap-2">{([['contains', '查找关键词'], ['manual', '人工核对']] as const).map(([method, label]) => <button className="case-button-secondary aria-pressed:!bg-teal-50 aria-pressed:!border-teal-700" type="button" key={method} aria-pressed={kind === method} onClick={() => update({ kind: method })}>{label}</button>)}</div>}
      <details><summary className="cursor-pointer text-sm text-teal-800">检查方式与阶段</summary><div className="mt-2 grid gap-4 sm:grid-cols-2"><Field label="检查哪个阶段"><StageSelect value={stage} onChange={next => update({ stage: next })} /></Field><Field label="如何检查"><select className="case-input" value={kind} onChange={event => update({ kind: event.target.value as RuleKind })}>{Object.entries(KIND_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field></div></details>
      <Field label={kind === "json_path" ? "JSON 字段路径" : kind === "manual" ? "人工判定依据（选填）" : "要匹配的文字"} help={kind === "json_path" ? "使用点分隔字段名，例如 model.entities；不检查字段值是否正确。" : kind === "manual" ? "本项会标记为待判断，请在报告中复核。" : "精确匹配原文，区分大小写；不会理解同义词、因果或否定。"}><textarea className="case-input" rows={2} required={kind !== "manual"} maxLength={5000} value={value.expected} onChange={event => update({ expected: event.target.value })} /></Field>
      <div className="flex flex-wrap gap-3"><button className="case-button">{lock.busy ? "保存中…" : "保存检查要求"}</button>{onClose && <button className="case-button-secondary" type="button" onClick={onClose}>收起编辑</button>}</div>
    </fieldset>
  </form>;
}
