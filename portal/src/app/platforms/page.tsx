import { Link, useSearchParams } from "react-router";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui";
import { useFormLock } from "../cases/use-draft";
import { autoOntologyParams } from "./auto-ontology";
import { PLATFORM_TYPES, generationMode, supportsComparisonAdapter, platformType, modeLabel } from "ontology-evaluation-server/shared/platform-catalog";

type Platform = {
  id: string; platform_id: string; name: string; adapter_type: string;
  endpoint: string | null; model_name: string | null;
  secret_env_name: string | null; params_json: string | null;
};
type Connection = { ok: boolean; message: string; version?: string; capabilities?: string[] };
type Form = {
  id: string; platform_id: string; name: string; adapter_type: string;
  endpoint: string; model_name: string; secret_env_name: string; params: string;
};
const INPUT = "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm focus:outline-2 focus:outline-teal-600 disabled:bg-zinc-100";
const BUTTON = "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-800 hover:border-teal-500 disabled:opacity-50";
const autoAdapter = "auto-ontology-bridge";
const autoEndpoint = "http://127.0.0.1:8766";
const adapterLabel = (adapter: string) => adapter === autoAdapter ? "Auto-Ontology" : platformType(adapter)?.label;
const defaultEndpoint = (adapter: string) => adapter === autoAdapter ? autoEndpoint : adapter === "semantica-bridge" ? "http://127.0.0.1:8765" : "";
function freshForm(adapter = "local-manual"): Form {
  return {
    id: "", platform_id: "",
    name: adapter === autoAdapter || adapter === "semantica-bridge" ? adapterLabel(adapter) ?? "" : "", adapter_type: adapter,
    endpoint: defaultEndpoint(adapter),
    model_name: "", secret_env_name: "",
    params: JSON.stringify(platformType(adapter)?.default_params ?? {}, null, 2),
  };
}
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `操作失败（${response.status}）`);
  return data as T;
}
function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="block space-y-1.5"><span className="text-sm font-medium text-zinc-700">{label}</span>{children}{hint && <span className="block text-xs leading-6 text-zinc-500">{hint}</span>}</label>;
}

