import { Component, type ErrorInfo, type ReactNode } from "react";
import { i18next } from "@/i18n";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || i18next.t("errorBoundary.fallbackMessage"),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            maxWidth: 560,
            margin: "72px auto",
            padding: 24,
            border: "1px solid var(--border-subtle)",
            borderRadius: 12,
            background: "var(--surface-canvas)",
          }}
        >
          <h2 style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 600 }}>
            {i18next.t("errorBoundary.title")}
          </h2>
          <p
            style={{
              margin: "0 0 16px",
              fontSize: 13.5,
              color: "var(--text-muted)",
              lineHeight: 1.5,
            }}
          >
            {this.state.message}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="oe-btn oe-btn-primary"
              onClick={() => window.location.reload()}
              type="button"
            >
              {i18next.t("errorBoundary.reload")}
            </button>
            <button
              className="oe-btn"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                window.location.assign("/");
              }}
              type="button"
            >
              {i18next.t("errorBoundary.backOverview")}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
