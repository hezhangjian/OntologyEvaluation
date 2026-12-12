import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { HeaderBreadcrumbItem } from "@/components/app-header/AppHeader";

interface BreadcrumbContextValue {
  customBreadcrumbs: readonly HeaderBreadcrumbItem[] | null;
  setCustomBreadcrumbs: (items: readonly HeaderBreadcrumbItem[] | null) => void;
}

const BreadcrumbContext = createContext<BreadcrumbContextValue>({
  customBreadcrumbs: null,
  setCustomBreadcrumbs: () => undefined,
});

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [customBreadcrumbs, setCustomBreadcrumbs] = useState<
    readonly HeaderBreadcrumbItem[] | null
  >(null);

  return (
    <BreadcrumbContext.Provider
      value={{ customBreadcrumbs, setCustomBreadcrumbs }}
    >
      {children}
    </BreadcrumbContext.Provider>
  );
}

export function useBreadcrumbs(items: readonly HeaderBreadcrumbItem[]) {
  const { setCustomBreadcrumbs } = useContext(BreadcrumbContext);
  const serialized = JSON.stringify(items);

  useEffect(() => {
    setCustomBreadcrumbs(JSON.parse(serialized) as HeaderBreadcrumbItem[]);
    return () => {
      setCustomBreadcrumbs(null);
    };
  }, [serialized, setCustomBreadcrumbs]);
}

export function useActiveBreadcrumbs(): readonly HeaderBreadcrumbItem[] | null {
  return useContext(BreadcrumbContext).customBreadcrumbs;
}