export default function PlatformsPage() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [form, setForm] = useState<Form>(() => freshForm());
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const saveLock = useFormLock();
  const saving = saveLock.busy;
  const [query] = useSearchParams();
  const evalSetId = query.get("eval_set_id"), caseId = query.get("case_id");
  const returnHref = caseId && caseId !== "." && caseId !== ".."
    ? `/cases/${encodeURIComponent(caseId)}?tab=materials`
    : evalSetId ? "/tasks?" + new URLSearchParams({eval_set_id: evalSetId}) : "/tasks";
  const [customEmpty, setCustomEmpty] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [connections, setConnections] = useState<Record<string, Connection>>({});
  useEffect(() => {
    let active = true;
    api<{ platforms: Platform[] }>("/api/platforms")
      .then((data) => { if (active) setPlatforms(data.platforms); })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);
  function edit(platform: Platform) {
    setCustomEmpty(false);
    const editable = JSON.parse(platform.params_json || "{}");
    if (platform.adapter_type === "semantica-bridge" && platform.model_name) editable.model = platform.model_name;
    setForm({
      ...platform, endpoint: platform.endpoint ?? "", model_name: platform.model_name ?? "",
      secret_env_name: platform.secret_env_name ?? "", params: JSON.stringify(editable, null, 2),
    });
    setError(null); setMessage(null);
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saveLock.begin()) return;
    setError(null); setMessage(null);
    try {
      let params: unknown;
      try { params = JSON.parse(form.params); } catch { throw new Error("参数需要填写有效 JSON"); }
      let model = form.model_name;
      if (form.adapter_type === "semantica-bridge" && params && typeof params === "object" && !Array.isArray(params)) {
        const {model: chosen, ...bridgeParams} = params as Record<string, unknown>;
        if (chosen !== undefined && typeof chosen !== "string") throw new Error("模型名称须为文本");
        model = chosen ?? "";
        params = bridgeParams;
      }
      if (form.adapter_type === autoAdapter) {
        model = model.trim();
        if (!model) throw new Error("请明确填写 OpenAI 模型名称。");
        params = autoOntologyParams(params);
      }
      const { platform } = await api<{ platform: Platform }>(form.id ? `/api/platforms/${form.id}` : "/api/platforms", {
        method: form.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, model_name: model, params }),
      });
      setPlatforms((previous) => previous.some((item) => item.id === platform.id)
        ? previous.map((item) => item.id === platform.id ? platform : item) : [platform, ...previous]);
      edit(platform);
      setConnections((previous) => { const next = { ...previous }; delete next[platform.id]; return next; });
      setMessage(platform.adapter_type === "local-manual" ? "已保存。现在可在答题评测中选择这个平台。" : "配置已保存。可测试连接，再到案例的平台对比中添加平台版本。");
    } catch (reason) { setError((reason as Error).message); }
    finally { saveLock.end(); }
  }
  async function health(platform: Platform) {
    setChecking(platform.id);
    try {
      const result = await api<Connection>(`/api/platforms/${platform.id}/health`, { method: "POST" });
      setConnections((previous) => ({ ...previous, [platform.id]: result }));
    } catch (reason) {
      setConnections((previous) => ({ ...previous, [platform.id]: { ok: false, message: (reason as Error).message } }));
    } finally { setChecking(null); }
  }
  let params: Record<string, unknown> | null = null;
  try { const parsed = JSON.parse(form.params); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) params = parsed; } catch { /* Preserve the unfinished JSON until the user fixes it. */ }
  function changeParams(changes: Record<string, unknown>) {
    if (params) setForm({...form, params: JSON.stringify({...params, ...changes}, null, 2)});
  }
  const semantica = form.adapter_type === "semantica-bridge";
  const auto = form.adapter_type === autoAdapter;
  const mode = generationMode({ adapter_type: form.adapter_type, params: params ?? {} });
  const custom = customEmpty || Boolean(params?.provider || params?.model);
  const returnLabel = returnHref.startsWith("/cases/") ? "返回案例生成与检查 →" : "前往答题评测 →";
  return <div className="space-y-6">
    <PageHeader title="平台设置" description="选择资料类型和服务地址。保存后回到案例，添加一个平台版本即可生成。" action={saving ? <span className={`${BUTTON} opacity-50`} aria-disabled="true">{returnLabel}</span> : <Link className={BUTTON} to={returnHref}>{returnLabel}</Link>} />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {PLATFORM_TYPES.map((item) => <button key={item.id} disabled={saving} className={`rounded-xl border p-5 text-left transition disabled:opacity-50 ${form.adapter_type === item.id && !form.id ? "border-teal-500 bg-teal-50" : "border-zinc-200 bg-white hover:border-teal-400"}`} onClick={() => { setCustomEmpty(false); setForm(freshForm(item.id)); setError(null); setMessage(null); }}>
        <span className="font-semibold">{adapterLabel(item.id)}</span><span className="mt-2 block text-xs leading-6 text-zinc-600">{item.description}</span>
      </button>)}
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</p>}
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_420px]">
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">已配置的平台</h2>
        {platforms.length === 0 && <p className="rounded-xl border border-dashed p-6 text-sm text-zinc-500">还没有平台配置。已有结果可直接在案例中导入，不要求连接服务。</p>}
        {platforms.map((platform) => {
          const descriptor = platformType(platform.adapter_type); const connection = connections[platform.id];
          return <article className="rounded-xl border border-zinc-200 bg-white p-5" key={platform.id}>
            <div className="flex flex-wrap justify-between gap-3"><div className="min-w-0 break-words"><h3 className="font-semibold">{platform.name}</h3><p className="mt-1 text-xs text-zinc-500">{adapterLabel(platform.adapter_type) ?? "其他平台"}</p></div><span className="h-fit rounded-md bg-zinc-100 px-2 py-1 text-xs text-zinc-600">{descriptor?.supports_comparison ? "建模生成与对比" : "答题评测"}</span></div>
             {platform.model_name && <p className="mt-2 text-xs text-zinc-500">{platform.adapter_type === autoAdapter ? "单表术语提取的请求模型" : "模型"}：{platform.model_name}</p>}
            <div className="mt-4 flex gap-2"><button className={BUTTON} disabled={saving} onClick={() => edit(platform)}>编辑配置</button><button className={BUTTON} disabled={saving || checking !== null} onClick={() => void health(platform)}>{checking === platform.id ? "正在检查…" : "测试连接"}</button></div>
            {connection ? <div role="status" className={`mt-4 rounded-lg p-3 text-xs leading-6 ${connection.ok ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}><p>{connection.message}</p>{connection.version && <p>服务版本：{connection.version}</p>}{connection.capabilities?.length ? <p>能力：{connection.capabilities.map(c => ["graph_to_ontology", "text_to_ontology", "schema_to_terms"].includes(c) ? modeLabel(c) : c).join("、")}</p> : null}{connection.ok && platform.adapter_type === autoAdapter && <p>连接就绪不代表已经成功调用付费模型。</p>}</div> : <p className="mt-3 text-xs text-zinc-400">尚未测试连接；保存配置不代表平台已经运行。</p>}
          </article>;
        })}
      </section>
      <section className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="mb-5 flex justify-between gap-2"><h2 className="text-lg font-semibold">{form.id ? "编辑平台配置" : "新增平台配置"}</h2>{form.id && <button className="text-xs text-teal-800 underline disabled:opacity-50" disabled={saving} onClick={() => setForm(freshForm())}>新增另一个</button>}</div>
        <form onSubmit={save}>
          <fieldset className="space-y-4" disabled={saving}>
           <Field label="接入方式"><select className={INPUT} value={form.adapter_type} onChange={(event) => {
             const adapter = event.target.value;
             setForm(current => {
               const preset = freshForm(adapter);
               const bridgeChanged = adapter === autoAdapter || current.adapter_type === autoAdapter;
               return { ...current, adapter_type: adapter, params: preset.params,
                 ...(bridgeChanged ? { name: current.name && current.name !== adapterLabel(current.adapter_type) ? current.name : preset.name,
                   endpoint: preset.endpoint, model_name: "", secret_env_name: "" } : {}) };
             });
           }}>{PLATFORM_TYPES.map((item) => <option key={item.id} value={item.id}>{adapterLabel(item.id)}</option>)}</select></Field>
          <Field label="显示名称"><input className={INPUT} value={form.name} required maxLength={200} placeholder={form.adapter_type === "local-manual" ? "例如 我的答题平台" : "例如 Semantica / 自研建模平台"} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
           {supportsComparisonAdapter(form.adapter_type) && <Field label="评测服务地址" hint={auto ? "填写本项目 Auto-Ontology bridge 地址，不是 NVIDIA 网页或 OpenAI API 地址。" : semantica ? "填写本项目 Semantica bridge 的地址，不能直接填写 Explorer 地址。" : "服务需提供 /health 和 /evaluate，并实现本项目的评测协议。"}><input className={INPUT} type="url" required value={form.endpoint} onChange={(event) => setForm({ ...form, endpoint: event.target.value })} placeholder={auto ? autoEndpoint : "http://127.0.0.1:8765"} /></Field>}
           {auto && <>
             <div className="rounded-lg bg-teal-50 p-3 text-xs leading-6 text-teal-900">
               <p className="font-medium">{modeLabel("schema_to_terms")}</p>
               <p>仅接收一份单表结构 JSON，列名不能带首尾空白，返回原生术语与字段显示名映射。不执行完整语义编译、跨表关系推断、OWL 校验或问答。</p>
               <a className="underline" href="/api/examples/sales-order-schema" download>下载示例表结构 JSON</a>
             </div>
             <Field label="单表术语提取的 OpenAI 模型" hint="必填；实际模型以提供方回执为准。OpenAI 密钥只配置在 bridge 端。保存和测试连接都不会调用模型。"><input className={INPUT} value={form.model_name} required onChange={event => setForm({ ...form, model_name: event.target.value })} /></Field>
           </>}
          {semantica && <fieldset disabled={!params} className="space-y-4">
            <Field label="生成任务"><select className={INPUT} value={String(mode)} onChange={e => changeParams({mode: e.target.value})}>{["text_to_ontology", "graph_to_ontology"].map(m => <option value={m} key={m}>{modeLabel(m)}</option>)}</select></Field>
            {mode === "graph_to_ontology" ? <p className="text-sm text-zinc-600">无需模型。使用已整理的实体关系 JSON，不会进行文本抽取。</p> : <>
              <Field label="模型设置" hint="默认模型由服务在每次运行时决定。自定义并填写模型名称可固定请求的模型；实际使用的模型以生成回执为准。"><select className={INPUT} value={custom ? "custom" : "default"} onChange={e => {setCustomEmpty(e.target.value === "custom"); if (e.target.value === "default") changeParams({provider: undefined, model: undefined});}}><option value="default">使用服务默认模型</option><option value="custom">自定义供应商或模型</option></select></Field>
              {custom && <><Field label="供应商（provider）"><input className={INPUT} placeholder="例如 openai；留空使用服务默认值" value={String(params?.provider ?? "")} onChange={e => changeParams({provider: e.target.value || undefined})} /></Field><Field label="模型名称"><input className={INPUT} value={String(params?.model ?? "")} placeholder="留空使用服务默认值" onChange={e => changeParams({model:e.target.value || undefined})} /></Field></>}
            </>}
          </fieldset>}
           {!params && !auto && <p role="alert">请先在高级设置中修正 JSON 对象。</p>}
          <details><summary className="cursor-pointer text-sm text-teal-800">高级连接设置</summary><div className="mt-3 space-y-3"><Field label="平台标识（选填）" hint="留空自动生成。用于区分连接配置，创建后保持不变。"><input className={INPUT} value={form.platform_id} disabled={!!form.id} maxLength={80} placeholder="留空即可，或填写 semantica-local" onChange={(event) => setForm({ ...form, platform_id: event.target.value })} /></Field>
           {!semantica && !auto && <Field label="模型名称（选填）"><input className={INPUT} value={form.model_name} onChange={(event) => setForm({ ...form, model_name: event.target.value })} /></Field>}
           <Field label="服务鉴权环境变量名（选填）" hint={auto ? "若 bridge 启用了令牌，只填评测服务进程中对应的变量名（如 OE_BRIDGE_TOKEN），不要填令牌或 OpenAI 密钥。" : "只填写变量名称，例如 SEMANTICA_BRIDGE_TOKEN；模型供应商的密钥配置在 bridge 服务中。"}><input className={INPUT} value={form.secret_env_name} pattern={auto ? "[A-Za-z_][A-Za-z0-9_]*" : undefined} autoComplete="off" onChange={(event) => setForm({ ...form, secret_env_name: event.target.value })} placeholder="不要填写密钥本身" /></Field>
           {!auto && <Field label="运行参数（JSON）" hint={semantica ? '与上方字段同步。文字模式可省略 provider 和 model，使用服务默认配置。' : "仅填写非敏感运行参数，不要放密钥。"}><textarea className={`${INPUT} font-mono text-xs`} rows={6} value={form.params} onChange={(event) => setForm({ ...form, params: event.target.value })} /></Field>}
          </div></details>
          <button className="w-full rounded-lg bg-teal-800 px-4 py-3 text-sm font-medium text-white disabled:opacity-50" disabled={saving}>{saving ? "正在保存…" : "保存平台配置"}</button>
          </fieldset>
        </form>
      </section>
    </div>
  </div>;
}
