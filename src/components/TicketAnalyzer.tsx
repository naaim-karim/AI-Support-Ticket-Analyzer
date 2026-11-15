"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAX_TICKET_LENGTH,
  MIN_TICKET_LENGTH,
  type AnalysisSource,
  type AnalyzeResponse,
  type TicketAnalysis,
  type Urgency,
} from "@/lib/analysis";
import { PROVIDER_INFO, PROVIDERS, type Provider } from "@/lib/providers/shared";

const STORAGE_KEY = "ticket-analyzer:own-key";

type KeyStatus = "none" | "checking" | "valid" | "invalid" | "unverified";

/** Visitor's optional API key. Kept in sessionStorage (this tab only), never on our server. */
function useOwnKey() {
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<Provider>("groq");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
      if (saved && PROVIDERS.includes(saved.provider) && typeof saved.apiKey === "string") {
        // Restoring persisted client-only state after hydration.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setProvider(saved.provider);
        setApiKey(saved.apiKey);
        setModel(typeof saved.model === "string" ? saved.model : "");
        setEnabled(Boolean(saved.apiKey));
      }
    } catch {
      // Storage unavailable (private mode, blocked): the panel still works without it.
    }
    loaded.current = true;
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      if (enabled && apiKey) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ provider, apiKey, model }));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
  }, [enabled, provider, apiKey, model]);

  // Check the key with the provider (free, read-only request) shortly after typing stops.
  // The result is tied to the exact provider + key it was checked for, so edits show
  // "checking" again until the new key is confirmed.
  const trimmedKey = apiKey.trim();
  const hasKey = enabled && trimmedKey.length > 0;
  const [check, setCheck] = useState<{ provider: Provider; key: string; status: KeyStatus } | null>(
    null,
  );

  useEffect(() => {
    if (!hasKey) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let status: KeyStatus = "unverified";
      try {
        const res = await fetch("/api/verify-key", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, apiKey: trimmedKey }),
          signal: controller.signal,
        });
        const data = (await res.json()) as { status?: KeyStatus };
        if (data.status === "valid" || data.status === "invalid") status = data.status;
      } catch {
        if (controller.signal.aborted) return;
      }
      setCheck({ provider, key: trimmedKey, status });
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [hasKey, provider, trimmedKey]);

  const keyStatus: KeyStatus = !hasKey
    ? "none"
    : check && check.provider === provider && check.key === trimmedKey
      ? check.status
      : "checking";

  return {
    enabled,
    setEnabled,
    provider,
    // A model name only makes sense for one provider, so reset it when switching.
    setProvider: (p: Provider) => {
      setProvider(p);
      setModel("");
    },
    apiKey,
    setApiKey,
    model,
    setModel,
    hasKey,
    keyStatus,
    /** Send the visitor's key with requests (a rejected key is never sent). */
    active: hasKey && keyStatus !== "invalid",
    /** Own key switched on with a key the provider rejected: block analysis until fixed. */
    blocked: hasKey && keyStatus === "invalid",
  };
}

type OwnKeyState = ReturnType<typeof useOwnKey>;

const SAMPLE_TICKETS = [
  {
    label: "Payment failed",
    text: "Hi, I've been trying to upgrade to the Pro plan for the last hour but my card keeps getting declined, even though my bank says there's no issue. We have a client demo in 2 hours and need the Pro export features. Please help ASAP!",
  },
  {
    label: "Can't log in",
    text: "I reset my password twice but I still get 'invalid credentials' when I try to log in. I haven't received the 2FA code either. My username is jlee_design. Can someone look into this?",
  },
  {
    label: "Feature idea",
    text: "Love the app! It would be great if I could export my reports as CSV in addition to PDF. Our finance team keeps asking for it. Any chance this is on the roadmap?",
  },
];

