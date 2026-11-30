type StorageAccess = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
const browserStorage = () => window.sessionStorage;

export function draftKey(scope: string, form: string) {
  return `ontology:modeling:v1:${encodeURIComponent(scope)}:${encodeURIComponent(form)}`;
}

// Read only fields from the form's explicit schema; ignore unknown properties.
export function readDraft<T extends object>(key: string, initial: T, storage: StorageAccess = browserStorage): T {
  try {
    const raw = storage().getItem(key);
    if (!raw) return initial;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return initial;
    const saved = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(initial).map(([name, fallback]) => {
      const field = saved[name];
      const valid = Array.isArray(fallback) ? Array.isArray(field) && field.every(item => typeof item === "string")
        : typeof field === typeof fallback;
      return [name, valid ? field : fallback];
    })) as T;
  } catch { return initial; }
}

export function writeDraft(key: string, value: object | null, storage: StorageAccess = browserStorage) {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
