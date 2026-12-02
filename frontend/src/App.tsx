import { useEffect, useState } from "react";

interface HealthPayload {
  status: string;
  [key: string]: unknown;
}

type HealthState =
  | { kind: "loading" }
  | { kind: "healthy"; payload: HealthPayload; httpStatus: number }
  | { kind: "error"; message: string };

export interface AppProps {
  apiUrl?: string;
}

function normalizeApiUrl(rawUrl: string | undefined): string {
  return rawUrl?.trim().replace(/\/+$/, "") ?? "";
}

function isHealthPayload(value: unknown): value is HealthPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    typeof (value as { status: unknown }).status === "string"
  );
}

export default function App({
  apiUrl = import.meta.env.VITE_API_URL,
}: AppProps) {
  const baseUrl = normalizeApiUrl(apiUrl);
  const endpoint = baseUrl ? `${baseUrl}/health` : "";

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<HealthState>(() =>
    baseUrl
      ? { kind: "loading" }
      : {
          kind: "error",
          message: "VITE_API_URL is not configured.",
        },
  );

  useEffect(() => {
    if (!endpoint) {
      return;
    }

    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });

        if (!response.ok) {
          throw new Error(`Request failed with HTTP ${response.status}`);
        }

        const data: unknown = await response.json();
        if (!isHealthPayload(data)) {
          throw new Error("Unexpected health response format.");
        }

        if (!controller.signal.aborted) {
          setState({
            kind: "healthy",
            payload: data,
            httpStatus: response.status,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error ? err.message : "Failed to reach backend.";
        setState({ kind: "error", message });
      }
    }

    void checkHealth();

    return () => {
      controller.abort();
    };
  }, [endpoint, attempt]);

  function handleRetry() {
    if (!endpoint) {
      setState({
        kind: "error",
        message: "VITE_API_URL is not configured.",
      });
      return;
    }
    setState({ kind: "loading" });
    setAttempt((count) => count + 1);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section
        aria-labelledby="health-heading"
        aria-busy={state.kind === "loading"}
        className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-wider text-slate-400 uppercase">
              System Status
            </p>
            <h1
              id="health-heading"
              className="mt-1 text-xl font-semibold text-slate-100"
            >
              Backend Health
            </h1>
          </div>

          <button
            type="button"
            onClick={handleRetry}
            disabled={state.kind === "loading"}
            className="min-h-10 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {state.kind === "loading" ? "Checking…" : "Retry"}
          </button>
        </div>

        <p className="mt-3 text-xs break-all text-slate-400">
          Endpoint:{" "}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
            {endpoint || "Not configured"}
          </code>
        </p>

        <div className="mt-5">
          {state.kind === "loading" && (
            <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 animate-pulse rounded-full bg-sky-400"
              />
              <span>Checking backend health…</span>
            </div>
          )}

          {state.kind === "healthy" && (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/30 bg-emerald-950/40 p-4"
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-emerald-400"
                />
                <span className="text-sm font-semibold text-emerald-300">
                  Healthy (HTTP {state.httpStatus})
                </span>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950/80 p-3 text-xs text-slate-200">
                {JSON.stringify(state.payload, null, 2)}
              </pre>
            </div>
          )}

          {state.kind === "error" && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4"
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-rose-400"
                />
                <span className="text-sm font-semibold text-rose-300">
                  Unavailable
                </span>
              </div>
              <p className="mt-2 text-sm text-rose-200">{state.message}</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
