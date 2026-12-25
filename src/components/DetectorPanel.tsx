"use client";

import { useState } from "react";
import type { DetectorProvider, DetectorResult, DetectorStatus } from "@/lib/types";

interface DetectorPanelProps {
  status: DetectorStatus;
  getText: () => string;
}

export function DetectorPanel({ status, getText }: DetectorPanelProps) {
  const [provider, setProvider] = useState<DetectorProvider>(
    status.gptzero ? "gptzero" : "sapling",
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DetectorResult | null>(null);

  const anyConfigured = status.gptzero || status.sapling;
  const selectedConfigured =
    provider === "gptzero" ? status.gptzero : status.sapling;

  const runCheck = async () => {
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch("/api/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, text: getText() }),
      });
      const data = (await res.json()) as DetectorResult;
      setResult(data);
    } catch (err) {
      setResult({
        provider,
        configured: selectedConfigured,
        isEstimate: true,
        label: `${provider === "gptzero" ? "GPTZero" : "Sapling"} estimate`,
        error: err instanceof Error ? err.message : "Request failed.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-serif text-lg font-medium text-ink">
            Optional external detector check
          </h3>
          <p className="mt-0.5 text-xs text-ink-muted">
            Pluggable server-side check via GPTZero or Sapling. Results are always labelled as an estimate; no score is shown without a configured API key.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as DetectorProvider);
              setResult(null);
            }}
            className="rounded-md border border-line bg-paper px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:outline-none"
          >
            <option value="gptzero">
              GPTZero {status.gptzero ? "(configured)" : "(no key)"}
            </option>
            <option value="sapling">
              Sapling {status.sapling ? "(configured)" : "(no key)"}
            </option>
          </select>
          <button
            type="button"
            disabled={!selectedConfigured || loading}
            onClick={runCheck}
            className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
          >
            {loading ? "Checking..." : "Run estimate"}
          </button>
        </div>
      </div>

      {!anyConfigured && (
        <p className="mt-3 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
          Disabled: set <code className="font-mono text-[11px]">GPTZERO_API_KEY</code> or{" "}
          <code className="font-mono text-[11px]">SAPLING_API_KEY</code> in{" "}
          <code className="font-mono text-[11px]">.env.local</code> to enable live third-party estimates.
        </p>
      )}

      {result && result.error && (
        <p className="mt-3 rounded-md border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad-ink">
          {result.error}
        </p>
      )}

      {result &&
        result.configured &&
        !result.error &&
        typeof result.estimatedAiScore === "number" && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-paper px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  {result.label}
                </span>
                <span className="rounded border border-warn-border bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warn-ink">
                  estimate
                </span>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {result.verdict ? `Verdict: ${result.verdict}` : "Third-party statistical estimate"}
                {result.modelVersion ? ` · Model: ${result.modelVersion}` : ""}
              </p>
            </div>
            <div className="font-mono text-2xl font-semibold text-ink">
              {result.estimatedAiScore.toFixed(1)}%
              <span className="ml-1 text-xs font-normal text-ink-muted">AI likelihood</span>
            </div>
          </div>
        )}
    </div>
  );
}
