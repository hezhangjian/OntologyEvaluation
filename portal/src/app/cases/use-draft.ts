import { useRef, useState } from "react";
import { readDraft, writeDraft } from "./session";

// Callers keep the key stable for the lifetime of the form.
export function useDraft<T extends object>(key: string, initial: T) {
  const [value, setValue] = useState(() => readDraft(key, initial));
  const current = useRef(value);
  const [storageFailed, setStorageFailed] = useState(false);
  function update(patch: Partial<T>) {
    const next = { ...current.current, ...patch };
    current.current = next;
    setValue(next);
    setStorageFailed(!writeDraft(key, next));
  }
  function clear(next = initial) {
    current.current = next;
    setValue(next);
    setStorageFailed(!writeDraft(key, null));
  }
  return { value, update, clear, storageFailed };
}

export function useFormLock() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  return { busy, begin() {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    return true;
  }, end() { locked.current = false; setBusy(false); } };
}
