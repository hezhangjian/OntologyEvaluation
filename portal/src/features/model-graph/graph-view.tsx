import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LAYERS, PREVIEW_LIMIT, parseGraph, type GraphPreview, type ModelGraph } from "./parse";
import type { GraphSource } from "./sources";

function useAttachment(source?: GraphSource): GraphPreview {
  const { href, size, format, note, content } = source ?? {};
  const [loaded, setLoaded] = useState<{ href: string; preview: GraphPreview }>();
  const embedded = useMemo(() => content === undefined ? undefined : parseGraph(content, format ?? ""), [content, format]);
  useEffect(() => {
    if (!href || !format || (size ?? 0) > PREVIEW_LIMIT || content !== undefined) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    async function load(url: string, kind: string) {
      const response = await fetch(url, { signal, redirect: "error", mode: "same-origin" });
      if (!response.ok || !response.body) throw new Error("无法读取这份原件。请尝试下载，或核对原件是否仍可用。");
      const tooLarge = "原件超过 512 KB，无法在图上预览。请下载原件。";
      if (Number(response.headers.get("content-length")) > PREVIEW_LIMIT) {
        await response.body.cancel();
        throw new Error(tooLarge);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let bytes = 0, raw = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > PREVIEW_LIMIT) throw new Error(tooLarge);
          raw += decoder.decode(value, { stream: true });
        }
        raw += decoder.decode();
      } catch (error) { await reader.cancel().catch(() => {}); throw error; }
      finally { reader.releaseLock(); }
      return parseGraph(raw, kind);
    }
    void load(href, format).then(preview => {
      if (!controller.signal.aborted) setLoaded({ href, preview });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setLoaded({ href, preview: { message: error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "无法预览原件，请下载查看。文本预览需要 UTF-8 编码。" } });
    });
    return () => controller.abort();
  }, [content, href, size, format]);

  if (embedded) return embedded;
  if (!href) return { message: note || "没有可展示的图。可上传原件，或导入已有本体。" };
  if ((size ?? 0) > PREVIEW_LIMIT) return { message: "原件超过 512 KB，无法在图上预览。请下载原件。" };
  if (!format) return { message: "此附件格式暂不支持预览，请下载原件查看。" };
  return loaded?.href === href ? loaded.preview : { message: "正在读取原件…" };
}

const NODE_W = 148;
const NODE_H = 46;
const DX = 178;
const DY = 124;
const EDGE_LABEL_W = 152;
const FONT_FAMILY = "system-ui, sans-serif";
type Point = { x: number; y: number };

function positionsFor(graph: ModelGraph, star: boolean) {
  if (star) {
    const children = new Map(graph.edges.map(edge => [edge.to, edge.from]));
    const positions = new Map<string, Point>();
    let y = 0;
    for (const root of graph.nodes.filter(node => !children.has(node.id)).sort((a, b) => a.id < b.id ? -1 : 1)) {
      const fields = graph.nodes.filter(node => children.get(node.id) === root.id);
      positions.set(root.id, { x: 0, y: y + Math.max(0, fields.length - 1) * 33 });
      fields.forEach((field, row) => positions.set(field.id, { x: 234, y: y + row * 66 }));
      y += Math.max(1, fields.length) * 66;
    }
    return positions;
  }
  const remaining = new Set(graph.nodes.map(node => node.id).sort());
  const dependencies = new Map<string, string[]>();
  for (const { from, to } of graph.edges) if (from !== to) dependencies.set(to, [...(dependencies.get(to) ?? []), from]);
  const tiers: string[][] = [];
  while (remaining.size) {
    const tier = [...remaining].filter(id => !dependencies.get(id)?.some(parent => remaining.has(parent)));
    // Cycles have no root; start from the smallest exact ID to keep placement deterministic.
    if (!tier.length) tier.push(remaining.values().next().value!);
    for (const id of tier) remaining.delete(id);
    for (let i = 0; i < tier.length; i += 3) tiers.push(tier.slice(i, i + 3));
  }
  return new Map(tiers.flatMap((tier, row) => tier.map((id, col) => [id, { x: (col - (tier.length - 1) / 2) * DX, y: row * DY }] as const)));
}

