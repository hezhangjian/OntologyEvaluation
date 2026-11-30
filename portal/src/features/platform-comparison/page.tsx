import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { checkedAt, platforms, type ComparisonRow, type EvidenceStatus, type Platform } from "./catalog";
import { cellSources, comparisonMarkdown, defaultFilters, demoCasePath, evidence, evidenceBoundary, groups, readFilters, searchLimit, togglePlatform, visibleRows, writeFilters, type Filters } from "./comparison";
import "./comparison.css";

const casePath = "/cases?new=1&intent=compare";

function Status({ status }: { status: EvidenceStatus }) {
  return <span className={`pc-status pc-status--${status}`}>{evidence[status].label}</span>;
}

function DemoLink({ to }: { to: string }) {
  return <Link className="pc-button pc-demo-link" to={to}>查看对比演示 <span className="pc-demo-tag">合成样例</span></Link>;
}

type Detail = { row: ComparisonRow; platform: Platform };

function EvidenceDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const { row, platform } = detail;
  const cell = row.cells[platform.id];
  const references = cellSources(cell);

  useEffect(() => {
    dialog.current?.showModal();
    closeButton.current?.focus();
  }, []);

  return <dialog ref={dialog} className="pc-dialog" aria-labelledby="pc-detail-title" onClose={onClose}
    onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (backdropPress.current && event.target === event.currentTarget) event.currentTarget.close();
      backdropPress.current = false;
    }}>
    <div className="pc-dialog-body">
      <header className="pc-dialog-header">
        <div>
          <p className="pc-eyebrow">{platform.name} · {row.group}</p>
          <h2 id="pc-detail-title">{row.title}</h2>
        </div>
        <button ref={closeButton} type="button" className="pc-button" onClick={() => dialog.current?.close()}>关闭</button>
      </header>
      <div className="pc-detail-block">
        <div className="pc-detail-status"><Status status={cell.status} />{cell.label !== evidence[cell.status].label && <strong>{cell.label}</strong>}</div>
        <p>{cell.detail}</p>
        <p className="pc-muted">{evidence[cell.status].explanation}</p>
      </div>
      <section className="pc-detail-block">
        <h3>产品范围</h3>
        <p><strong>{platform.subtitle}</strong> · {platform.summary}</p>
      </section>
      <section className="pc-detail-block">
        <h3>证据来源 <span className="pc-muted">· 核查于 {checkedAt}</span></h3>
        {references.length ? <ul className="pc-sources">{references.map(source => <li key={source.id}>
          <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}（新窗口）</a>
        </li>)}</ul> : <p>本次没有可引用的来源。可先确认产品版本与部署范围，再补充该功能的文档或同一业务案例的操作记录及产物。</p>}
      </section>
      {cell.status === "unknown" && <Link className="pc-button pc-primary" to={casePath} onClick={() => dialog.current?.close()}>去建模案例补证据</Link>}
    </div>
  </dialog>;
}

