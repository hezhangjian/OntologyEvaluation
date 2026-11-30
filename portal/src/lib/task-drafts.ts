// This is tab-local user input. Never serialize question rows or platform configs.
export type Draft = {fingerprint:string; mode:"submitted"|"files"; values:Map<string,string>};
export type SessionDrafts = {selected:string[]; drafts:Record<string,Draft>};

export function draftReady(draft:Draft|undefined, fingerprint:string) {
  return draft?.fingerprint === fingerprint && (draft.mode === "files" || [...draft.values.values()].some(value => value.trim()));
}

export function encodeDrafts({selected,drafts}:SessionDrafts) {
  return JSON.stringify({selected, drafts:Object.fromEntries(Object.entries(drafts).map(([id,d]) =>
    [id,{fingerprint:d.fingerprint, mode:d.mode, values:[...d.values]}]))});
}

function record(v:unknown): v is Record<string,unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
export function decodeDrafts(raw:string):SessionDrafts {
  const data:unknown = JSON.parse(raw);
  if (!record(data) || !Array.isArray(data.selected) || !data.selected.every(id => typeof id === "string") || !record(data.drafts)) throw new Error("草稿格式无效");
  const drafts = Object.fromEntries(Object.entries(data.drafts).map(([id,d]):[string,Draft] => {
    if (!record(d) || typeof d.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(d.fingerprint) ||
      (d.mode !== "submitted" && d.mode !== "files") || !Array.isArray(d.values) ||
      !d.values.every(entry => Array.isArray(entry) && entry.length === 2 && entry.every(s => typeof s === "string"))) throw new Error("草稿格式无效");
    return [id,{fingerprint:d.fingerprint, mode:d.mode, values:new Map<string,string>(d.values)}];
  }));
  return {selected:data.selected,drafts};
}