function diagramLayout(graph: ModelGraph) {
  const star = graph.layer === "table" || graph.layer === "terms";
  const positions = positionsFor(graph, star);
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const include = ({ x, y }: Point) => {
    bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y);
  };
  for (const { x, y } of positions.values()) {
    include({ x: x - NODE_W / 2, y }); include({ x: x + NODE_W / 2, y: y + NODE_H });
  }
  const { left: nodeLeft, right: nodeRight } = bounds;
  const lanes = new Map<string, number>();
  const routes = graph.edges.map(edge => {
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    const pair = JSON.stringify([edge.from, edge.to].sort());
    const lane = lanes.get(pair) ?? 0;
    lanes.set(pair, lane + 1);
    const coord = (p: Point) => `${p.x},${p.y}`;
    let points: Point[], label: Point;
    let command: "C" | "Q" | "L";
    if (star) {
      command = "C";
      const start = { x: a.x + NODE_W / 2, y: a.y + NODE_H / 2 };
      const end = { x: b.x - NODE_W / 2, y: b.y + NODE_H / 2 };
      points = [start, { x: start.x + 22, y: start.y }, { x: start.x + 42, y: end.y }, end];
      label = { x: end.x - 9, y: end.y - 6 };
    } else if (edge.from === edge.to) {
      command = "C";
      const y = a.y + NODE_H;
      const depth = 50 + lane * 25;
      points = [{ x: a.x - 35, y }, { x: a.x - 52, y: y + depth }, { x: a.x + 52, y: y + depth }, { x: a.x + 35, y }];
      label = { x: a.x, y: y + depth * .75 + 1 };
    } else if (Math.abs(b.y - a.y) > DY) {
      command = "L";
      const direction = b.y > a.y ? 1 : -1;
      const side = a.x + b.x <= nodeLeft + nodeRight ? -1 : 1;
      const gutter = (side < 0 ? nodeLeft : nodeRight) + side * (22 + lane * 14);
      const port = side * NODE_W / 4;
      const start = { x: a.x + port, y: a.y + (direction > 0 ? NODE_H : 0) };
      const end = { x: b.x + port, y: b.y + (direction > 0 ? 0 : NODE_H) };
      const gap = 26 + Math.min(lane, 5) * 7;
      const exitY = start.y + direction * gap, entryY = end.y - direction * gap;
      // Horizontal legs stay in row gaps; the vertical leg stays outside every node column.
      points = [start, { x: start.x, y: exitY }, { x: gutter, y: exitY }, { x: gutter, y: entryY }, { x: end.x, y: entryY }, end];
      label = { x: (start.x + gutter) / 2, y: exitY - 5 };
    } else {
      command = "Q";
      const down = b.y > a.y;
      const offset = lane % 2 ? 18 * Math.ceil(lane / 2) : -18 * (lane / 2);
      const start = { x: a.x, y: a.y + (down ? NODE_H : 0) };
      const end = { x: b.x, y: b.y + (down ? 0 : NODE_H) };
      const x = (start.x + end.x) / 2, y = (start.y + end.y) / 2;
      points = [start, { x: x + offset * 2, y }, end];
      label = { x: x + offset, y: y - 5 + (lane % 2 ? 7 : -7) * Math.ceil(lane / 2) };
    }
    // A Bézier lies within the hull of its control points. Include the label and extra paint/marker padding too.
    points.forEach(include);
    include({ x: label.x - (star ? EDGE_LABEL_W : EDGE_LABEL_W / 2), y: label.y - 16 });
    include({ x: label.x + (star ? 0 : EDGE_LABEL_W / 2), y: label.y + 6 });
    return { edge, label, path: `M${coord(points[0])} ${command}${points.slice(1).map(coord).join(" ")}` };
  });
  const padding = 16;
  const width = bounds.right - bounds.left + padding * 2, height = bounds.bottom - bounds.top + padding * 2;
  return { positions, routes, width, height, star, viewBox: `${bounds.left - padding} ${bounds.top - padding} ${width} ${height}` };
}

