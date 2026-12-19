import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import "./Toast.css";

export type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  pushToast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, tone: ToastTone = "info") => {
      const id = nextIdRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 3600);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ pushToast }), [pushToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="oe-toast-stack"
          role="region"
        >
          {toasts.map((toast) => (
            <div
              className={`oe-toast oe-toast-${toast.tone}`}
              key={toast.id}
              role="status"
            >
              {toast.tone === "success" ? (
                <CheckCircle2 aria-hidden="true" size={16} />
              ) : toast.tone === "error" ? (
                <AlertCircle aria-hidden="true" size={16} />
              ) : (
                <Info aria-hidden="true" size={16} />
              )}
              <span className="oe-toast-msg">{toast.message}</span>
              <button
                aria-label="Dismiss notification"
                className="oe-toast-close"
                onClick={() => dismiss(toast.id)}
                type="button"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
