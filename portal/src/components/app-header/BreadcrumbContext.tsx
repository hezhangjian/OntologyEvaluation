import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { HeaderBreadcrumbItem } from "./AppHeader";

interface BreadcrumbContextValue {
  overrideBreadcrumbs: readonly HeaderBreadcrumbItem[] | null;
  setOverrideBreadcrumbs: (
    items: readonly HeaderBreadcrumbItem[] | null,
  ) => void;
}

const BreadcrumbContext = createContext<BreadcrumbContextValue | null>(null);

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [overrideBreadcrumbs, setOverrideBreadcrumbs] = useState<
    readonly HeaderBreadcrumbItem[] | null
  >(null);

  return (
    <BreadcrumbContext.Provider
      value={{ overrideBreadcrumbs, setOverrideBreadcrumbs }}
    >
      {children}
    </BreadcrumbContext.Provider>
  );
}

export function useOverrideBreadcrumbs():
  | readonly HeaderBreadcrumbItem[]
  | null {
  return useContext(BreadcrumbContext)?.overrideBreadcrumbs ?? null;
}

export function usePageBreadcrumbs(
  items: readonly HeaderBreadcrumbItem[] | null,
): void {
  const ctx = useContext(BreadcrumbContext);
  const setOverride = ctx?.setOverrideBreadcrumbs;

  useEffect(() => {
    if (!setOverride) {
      return;
    }
    setOverride(items);
    return () => {
      setOverride(null);
    };
  }, [items, setOverride]);
}
