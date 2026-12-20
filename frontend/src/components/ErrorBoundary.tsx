import { Component, type ErrorInfo, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { useTranslation } from "react-i18next";

// ── Error reporter type ───────────────────────────────────────────────────────

/**
 * Shape of the payload passed to every `onError` reporter call.
 *
 * All string fields are pre-redacted: Stellar addresses, contract IDs, and
 * secret keys are replaced with `[redacted]` before the payload is built.
 * See `redactError` in this module for the redaction rules.
 */
export interface ErrorReport {
  /** Redacted error message. */
  message: string;
  /** Error class name, e.g. "TypeError". */
  name: string;
  /** Redacted component stack from React's ErrorInfo. */
  componentStack: string;
  /** ISO-8601 timestamp of when the boundary caught the error. */
  timestamp: string;
}

/**
 * Callback signature for the pluggable error reporter.
 *
 * The reporter is called once per boundary catch. It receives a pre-redacted
 * `ErrorReport` and may do anything with it (send to a backend, log to a
 * service, write to a local store). Errors thrown inside the reporter are
 * swallowed so they cannot trigger the boundary again.
 */
export type ErrorReporter = (report: ErrorReport) => void;

// ── Redaction ─────────────────────────────────────────────────────────────────

/**
 * Replace identifiable Stellar strings in `text` with `[redacted]`.
 *
 * Rules (applied in order):
 * 1. Stellar secret keys  — S + 55 base32 chars  (`S[A-Z2-7]{55}`)
 * 2. Contract IDs         — C + 55 base32 chars  (`C[A-Z2-7]{55}`)
 * 3. Public keys          — G + 55 base32 chars  (`G[A-Z2-7]{55}`)
 *
 * Secret keys are matched first so they cannot be confused with public keys.
 * The base32 alphabet is `[A-Z2-7]` (RFC 4648); lowercase variants are also
 * matched via the `i` flag.
 */
export function redactError(text: string): string {
  return text
    .replace(/S[A-Z2-7]{55}/gi, "[redacted]") // secret keys first
    .replace(/C[A-Z2-7]{55}/gi, "[redacted]") // contract IDs
    .replace(/G[A-Z2-7]{55}/gi, "[redacted]"); // public keys
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /**
   * Optional identifier for the wrapped section (e.g. "merchant-table").
   * Used to scope the fallback copy and to key the remount on retry.
   */
  section?: string;
  /**
   * Optional human-readable label for the wrapped section. When provided, the
   * localised fallback names the section that failed.
   */
  label?: string;
  /**
   * Optional error reporter invoked after every boundary catch.
   *
   * **Disabled by default** — the boundary logs to the console in development
   * but never calls this prop unless the caller provides one explicitly.
   *
   * The reporter receives an `ErrorReport` with all Stellar addresses, contract
   * IDs, and secret keys replaced by `[redacted]`. Errors thrown inside the
   * reporter are caught and silently ignored so they cannot re-trigger the
   * boundary.
   *
   * To opt in at the app root, build a reporter that posts to your backend and
   * pass it via `VITE_ERROR_REPORT_URL` wiring in `main.tsx`. See
   * `docs/DEPLOYMENT.md` for the full opt-in instructions.
   */
  onError?: ErrorReporter;
}

interface State {
  error: Error | null;
  /** Incremented on retry so the subtree is remounted from scratch. */
  resetKey: number;
}

/** Localised fallback rendered by the boundary. Never shows raw error text. */
function BoundaryFallback({
  label,
  onRetry,
}: {
  label?: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="error-boundary" role="alert">
      <div className="card error-boundary__card">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="48"
          height="48"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--color-danger)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="error-boundary__icon"
          aria-hidden="true"
        >
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <h2 className="text-xl font-semibold mb-2">
          {label
            ? t("errors.sectionTitle", {
                defaultValue: "{{section}} couldn't be displayed",
                section: label,
              })
            : t("errors.title", { defaultValue: "Something went wrong" })}
        </h2>
        <p className="text-muted text-sm mb-6">
          {t("errors.sectionDescription", {
            defaultValue:
              "This section ran into an unexpected error. The rest of the page is still usable.",
          })}
        </p>
        <button className="btn-primary" onClick={onRetry}>
          {t("errors.tryAgain", { defaultValue: "Try again" })}
        </button>
      </div>
    </div>
  );
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: 0 };

  /** Tracks the error instance already reported so it is reported only once. */
  private reportedError: Error | null = null;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (process.env.NODE_ENV === "development") {
      console.error("ErrorBoundary caught:", error, info.componentStack);
    }

    // Report each caught error exactly once, even if the boundary re-renders.
    if (this.reportedError === error) {
      return;
    }
    this.reportedError = error;

    const { onError } = this.props;
    if (onError) {
      const report: ErrorReport = {
        message: redactError(error.message),
        name: error.name,
        componentStack: redactError(info.componentStack ?? ""),
        timestamp: new Date().toISOString(),
      };
      try {
        onError(report);
      } catch {
        // Swallow reporter errors — never let the reporter re-trigger the boundary.
      }
    }
  }

  reset = () => {
    this.reportedError = null;
    this.setState((prev) => ({ error: null, resetKey: prev.resetKey + 1 }));
  };

  render() {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="error-boundary">
          <div className="card error-boundary__card">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--color-danger)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="error-boundary__icon"
              aria-hidden="true"
            >
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <ErrorBoundaryFallback />
          </div>
        </div>
      );
      return <BoundaryFallback label={this.props.label} onRetry={this.reset} />;
    }

    return <div key={this.state.resetKey}>{this.props.children}</div>;
  }
}

function ErrorBoundaryFallback() {
  const { t } = useI18n();

  return (
    <>
      <h2 className="text-xl font-semibold mb-2">{t("errors.boundary.title")}</h2>
      <p className="text-muted text-sm mb-6">{t("errors.boundary.description")}</p>
      <button className="btn-primary" onClick={() => window.location.reload()}>
        {t("errors.boundary.reload")}
      </button>
    </>
  );
}
