import { checkedAt, platforms, rows, sources, type Cell, type EvidenceStatus, type PlatformId } from "./catalog";

export const evidence: Record<EvidenceStatus, { label: string; explanation: string }> = {
  documented: { label: "文档支持", explanation: "文档描述了这项功能，不代表本工具已实测。" },
  conditional: { label: "需配套条件", explanation: "需满足注明的组件、权限或配置条件，不代表功能较弱。" },
  unknown: { label: "待验证", explanation: "本次证据不足，不代表平台不支持。" },
};
export const evidenceBoundary = "文档核查，尚未同条件实测";
export const groups = [...new Set(rows.map(row => row.group))];
export const searchLimit = 120;
const platformIds = platforms.map(platform => platform.id);
export const defaultFilters = { ids: platformIds, group: "", search: "", differences: false };
export type Filters = typeof defaultFilters;

export function readFilters(params: URLSearchParams): Filters {
  const ids = platformIds.filter(id => params.get("platforms")?.split(",").includes(id));
  const group = params.get("group") ?? "";
  return {
    ids: ids.length >= 2 ? ids : platformIds,
    group: groups.includes(group) ? group : "",
    search: (params.get("q") ?? "").replace(/[\r\n\t]/g, " ").slice(0, searchLimit),
    differences: params.get("diff") === "1",
  };
}

export function writeFilters(filters: Filters, current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  const values = {
    platforms: filters.ids.length === platformIds.length ? "" : filters.ids.join(","),
    group: filters.group,
    q: filters.search,
    diff: filters.differences ? "1" : "",
  };
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

export function togglePlatform(ids: PlatformId[], target: PlatformId): PlatformId[] {
  if (ids.includes(target)) return ids.length <= 2 ? ids : ids.filter(id => id !== target);
  return platformIds.filter(id => id === target || ids.includes(id));
}

export function demoCasePath(value: string | null): string | undefined {
  return value && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? `/cases/${value}/compare?view=results` : undefined;
}

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

function signature(cell: Cell): string {
  // Different evidence gaps are not proof of different capabilities.
  return cell.status === "unknown" ? "unknown" : JSON.stringify([cell.status, normalize(cell.label), normalize(cell.detail)]);
}

export function visibleRows({ ids, group, search, differences }: Filters) {
  const terms = normalize(search).split(" ").filter(Boolean);
  return rows.filter(row => {
    if (group && row.group !== group) return false;
    const cells = ids.map(id => row.cells[id]);
    if (differences && new Set(cells.map(signature)).size < 2) return false;
    const text = normalize([row.title, row.group, ...cells.flatMap(cell => [cell.label, cell.detail])].join(" "));
    return terms.every(term => text.includes(term));
  });
}

export function cellSources(cell: Cell) {
  return [...new Set(cell.sourceIds)].flatMap(id => {
    const source = sources[id];
    if (!source) return [];
    const url = new URL(source.url);
    return url.protocol === "https:" ? [{ id, title: source.title, url: url.href }] : [];
  });
}

function markdownText(value: string) {
  return value.replace(/\s+/g, " ").trim().replace(/[\\`*_{}\[\]()<>#!|~&]/g, "\\$&");
}

export function comparisonMarkdown(filters: Filters) {
  const selected = platforms.filter(platform => filters.ids.includes(platform.id));
  const shown = visibleRows(filters);
  const references = new Map<string, { number: number; title: string; url: string }>();
  const content = [
    "# 本体平台功能对比", "", `- 文档核查日期：${checkedAt}`,
    `- 平台：${selected.map(platform => markdownText(platform.name)).join("、")}`,
    `- 分类：${markdownText(filters.group || "全部分类")}`,
    `- 搜索：${markdownText(filters.search) || "无"}`,
    `- 只看差异：${filters.differences ? "是" : "否"}`,
    `- 显示功能：${shown.length} 项`, "",
    `> ${evidenceBoundary}。此报告不是实测结果或选型排名。`,
    ...Object.values(evidence).map(({ label, explanation }) => `> - ${label}：${explanation}`),
    "", "## 产品范围", "",
    ...selected.map(platform => `- **${markdownText(platform.name)}**（${markdownText(platform.subtitle)}）：${markdownText(platform.summary)}`),
  ];

  if (!shown.length) content.push("", "没有符合当前筛选条件的功能。");
  for (const group of groups) {
    const matches = shown.filter(row => row.group === group);
    if (!matches.length) continue;
    content.push("", `## ${markdownText(group)}`);
    for (const row of matches) {
      content.push("", `### ${markdownText(row.title)}`, "");
      for (const platform of selected) {
        const cell = row.cells[platform.id];
        const citation = cellSources(cell).map(({ id, title, url }) => {
          if (!references.has(id)) references.set(id, { number: references.size + 1, title, url });
          return references.get(id)!.number;
        });
        const label = cell.label === evidence[cell.status].label ? "" : ` · ${markdownText(cell.label)}`;
        content.push(`- **${markdownText(platform.name)}** — ${evidence[cell.status].label}${label}：${markdownText(cell.detail)}${citation.length ? `（来源 ${citation.join("、")}）` : ""}`);
      }
    }
  }

  if (references.size) {
    content.push("", "## 证据来源", "");
    for (const { number, title, url } of references.values()) content.push(`${number}. [${markdownText(title)}](<${url}>)`);
  }
  return `${content.join("\n")}\n`;
}