function fittedLabels(graph: ModelGraph) {
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  function fit(value: string, width: number, weight: number, size: number) {
    const text = value.replace(/\s+/gu, " ");
    if (context) context.font = `${weight} ${size}px ${FONT_FAMILY}`;
    const measure = (label: string) => context ? context.measureText(label).width : Array.from(label).length * size;
    if (measure(text) <= width) return text;
    const segments = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(item => item.segment);
    let low = 0, high = segments.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (measure(segments.slice(0, middle).join("") + "…") <= width) low = middle;
      else high = middle - 1;
    }
    return segments.slice(0, low).join("") + "…";
  }
  return {
    nodes: new Map(graph.nodes.map(node => [node.id, { name: fit(node.name, NODE_W - 24, 600, 13), kind: fit(node.type, NODE_W - 24, 400, 11) }])),
    edges: new Map(graph.edges.map(edge => [edge.id, fit(edge.label, EDGE_LABEL_W - 6, 600, 12)])),
  };
}

function Diagram({ graph, selected, select, label }: { graph: ModelGraph; selected?: string; select: (id: string) => void; label: string }) {
  const marker = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [scale, setScale] = useState<number | "fit" | null>(null);
  const { positions, routes, width, height, viewBox, star } = useMemo(() => diagramLayout(graph), [graph]);
  const labels = useMemo(() => fittedLabels(graph), [graph]);
  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(([entry]) => setBounds({ width: entry.target.clientWidth, height: entry.target.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const fit = Math.min(1, (bounds.width || width) / width, (bounds.height || height) / height);
  const zoom = scale === "fit" ? fit : scale ?? Math.max(star ? 0.9 : 0.72, fit);
  const adjust = (factor: number) => setScale(Math.min(3, Math.max(0.36, zoom * factor)));

  return <>
    <div className="model-graph-toolbar" aria-label="图谱缩放">
      <button type="button" aria-label="缩小" disabled={zoom <= .36} onClick={() => adjust(.8)}>−</button>
      <button type="button" aria-label="放大" disabled={zoom >= 3} onClick={() => adjust(1.25)}>+</button>
      <button type="button" onClick={() => { setScale("fit"); viewport.current?.scrollTo(0, 0); }}>适应窗口</button>
      <button type="button" onClick={() => { setScale(null); viewport.current?.scrollTo(0, 0); }}>重置</button>
      <span className="case-help">{Math.round(zoom * 100)}% · 可滚动</span>
    </div>
    <div ref={viewport} className="model-graph-canvas" role="region" aria-label={`${label} · 可滚动图谱`} tabIndex={0}>
      <svg width={width * zoom} height={height * zoom} viewBox={viewBox} aria-label={LAYERS[graph.layer]} role="group">
        <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker></defs>
        {routes.map(({ edge, path, label }) => {
          const active = selected === edge.from || selected === edge.to;
          return <g key={edge.id} className={`model-graph-edge${active ? " is-active" : ""}`}>
            <title>{graph.nodes.find(n => n.id === edge.from)?.name} —{edge.label}→ {graph.nodes.find(n => n.id === edge.to)?.name}</title>
            <path d={path} markerEnd={`url(#${marker})`} />
            <text x={label.x} y={label.y} textAnchor={star ? "end" : "middle"}>{labels.edges.get(edge.id)}</text>
          </g>;
        })}
        {graph.nodes.map(node => {
          const { x, y } = positions.get(node.id)!;
          return <g className={`model-graph-node${node.unresolved ? " is-unresolved" : ""}`} transform={`translate(${x - NODE_W / 2}, ${y})`} role="button" aria-label={`${node.name} · ${node.type}`} aria-pressed={selected === node.id} tabIndex={0} key={node.id} onClick={() => select(node.id)} onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(node.id); }
          }}>
            <title>{node.name} · {node.type}</title>
            <rect rx="8" width={NODE_W} height={NODE_H} />
            <text x="10" y="19">{labels.nodes.get(node.id)?.name}</text>
            <text className="node-kind" x="10" y="35">{labels.nodes.get(node.id)?.kind}</text>
          </g>;
        })}
      </svg>
    </div>
  </>;
}

function Fields({ fields }: { fields: Record<string, unknown> }) {
  return <dl className="model-graph-fields">{Object.entries(fields).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd></div>)}</dl>;
}