const URGENCY_STYLES: Record<Urgency, { badge: string; dot: string }> = {
  High: {
    badge: "bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-400 dark:ring-red-500/30",
    dot: "bg-red-500",
  },
  Medium: {
    badge: "bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
    dot: "bg-amber-500",
  },
  Low: {
    badge: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-500/30",
    dot: "bg-emerald-500",
  },
};

type Status = "idle" | "loading" | "success" | "error";

export default function TicketAnalyzer() {
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [analysis, setAnalysis] = useState<TicketAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState("");
  const [copied, setCopied] = useState(false);
  const [source, setSource] = useState<AnalysisSource | null>(null);
  const ownKey = useOwnKey();
  const abortRef = useRef<AbortController | null>(null);

  const trimmedLength = message.trim().length;
  const canSubmit =
    status !== "loading" &&
    trimmedLength >= MIN_TICKET_LENGTH &&
    !ownKey.blocked &&
    message.length <= MAX_TICKET_LENGTH;

  async function analyze() {
    if (!canSubmit) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("loading");
    setError(null);
    setCopied(false);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          userKey: ownKey.active
            ? {
                provider: ownKey.provider,
                apiKey: ownKey.apiKey.trim(),
                // The model field only applies once the key is confirmed valid.
                model: ownKey.keyStatus === "valid" ? ownKey.model.trim() || undefined : undefined,
              }
            : undefined,
        }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as AnalyzeResponse | null;
      if (!data) throw new Error("The server returned an invalid response.");
      if (!data.ok) throw new Error(data.error);

      setAnalysis(data.analysis);
      setSource(data.source);
      setResponse(data.analysis.suggestedResponse);
      setStatus("success");
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("error");
    }
  }

  async function copyResponse() {
    try {
      await navigator.clipboard.writeText(response);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy to clipboard.");
    }
  }

  const isEdited = analysis !== null && response !== analysis.suggestedResponse;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* Input panel */}
      <section className="card flex flex-col gap-4 p-5 sm:p-6">
        <div>
          <h2 className="text-base font-semibold">Customer message</h2>
          <p className="mt-1 text-sm text-muted">
            Paste a support ticket, or start from a sample.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_TICKETS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => setMessage(sample.text)}
              disabled={status === "loading"}
              className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted transition hover:border-accent hover:text-accent disabled:opacity-50"
            >
              {sample.label}
            </button>
          ))}
        </div>

        <form
          className="flex flex-1 flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            analyze();
          }}
        >
          <label htmlFor="ticket" className="sr-only">
            Customer support message
          </label>
          <textarea
            id="ticket"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                analyze();
              }
            }}
            placeholder="e.g. I was charged twice for my subscription this month and need a refund…"
            rows={10}
            maxLength={MAX_TICKET_LENGTH}
            disabled={status === "loading"}
            className="field min-h-56 flex-1 resize-y p-3 text-sm leading-relaxed"
          />
          <OwnKeyPanel state={ownKey} disabled={status === "loading"} />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted tabular-nums">
              {message.length.toLocaleString()} / {MAX_TICKET_LENGTH.toLocaleString()}
              <span className="hidden sm:inline"> · ⌘/Ctrl + Enter to analyze</span>
            </span>
            <div className="flex gap-2">
              {message && status !== "loading" && (
                <button
                  type="button"
                  onClick={() => setMessage("")}
                  className="btn-secondary"
                >
                  Clear
                </button>
              )}
              <button type="submit" disabled={!canSubmit} className="btn-primary">
                {status === "loading" ? (
                  <>
                    <Spinner /> Analyzing…
                  </>
                ) : (
                  "Analyze Ticket"
                )}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* Results panel */}
      <section aria-live="polite" className="min-w-0">
        {status === "loading" && <LoadingState />}
        {status === "error" && (
          <ErrorState message={error ?? "Something went wrong."} onRetry={analyze} canRetry={canSubmit} />
        )}
        {status === "idle" && <EmptyState />}
        {status === "success" && analysis && (
          <div className="flex flex-col gap-4">
            {source?.mode === "demo" && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <span className="mt-0.5 rounded-full bg-amber-200/70 px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase dark:bg-amber-500/20">
                  Demo
                </span>
                <p>
                  {source.reason === "quota"
                    ? "The free AI quota for this demo is used up for now, so these are sample results from simple keyword rules. Add your own API key below the message box to get real AI analysis."
                    : "These are sample results from simple keyword rules, not AI. Add your own API key below the message box to get real AI analysis."}
                </p>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="card p-5">
                <p className="label">Category</p>
                <p className="mt-2 text-lg font-semibold">{analysis.category}</p>
              </div>
              <div className="card p-5">
                <p className="label">Urgency</p>
                <span
                  className={`mt-2 inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ring-1 ring-inset ${URGENCY_STYLES[analysis.urgency].badge}`}
                >
                  <span className={`h-2 w-2 rounded-full ${URGENCY_STYLES[analysis.urgency].dot}`} />
                  {analysis.urgency}
                </span>
                <p className="mt-2 text-sm text-muted">{analysis.urgencyReason}</p>
              </div>
            </div>

            <div className="card p-5">
              <p className="label">Summary</p>
              <p className="mt-2 text-sm leading-relaxed">{analysis.summary}</p>
            </div>

            <div className="card flex flex-col gap-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="reply" className="label">
                    Suggested response
                  </label>
                  {isEdited && (
                    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                      Edited
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  {isEdited && (
                    <button
                      type="button"
                      onClick={() => setResponse(analysis.suggestedResponse)}
                      className="btn-secondary"
                    >
                      Reset
                    </button>
                  )}
                  <button type="button" onClick={copyResponse} className="btn-secondary">
                    {copied ? "Copied ✓" : "Copy"}
                  </button>
                </div>
              </div>
              <textarea
                id="reply"
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                rows={10}
                className="field min-h-56 resize-y p-3 text-sm leading-relaxed"
              />
            </div>

            {source?.mode === "live" && (
              <p className="text-right text-xs text-muted">
                Analyzed by {PROVIDER_INFO[source.provider as Provider]?.label ?? source.provider} ·{" "}
                <span className="font-mono">{source.model}</span>
                {source.keySource === "user" && " · your key"}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function OwnKeyPanel({ state, disabled }: { state: OwnKeyState; disabled: boolean }) {
  const { enabled, setEnabled, provider, setProvider, apiKey, setApiKey, model, setModel } = state;
  const { hasKey, keyStatus } = state;
  const providerName = PROVIDER_INFO[provider].label;
  return (
    <div className="rounded-lg border border-border bg-background/60">
      <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5">
        <span className="text-sm font-medium">
          Use my own API key <span className="font-normal text-muted">(optional)</span>
        </span>
        <span className="flex items-center gap-2">
          <KeyStatusBadge status={keyStatus} />
          <input
            type="checkbox"
            role="switch"
            aria-label="Use my own API key"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={disabled}
            className="h-4 w-4 accent-[var(--accent)]"
          />
        </span>
      </label>

      {enabled && (
        <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
          <div className="grid gap-2 sm:grid-cols-[auto_1fr]">
            <label htmlFor="key-provider" className="sr-only">
              Provider
            </label>
            <select
              id="key-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as Provider)}
              disabled={disabled}
              className="field px-2 py-2 text-sm"
            >
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_INFO[p].label}
                </option>
              ))}
            </select>
            <label htmlFor="api-key" className="sr-only">
              API key
            </label>
            <input
              id="api-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={PROVIDER_INFO[provider].keyPlaceholder}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              className="field px-3 py-2 font-mono text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="key-model" className="text-xs font-medium text-muted">
              Model <span className="font-normal">(optional, leave blank for the default)</span>
            </label>
            <input
              id="key-model"
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={
                keyStatus === "valid"
                  ? PROVIDER_INFO[provider].defaultModel
                  : keyStatus === "checking"
                    ? "Checking your key…"
                    : hasKey
                      ? "Enter a valid API key first"
                      : "Enter an API key first"
              }
              autoComplete="off"
              spellCheck={false}
              disabled={disabled || keyStatus !== "valid"}
              className="field px-3 py-2 font-mono text-sm"
            />
          </div>
          {!hasKey && (
            <p
              role="status"
              className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
            >
              Paste an API key to use your own provider. Until then, analyses use this site&apos;s
              default AI.
            </p>
          )}
          {keyStatus === "invalid" && (
            <p
              role="alert"
              className="rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-800 dark:bg-red-500/10 dark:text-red-300"
            >
              {providerName} rejected this key. Check it, pick the right provider, or turn off
              &ldquo;Use my own API key&rdquo;.
            </p>
          )}
          {keyStatus === "unverified" && (
            <p
              role="status"
              className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
            >
              Couldn&apos;t reach {providerName} to check this key. It will still be used; you&apos;ll
              see an error if it doesn&apos;t work.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted">
            Your key is sent only with your analysis request and is never stored or logged on the
            server. It stays in this browser tab until you close it.
          </p>
          {apiKey && (
            <button
              type="button"
              onClick={() => {
                setApiKey("");
                setEnabled(false);
              }}
              disabled={disabled}
              className="btn-secondary self-start"
            >
              Forget key
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const BADGES: Record<Exclude<KeyStatus, "none">, { label: string; className: string }> = {
  checking: { label: "Checking…", className: "bg-zinc-500/10 text-muted" },
  valid: {
    label: "Active",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  invalid: { label: "Invalid key", className: "bg-red-500/10 text-red-700 dark:text-red-400" },
  unverified: {
    label: "Couldn't verify",
    className: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  },
};

function KeyStatusBadge({ status }: { status: KeyStatus }) {
  if (status === "none") return null;
  const badge = BADGES[status];
  return (
    <span
      aria-live="polite"
      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

function EmptyState() {
  return (
    <div className="card flex h-full min-h-80 flex-col items-center justify-center gap-3 border-dashed p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M4 5h16v10H8l-4 4V5z" strokeLinejoin="round" />
          <path d="M8 9h8M8 12h5" strokeLinecap="round" />
        </svg>
      </div>
      <h3 className="font-semibold">No ticket analyzed yet</h3>
      <p className="max-w-sm text-sm text-muted">
        Enter a customer message and click <span className="font-medium text-foreground">Analyze Ticket</span> to
        get its category, urgency, a summary, and a draft reply.
      </p>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <span className="sr-only">Analyzing ticket…</span>
      <div className="grid gap-4 sm:grid-cols-2">
        <SkeletonCard lines={1} />
        <SkeletonCard lines={2} />
      </div>
      <SkeletonCard lines={2} />
      <SkeletonCard lines={6} />
    </div>
  );
}

function SkeletonCard({ lines }: { lines: number }) {
  return (
    <div className="card animate-pulse p-5">
      <div className="h-3 w-20 rounded bg-skeleton" />
      <div className="mt-4 space-y-2">
        {Array.from({ length: lines }).map((_, i) => (
          <div key={i} className="h-3 rounded bg-skeleton" style={{ width: `${90 - (i % 3) * 15}%` }} />
        ))}
      </div>
    </div>
  );
}

function ErrorState({
  message,
  onRetry,
  canRetry,
}: {
  message: string;
  onRetry: () => void;
  canRetry: boolean;
}) {
  return (
    <div
      role="alert"
      className="card flex flex-col items-start gap-3 border-red-200 bg-red-50/60 p-5 dark:border-red-500/30 dark:bg-red-500/5"
    >
      <div>
        <h3 className="font-semibold text-red-800 dark:text-red-300">Analysis failed</h3>
        <p className="mt-1 text-sm text-red-700 dark:text-red-400">{message}</p>
      </div>
      <button type="button" onClick={onRetry} disabled={!canRetry} className="btn-secondary">
        Try again
      </button>
    </div>
  );
}
