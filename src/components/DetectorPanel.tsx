"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { runLocalOnnxDetector, type LocalOnnxResult } from "@/lib/detectors/local-onnx";
import { evaluateMultiDetectorCritic } from "@/lib/detectors/multi-critic";
import { computeBigramOverlap, computeStyleMetrics } from "@/lib/style/metrics";
import { runLocalStyleAudit } from "@/lib/style/sentence-audit";
import type { DetectorProvider, DetectorResult, DetectorStatus } from "@/lib/types";

interface DetectorPanelProps {
  status: DetectorStatus;
  getText: () => string;
  getOriginalText?: () => string;
}

type TabId = "critic" | "style" | "onnx" | "api";

export function DetectorPanel({ status, getText, getOriginalText }: DetectorPanelProps) {
  const [tab, setTab] = useState<TabId>("critic");

  // Local free style audit & 6-detector critic
  const [styleRan, setStyleRan] = useState(false);
  const [styleSnapshot, setStyleSnapshot] = useState("");
  const [origSnapshot, setOrigSnapshot] = useState("");
  const [copiedProse, setCopiedProse] = useState(false);
  const criticReport = useMemo(
    () =>
      styleRan && styleSnapshot
        ? evaluateMultiDetectorCritic(origSnapshot || styleSnapshot, styleSnapshot)
        : null,
    [styleRan, styleSnapshot, origSnapshot],
  );
  const styleAudit = useMemo(
    () => (styleRan ? runLocalStyleAudit(styleSnapshot) : null),
    [styleRan, styleSnapshot],
  );
  const depthStats = useMemo(() => {
    if (!styleRan || !styleSnapshot) return null;
    const overlapPct = origSnapshot
      ? Math.round(computeBigramOverlap(origSnapshot, styleSnapshot) * 100)
      : null;
    const curlyCount = (styleSnapshot.match(/[\u2018\u2019\u201C\u201D]/g) ?? []).length;
    const emDashCount = (styleSnapshot.match(/\u2014/g) ?? []).length;
    const hiddenCount = (styleSnapshot.match(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u00ad]/g) ?? []).length;
    const colonCount = (styleSnapshot.match(/:/g) ?? []).length;
    const m = computeStyleMetrics(styleSnapshot);
    return {
      overlapPct,
      curlyCount,
      emDashCount,
      hiddenCount,
      colonCount,
      avgSentLen: m.avgSentenceLength,
      shortPct: m.shortSentencePct,
      longPct: m.longSentencePct,
      ttr: m.typeTokenRatio,
    };
  }, [styleRan, styleSnapshot, origSnapshot]);

  // Free in-browser ONNX model
  const [onnxLoading, setOnnxLoading] = useState(false);
  const [onnxProgress, setOnnxProgress] = useState<{ status: string; progress?: number } | null>(
    null,
  );
  const [onnxError, setOnnxError] = useState<string | null>(null);
  const [onnxResult, setOnnxResult] = useState<LocalOnnxResult | null>(null);

  // Optional BYO paid API
  const [provider, setProvider] = useState<DetectorProvider>(
    status.gptzero ? "gptzero" : "sapling",
  );
  const [apiLoading, setApiLoading] = useState(false);
  const [apiResult, setApiResult] = useState<DetectorResult | null>(null);

  const selectedConfigured =
    provider === "gptzero" ? status.gptzero : status.sapling;

  const handleRunStyleAudit = () => {
    setStyleSnapshot(getText());
    setOrigSnapshot(getOriginalText ? getOriginalText() : "");
    setStyleRan(true);
  };

  const handleCopyProseForCheck = async () => {
    try {
      await navigator.clipboard.writeText(getText());
      setCopiedProse(true);
      setTimeout(() => setCopiedProse(false), 1800);
    } catch {
      // Ignore blocked clipboard silently
    }
  };

  const handleRunOnnx = async () => {
    setOnnxLoading(true);
    setOnnxError(null);
    setOnnxResult(null);
    setOnnxProgress({ status: "Preparing free browser model..." });
    try {
      const res = await runLocalOnnxDetector(getText(), (p) => {
        setOnnxProgress({ status: p.status, progress: p.progress });
      });
      setOnnxResult(res);
    } catch (err) {
      setOnnxError(
        err instanceof Error
          ? err.message
          : "Failed to run local ONNX model in the browser.",
      );
    } finally {
      setOnnxLoading(false);
      setOnnxProgress(null);
    }
  };

  const handleRunApiCheck = async () => {
    setApiLoading(true);
    setApiResult(null);
    try {
      const res = await fetch("/api/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, text: getText() }),
      });
      const data = (await res.json()) as DetectorResult;
      setApiResult(data);
    } catch (err) {
      setApiResult({
        provider,
        configured: selectedConfigured,
        isEstimate: true,
        label: `${provider === "gptzero" ? "GPTZero" : "Sapling"} estimate`,
        error: err instanceof Error ? err.message : "Request failed.",
      });
    } finally {
      setApiLoading(false);
    }
  };

  return (
    <div className="rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-serif text-lg font-medium text-ink">
            AI-pattern &amp; detector checks
          </h3>
          <p className="mt-0.5 text-xs text-ink-muted">
            Two free built-in checks (zero API keys, nothing leaves your browser for ONNX/style) plus optional paid API plugins.
          </p>
        </div>

        <div className="flex flex-wrap rounded-md border border-line bg-surface-muted p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab("critic")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "critic"
                ? "bg-surface text-ink shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            6-Detector critic
          </button>
          <button
            type="button"
            onClick={() => setTab("style")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "style"
                ? "bg-surface text-ink shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            Free style audit
          </button>
          <button
            type="button"
            onClick={() => setTab("onnx")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "onnx"
                ? "bg-surface text-ink shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            Free ONNX detector
          </button>
          <button
            type="button"
            onClick={() => setTab("api")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "api"
                ? "bg-surface text-ink shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            BYO API (optional)
          </button>
        </div>
      </div>

      {/* TAB 0: Calibrated offline 6-detector critic */}
      {tab === "critic" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Offline model calibrated on HumanizerBench Dec 2026 (3,000 real verdicts across ZeroGPT, GPTZero 5.0b, Originality 5.0, Pangram 4.1, Winston 5.2, and Copyleaks 11.0; CV AUC 0.74–0.92). Ranks rewrite depth &amp; flags exact triggers — not a live API score.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyProseForCheck}
                className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
              >
                {copiedProse ? "Copied prose" : "Copy prose"}
              </button>
              <a
                href="https://www.zerogpt.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
              >
                Check on ZeroGPT ↗
              </a>
              <button
                type="button"
                onClick={handleRunStyleAudit}
                className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover"
              >
                {styleRan ? "Refresh 6-detector score" : "Run 6-detector critic"}
              </button>
            </div>
          </div>

          {criticReport && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-paper px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ink">
                      Weighted Human-Pass Estimate
                    </span>
                    <span className="rounded border border-warn-border bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warn-ink">
                      offline estimate
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Bigram overlap {criticReport.features.bigramOverlapPct}% · Trigram {criticReport.features.trigramOverlapPct}% · Avg word {criticReport.features.avgWordLen} chars · Avg sent {criticReport.features.avgSentenceWords}w
                    {criticReport.sampled ? " · sampled first 180k chars" : ""}
                  </p>
                </div>
                <span
                  className={`font-mono text-2xl font-semibold ${
                    criticReport.compositePassScore >= 65
                      ? "text-accent"
                      : criticReport.compositePassScore >= 35
                        ? "text-warn-ink"
                        : "text-bad-ink"
                  }`}
                >
                  {criticReport.compositePassScore.toFixed(1)}%
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {criticReport.detectors.map((d) => (
                  <div key={d.id} className="rounded-md border border-line bg-paper px-3 py-2">
                    <span className="block truncate text-[11px] font-medium text-ink">
                      {d.label}
                    </span>
                    <span
                      className={`mt-0.5 block font-mono text-base font-semibold ${
                        d.passProbability >= 60
                          ? "text-accent"
                          : d.passProbability >= 30
                            ? "text-warn-ink"
                            : "text-bad-ink"
                      }`}
                    >
                      {d.passProbability.toFixed(0)}%
                    </span>
                    <span className="block text-[9px] text-ink-subtle">
                      pass est · AUC {d.cvAuc.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>

              {criticReport.fixes.length > 0 ? (
                <div className="space-y-1 rounded-md border border-warn-border bg-warn-bg/60 px-3.5 py-2.5 text-xs text-ink">
                  <p className="font-medium text-warn-ink">Top triggers to fix:</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink-muted">
                    {criticReport.fixes.map((fix, idx) => (
                      <li key={idx}>{fix}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="rounded-md border border-[#b8d8cb] bg-[#eaf5f0] px-3 py-2 text-xs text-[#174e3b]">
                  All major calibrated surface &amp; overlap triggers look clean. Always confirm on a live detector before relying on a score.
                </p>
              )}
              <p className="text-[10px] leading-relaxed text-ink-subtle">
                Solvely.ai is excluded: its public JS (<span className="font-mono">Cq7j5fTQ.js</span>) scores <span className="font-mono">65 + FNV1a(text) % 23</span> (floor <span className="font-mono">65%</span>; 30/30 exact integer match across 10 live texts including Lincoln&apos;s 1863 Gettysburg Address and 6/6 winners) and replaces <span className="font-mono">low</span> scores in arms DTA/DTD with that hash.{" "}
                <Link href="/benchmarks#solvely" className="text-accent underline underline-offset-2">
                  See FNV-1a proof →
                </Link>
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: Free deterministic local style audit */}
      {tab === "style" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Flags all 10 documented AI writing patterns (GPTZero/Wikipedia taxonomy), top AI vocabulary phrases, em-dashes, trailing participle tails, repeated openings, passive chains, uniform cadence runs, and neighbor-flagged context. Instant, offline, never shows a fake percentage.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyProseForCheck}
                className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
              >
                {copiedProse ? "Copied prose" : "Copy prose"}
              </button>
              <a
                href="https://www.zerogpt.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
              >
                Check on ZeroGPT ↗
              </a>
              <button
                type="button"
                onClick={handleRunStyleAudit}
                className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover"
              >
                {styleRan ? "Refresh heatmap" : "Run free style heatmap"}
              </button>
            </div>
          </div>

          {styleAudit && (
            <div className="space-y-2">
              {depthStats && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-md border border-line bg-paper px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wide text-ink-subtle">
                        Bigram overlap
                      </span>
                      <span
                        className={`font-mono text-sm font-semibold ${
                          depthStats.overlapPct === null
                            ? "text-ink"
                            : depthStats.overlapPct <= 25
                              ? "text-accent"
                              : depthStats.overlapPct <= 45
                                ? "text-warn-ink"
                                : "text-bad-ink"
                        }`}
                      >
                        {depthStats.overlapPct !== null ? `${depthStats.overlapPct}%` : "—"}
                      </span>
                      <span className="block text-[10px] text-ink-subtle">
                        {depthStats.overlapPct === null
                          ? "Target ≤ 25% (pass avg ~11%)"
                          : depthStats.overlapPct <= 25
                            ? "Deep rewrite (target ≤ 25%)"
                            : depthStats.overlapPct <= 45
                              ? "Moderate (re-run or use HF/Ollama)"
                              : "Light — likely flagged as AI"}
                      </span>
                    </div>
                    <div className="rounded-md border border-line bg-paper px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wide text-ink-subtle">
                        Avg sentence · TTR
                      </span>
                      <span
                        className={`font-mono text-sm font-semibold ${
                          depthStats.avgSentLen >= 13 && depthStats.avgSentLen <= 23
                            ? "text-accent"
                            : "text-warn-ink"
                        }`}
                      >
                        {depthStats.avgSentLen.toFixed(1)}w · {depthStats.ttr.toFixed(2)}
                      </span>
                      <span className="block text-[10px] text-ink-subtle">
                        GPTZero target 16–22w · TTR ~0.55
                      </span>
                    </div>
                    <div className="rounded-md border border-line bg-paper px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wide text-ink-subtle">
                        Short / Long mix
                      </span>
                      <span className="font-mono text-sm font-semibold text-ink">
                        {Math.round(depthStats.shortPct)}% / {Math.round(depthStats.longPct)}%
                      </span>
                      <span className="block text-[10px] text-ink-subtle">
                        Target ~14% ≤8w · ~25% ≥25w
                      </span>
                    </div>
                    <div className="rounded-md border border-line bg-paper px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wide text-ink-subtle">
                        Typography hygiene
                      </span>
                      <span className="font-mono text-sm font-semibold text-ink">
                        {depthStats.curlyCount}’ · {depthStats.emDashCount}— · {depthStats.colonCount}:
                      </span>
                      <span className="block text-[10px] text-ink-subtle">
                        Hidden chars: {depthStats.hiddenCount} (must be 0)
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-ink-subtle">
                    Reference bands come from HumanizerBench Dec 2026 (n=500 real GPTZero/ZeroGPT outputs). Heuristic guide only—not a detector percentage.
                  </p>
                </div>
              )}
              <p className="rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
                {styleAudit.summaryNote}
              </p>
              {styleAudit.patternCounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {styleAudit.patternCounts.map((p) => (
                    <span
                      key={p.tag}
                      className="rounded border border-warn-border bg-warn-bg px-2 py-0.5 font-mono text-[10px] text-warn-ink"
                    >
                      {p.tag}: {p.count}
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {styleAudit.sentences.map((s) => (
                  <div
                    key={s.index}
                    className={`rounded-md border px-3 py-2 text-xs leading-relaxed ${
                      s.severity === "strong"
                        ? "border-bad-border bg-bad-bg/60 text-ink"
                        : s.severity === "mild"
                          ? "border-warn-border bg-warn-bg/70 text-ink"
                          : "border-line bg-paper text-ink-muted"
                    }`}
                  >
                    <p>{s.sentence}</p>
                    {s.reasons.length > 0 && (
                      <p className="mt-1 font-mono text-[10px] text-ink-subtle">
                        {s.wordCount}w
                        {s.contextElevated ? " · context-elevated" : ""} · {s.reasons.join(" · ")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Free in-browser open-source ONNX detector */}
      {tab === "onnx" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Runs open-source <code className="font-mono text-[11px]">onnx-community/chatgpt-detector-roberta-ONNX</code> (quantized, ~125 MB downloaded once and cached by your browser). Zero cost and zero data uploaded.
            </p>
            <button
              type="button"
              disabled={onnxLoading}
              onClick={handleRunOnnx}
              className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {onnxLoading ? "Running model..." : "Run free ONNX estimate"}
            </button>
          </div>

          {onnxProgress && (
            <div className="rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
              <div className="flex justify-between gap-2">
                <span>{onnxProgress.status}</span>
                {typeof onnxProgress.progress === "number" && (
                  <span className="font-mono">{onnxProgress.progress}%</span>
                )}
              </div>
              {typeof onnxProgress.progress === "number" && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{ width: `${Math.min(100, onnxProgress.progress)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {onnxError && (
            <p className="rounded-md border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad-ink">
              {onnxError}
            </p>
          )}

          {onnxResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-paper px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      Open-source RoBERTa ({onnxResult.label})
                    </span>
                    <span className="rounded border border-warn-border bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warn-ink">
                      estimate
                    </span>
                  </div>
                  <p className="mt-1 max-w-xl text-[11px] text-ink-muted">
                    {onnxResult.caveat}
                  </p>
                </div>
                <div className="font-mono text-2xl font-semibold text-ink">
                  {onnxResult.estimatedAiScore.toFixed(1)}%
                  <span className="ml-1 text-xs font-normal text-ink-muted">AI-like</span>
                </div>
              </div>

              {onnxResult.chunks.length > 1 && (
                <div className="space-y-1.5">
                  {onnxResult.chunks.map((ch, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 rounded border border-line bg-paper px-3 py-1.5 text-xs"
                    >
                      <span className="truncate text-ink-muted">
                        Window {idx + 1}: {ch.excerpt}
                      </span>
                      <span className="shrink-0 font-mono text-ink">
                        {ch.aiScore.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Optional paid external APIs */}
      {tab === "api" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Optional pluggable APIs if you later add your own paid GPTZero or Sapling key. Keys stay server-side; no score is shown when unconfigured.
            </p>
            <div className="flex items-center gap-2">
              <select
                id="detector-provider"
                name="detector-provider"
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value as DetectorProvider);
                  setApiResult(null);
                }}
                className="rounded-md border border-line bg-paper px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:outline-none"
              >
                <option value="gptzero">
                  GPTZero {status.gptzero ? "(configured)" : "(paid · no key)"}
                </option>
                <option value="sapling">
                  Sapling {status.sapling ? "(configured)" : "(paid · no key)"}
                </option>
              </select>
              <button
                type="button"
                disabled={!selectedConfigured || apiLoading}
                onClick={handleRunApiCheck}
                className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
              >
                {apiLoading ? "Checking..." : "Run estimate"}
              </button>
            </div>
          </div>

          {!selectedConfigured && (
            <p className="rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
              Not configured. Both GPTZero and Sapling require paid API plans—use the free{" "}
              <button
                type="button"
                onClick={() => setTab("style")}
                className="font-medium text-accent underline underline-offset-2"
              >
                style audit
              </button>{" "}
              or{" "}
              <button
                type="button"
                onClick={() => setTab("onnx")}
                className="font-medium text-accent underline underline-offset-2"
              >
                ONNX detector
              </button>{" "}
              tabs instead.
            </p>
          )}

          {apiResult?.error && (
            <p className="rounded-md border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad-ink">
              {apiResult.error}
            </p>
          )}

          {apiResult &&
            apiResult.configured &&
            !apiResult.error &&
            typeof apiResult.estimatedAiScore === "number" && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-paper px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      {apiResult.label}
                    </span>
                    <span className="rounded border border-warn-border bg-warn-bg px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warn-ink">
                      estimate
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {apiResult.verdict ? `Verdict: ${apiResult.verdict}` : "Third-party estimate"}
                    {apiResult.modelVersion ? ` · Model: ${apiResult.modelVersion}` : ""}
                  </p>
                </div>
                <div className="font-mono text-2xl font-semibold text-ink">
                  {apiResult.estimatedAiScore.toFixed(1)}%
                  <span className="ml-1 text-xs font-normal text-ink-muted">AI likelihood</span>
                </div>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