function Evidence({ source, paths }: { source: GraphSource; paths: string[] }) {
  return <div className="model-graph-evidence"><strong>出处：</strong>{source.href ? <a href={source.href}>{source.title}</a> : source.title}
    {source.reference && <span> · {source.reference}</span>}{source.note && <span> · {source.note}</span>}
    {paths.length > 0 && <ul>{paths.map(path => <li key={path}><code>{path}</code></li>)}</ul>}
    {!!source.documents?.length && <p>关联原件：{source.documents.map((doc, i) => <span key={doc.id}>{i > 0 ? "、" : ""}{doc.href ? <a href={doc.href}>{doc.title}</a> : doc.label}</span>)}</p>}
  </div>;
}

export function GraphPane({ source, label, choices, preview }: { source?: GraphSource; label: string; choices?: React.ReactNode; preview: GraphPreview }) {
  const selectedSource = source?.id;
  const [selection, setSelection] = useState<Record<string, string>>({});
  const graph = preview.graph;
  const selected = selectedSource ? selection[selectedSource] : undefined;
  const node = graph?.nodes.find(item => item.id === selected);
  const unresolved = graph?.nodes.filter(item => item.unresolved) ?? [];
  const plain = source?.format === "text" || source?.format === "markdown";

  return <section className="model-graph-pane" aria-label={label}>
    {choices}
    {source && <p className="model-graph-source" title={source.label}>{source.label}</p>}
    {graph && source ? <>
      <div className="model-graph-caption"><strong>{LAYERS[graph.layer]}</strong><span>{graph.nodes.length - unresolved.length} 个节点 · {graph.edges.length} 条连线</span></div>
      <Diagram key={source.id} graph={graph} selected={selected} label={label} select={id => setSelection(current => ({ ...current, [source.id]: id }))} />
      {unresolved.length > 0 && <p className="model-graph-warning">{unresolved.length} 处引用未解析，虚线节点保留原名：{unresolved.map(item => item.name).join("、")}</p>}
      <div className="model-graph-node-details" aria-label="节点详情" aria-live="polite">
        {node ? <>
          <h4>{node.name} <span>· {node.type}</span></h4>{node.description && <p>{node.description}</p>}
          {Object.keys(node.fields).length > 0 && <Fields fields={node.fields} />}
          <Evidence source={source} paths={node.paths} />
          {(["from", "to"] as const).map(direction => {
            const links = graph.edges.filter(edge => edge[direction] === node.id);
            if (!links.length) return null;
            return <div className="model-graph-relations" key={direction}><strong>{direction === "from" ? "出向关系" : "入向关系"}</strong><ul>{links.map(edge => {
              const other = graph.nodes.find(item => item.id === edge[direction === "from" ? "to" : "from"])!;
              return <li key={edge.id}><details><summary>{direction === "from" ? `${edge.label} → ${other.name}` : `${other.name} → ${edge.label}`}</summary>
                {Object.keys(edge.fields).length > 0 && <Fields fields={edge.fields} />}<Evidence source={source} paths={[edge.path]} /></details></li>;
            })}</ul></div>;
          })}
        </> : <p className="case-help">选择节点查看详情与出处。</p>}
      </div>
      {Object.keys(graph.facts).length > 0 && <details className="model-graph-raw"><summary>模型信息 · {Object.keys(graph.facts).slice(0, 4).join("、")}{Object.keys(graph.facts).length > 4 ? "…" : ""}</summary><Fields fields={graph.facts} /><Evidence source={source} paths={["$"]} /></details>}
    </> : <div className="model-graph-empty"><p role="status">{preview.message}</p>{plain && preview.raw && <p className="model-graph-excerpt">{preview.raw.slice(0, 280)}{preview.raw.length > 280 ? "…" : ""}</p>}</div>}
    {source && (source.reference || source.provenance) && <details className="model-graph-raw"><summary>查看来源详情</summary><Evidence source={source} paths={[]} />{source.provenance && <Fields fields={source.provenance} />}</details>}
    {(preview.raw !== undefined || source?.href) && <details className="model-graph-raw"><summary>{source?.href ? "查看原始资料" : "查看原始结果"}</summary>{source?.href && <a href={source.href}>下载原件</a>}{preview.raw !== undefined && <RawContent raw={preview.raw} />}</details>}
  </section>;
}

function RawContent({ raw }: { raw: string }) { return <pre className="case-code">{raw}</pre>; }

export { useAttachment };