function downloadMarkdown(filters: Filters) {
  const url = URL.createObjectURL(new Blob([comparisonMarkdown(filters)], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `ontology-platform-comparison-${checkedAt}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PlatformComparisonPage() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const selected = platforms.filter(platform => filters.ids.includes(platform.id));
  const shown = visibleRows(filters);
  const demo = demoCasePath(params.get("demo_case"));
  const [detail, setDetail] = useState<Detail | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const matrix = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [compositionText, setCompositionText] = useState<string | null>(null);

  function change(next: Filters) {
    // Keep URL-backed inputs in sync before React restores their controlled values.
    setParams(writeFilters(next, params), { replace: true, preventScrollReset: true, flushSync: true });
  }

  function commitSearch(value: string) {
    if (value !== filters.search) change({ ...filters, search: value });
  }

  return <article className="pc" aria-labelledby="pc-title">
    <header className="pc-intro">
      <h1 id="pc-title">本体平台功能对比</h1>
      <p>按业务功能看各平台能做什么、需要哪些条件，以及哪些能力还待核实。</p>
      <div className="pc-meta"><span>核查日期 <time dateTime={checkedAt}>{checkedAt}</time></span><span className="pc-boundary">{evidenceBoundary}</span>{demo && <DemoLink to={demo} />}</div>
    </header>

    <section className="pc-workspace" aria-labelledby="pc-matrix-title">
      <div className="pc-toolbar">
        <div className="pc-bar-heading">
          <h2 id="pc-matrix-title">功能矩阵</h2>
          <button type="button" className="pc-button" title="下载当前对比结果（Markdown 格式）" onClick={() => downloadMarkdown(filters)}>导出对比报告</button>
        </div>
        <fieldset className="pc-platform-picker" aria-describedby="pc-minimum">
          <legend>对比平台 <span id="pc-minimum">· 选择 2–{platforms.length} 个</span></legend>
          <div className="pc-pick-options">
            {platforms.map(platform => <label className="pc-pick" key={platform.id}>
              <input type="checkbox" checked={filters.ids.includes(platform.id)} disabled={filters.ids.length === 2 && filters.ids.includes(platform.id)}
                onChange={() => change({ ...filters, ids: togglePlatform(filters.ids, platform.id) })} />
              {platform.name}
            </label>)}
          </div>
        </fieldset>
        <div className="pc-filters">
          <label className="pc-field">功能分类<select value={filters.group} onChange={event => change({ ...filters, group: event.target.value })}>
            <option value="">全部分类</option>{groups.map(group => <option key={group}>{group}</option>)}
          </select></label>
          <label className="pc-field pc-search">搜索功能<input ref={search} type="search" maxLength={searchLimit} placeholder="例如：权限、OWL" value={compositionText ?? filters.search}
            onCompositionStart={event => {
              composing.current = true;
              setCompositionText(event.currentTarget.value);
            }}
            onChange={event => {
              if (composing.current) setCompositionText(event.currentTarget.value);
              else commitSearch(event.currentTarget.value);
            }}
            onCompositionEnd={event => {
              composing.current = false;
              setCompositionText(null);
              commitSearch(event.currentTarget.value);
            }} /></label>
          <label className="pc-diff"><input type="checkbox" checked={filters.differences} aria-describedby={filters.differences ? "pc-diff-hint" : undefined} onChange={event => change({ ...filters, differences: event.target.checked })} />只看差异</label>
          <button type="button" className="pc-reset" onClick={() => change(defaultFilters)}>恢复默认</button>
        </div>
      </div>

      <div className="pc-matrix-guide">
        <div className="pc-legend" aria-label="证据状态图例">
          <span><Status status="documented" /><span className="pc-legend-note">文档有说明</span></span>
          <span><Status status="conditional" /><span className="pc-legend-note">须满足所列条件</span></span>
          <span><Status status="unknown" /><span className="pc-legend-note">证据不足 ≠ 不支持</span></span>
        </div>
        <p className="pc-muted" role="status">{shown.length} 项功能 · {selected.length} 个平台</p>
        <p className="pc-muted pc-mobile-note">待验证不代表不支持。</p>
        {filters.differences && <p id="pc-diff-hint" className="pc-muted pc-guide-wide">比较功能说明和证据状态；两个平台都待验证时，不视为已知差异。</p>}
        {shown.length > 0 && <p className="pc-muted pc-scroll-hint">横向滚动查看所有平台。键盘聚焦表格后可用方向键滚动，选中单元格可查看证据。</p>}
      </div>

      {shown.length > 0 ? <div className="pc-matrix" ref={matrix} role="region" aria-label="功能矩阵表格，可滚动" tabIndex={0}>
        <table>
          <colgroup><col className="pc-feature-width" />{selected.map(platform => <col key={platform.id} />)}</colgroup>
          <thead><tr>
            <th scope="col" className="pc-feature pc-feature-heading">功能</th>
            {selected.map(platform => <th scope="col" key={platform.id}>
              <span className="pc-platform-name">{platform.name}</span>
              <span className="pc-platform-scope">{platform.id === "self" ? "待补充自研版本与证据" : platform.subtitle}</span>
              <span className="pc-platform-summary">{platform.summary}</span>
            </th>)}
          </tr></thead>
          {groups.map(group => {
            const matches = shown.filter(row => row.group === group);
            return matches.length > 0 && <tbody key={group} aria-label={group}>
              <tr className="pc-group"><th scope="rowgroup" colSpan={selected.length + 1}><span>{group}</span></th></tr>
              {matches.map(row => <tr className="pc-row" key={row.id}>
                <th scope="row" className="pc-feature">{row.title}</th>
                {selected.map(platform => {
                  const cell = row.cells[platform.id];
                  return <td key={platform.id}><button type="button" className="pc-cell" aria-haspopup="dialog" aria-label={`${platform.name}，${row.title}：${evidence[cell.status].label}${cell.label === evidence[cell.status].label ? "" : `，${cell.label}`}。查看证据`}
                    onClick={event => { trigger.current = event.currentTarget; setDetail({ row, platform }); }}>
                    <Status status={cell.status} />
                    <span className="pc-cell-label">{cell.status === "unknown" && cell.label === evidence.unknown.label ? (platform.id === "self" ? "待补充证据" : "暂无足够证据") : cell.label}</span>
                  </button></td>;
                })}
              </tr>)}
            </tbody>;
          })}
        </table>
      </div> : <div className="pc-empty">
        <h3>没有符合当前筛选条件的功能</h3>
        <p>试试其他关键词、功能分类，或关闭「只看差异」。</p>
        <button type="button" className="pc-button" onClick={() => { change(defaultFilters); search.current?.focus(); }}>恢复默认</button>
      </div>}
    </section>

    <section className="pc-next" aria-labelledby="pc-next-title">
      <div><h2 id="pc-next-title">用同一业务案例验证差异</h2><p>固定输入和检查标准，记录各平台版本与实际产物，再判断是否满足业务需求。</p></div>
      <div className="pc-next-links">
        <Link className="pc-button pc-primary" to={casePath}>去实测同一业务案例</Link>
        {demo && <DemoLink to={demo} />}
      </div>
    </section>
    {detail && <EvidenceDialog detail={detail} onClose={() => {
      setDetail(null);
      const origin = trigger.current;
      (origin?.isConnected ? origin : matrix.current ?? search.current)?.focus({ preventScroll: true });
    }} />}
  </article>;
}
