"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildChunks } from "@/lib/chunking";
import { parseFileInBrowser } from "@/lib/parsing/client-parser";
import { tableToText } from "@/lib/parsing/text-parser";
import { lockUnitsPlaceholders } from "@/lib/placeholders";
import { computeStyleMetrics, evaluateStyleWarnings } from "@/lib/style/metrics";
import { exportBlocksToText } from "@/lib/export/text-export";
import {
  DEFAULT_OLLAMA_URL,
  listLocalOllamaModels,
  rewriteBlockWithOllama,
  rewriteChunkWithOllama,
  type OllamaModelInfo,
} from "@/lib/llm/ollama-client";
import {
  HfSpaceQuotaError,
  rewriteBlockWithHfSpace,
  rewriteChunkWithHfSpace,
} from "@/lib/llm/hf-space-client";
import type {
  DetectorStatus,
  MeaningVerification,
  ParsedDocument,
  ProcessedBlock,
  RewriteMode,
  Tone,
} from "@/lib/types";
import { DetectorPanel } from "./DetectorPanel";
import { ExportBar } from "./ExportBar";
import { ProgressBar } from "./ProgressBar";
import { SideBySideDiff } from "./SideBySideDiff";
import { StatsBar } from "./StatsBar";
import { type ByokConfig, type ComputeEngine, UploadPanel } from "./UploadPanel";

const MAX_METRICS_CHARS = 180_000;

function collectProse(
  blocks: ProcessedBlock[],
  which: "original" | "rewritten",
  maxChars = MAX_METRICS_CHARS,
): string {
  const parts: string[] = [];
  let total = 0;
  for (const b of blocks) {
    if (!b.rewritable) continue;
    if (b.type === "table") {
      const rows = which === "original" ? b.originalRows : b.rewrittenRows;
      if (rows) {
        for (let r = b.hasHeaderRow ? 1 : 0; r < rows.length; r++) {
          const line = rows[r].join(". ");
          parts.push(line);
          total += line.length + 2;
          if (total >= maxChars) return parts.join("\n\n").slice(0, maxChars);
        }
      }
      continue;
    }
    const text = which === "original" ? b.originalText : b.rewrittenText;
    if (text.trim()) {
      parts.push(text);
      total += text.length + 2;
      if (total >= maxChars) return parts.join("\n\n").slice(0, maxChars);
    }
  }
  return parts.join("\n\n");
}

function toInitialBlocks(doc: ParsedDocument): ProcessedBlock[] {
  return doc.blocks.map((b) => ({
    ...b,
    originalText: b.text,
    originalRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
    rewrittenText: b.text,
    rewrittenRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
    status: b.rewritable ? "pending" : "locked",
    attempts: 0,
  }));
}

export function HumanizeWorkspace() {
  const [status, setStatus] = useState<DetectorStatus>({
    gptzero: false,
    sapling: false,
    geminiConfigured: true,
    geminiModel: "gemini-3.5-flash-lite",
  });
  const [parsedDoc, setParsedDoc] = useState<ParsedDocument | null>(null);
  const [blocks, setBlocks] = useState<ProcessedBlock[]>([]);
  const [tone, setTone] = useState<Tone>("academic");
  const [mode, setMode] = useState<RewriteMode>("standard");
  const [engine, setEngine] = useState<ComputeEngine>("hf_space");
  const [hfToken, setHfToken] = useState("");
  const [hfQuotaPaused, setHfQuotaPaused] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState(DEFAULT_OLLAMA_URL);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [ollamaModel, setOllamaModel] = useState("");
  const [ollamaCandidates, setOllamaCandidates] = useState(2);
  const [byok, setByok] = useState<ByokConfig>({
    geminiKey: "",
    compatKey: "",
    compatUrl: "",
    compatModel: "",
  });
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [isDetectingOllama, setIsDetectingOllama] = useState(false);
  const [paragraphsOnly, setParagraphsOnly] = useState(false);
  const [writingSample, setWritingSample] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pauseRef = useRef(false);
  const stopRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [hasCompleted, setHasCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDiffHighlights, setShowDiffHighlights] = useState(true);
  const [regeneratingBlockId, setRegeneratingBlockId] = useState<string | null>(null);
  const originalDocxBytesRef = useRef<ArrayBuffer | null>(null);
  const [hasOriginalDocx, setHasOriginalDocx] = useState(false);

  const [progress, setProgress] = useState({
    completed: 0,
    total: 0,
    lockedPlaceholders: 0,
    retries: 0,
    flagged: 0,
    activeMessage: "Ready",
  });

  useEffect(() => {
    fetch("/api/detect/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: DetectorStatus | null) => {
        if (data) setStatus(data);
      })
      .catch(() => {
        // Leave defaults if status check fails
      });
  }, []);

  // Compute beforeMetrics once per uploaded document so 100 MB+ runs stay responsive.
  const beforeMetrics = useMemo(
    () =>
      computeStyleMetrics(
        parsedDoc
          ? collectProse(toInitialBlocks(parsedDoc), "original", MAX_METRICS_CHARS)
          : "",
      ),
    [parsedDoc],
  );
  const afterMetrics = useMemo(
    () => computeStyleMetrics(collectProse(blocks, "rewritten", MAX_METRICS_CHARS)),
    [blocks],
  );

  const handleFileSelected = async (file: File) => {
    setError(null);
    setIsParsing(true);
    setHasCompleted(false);
    try {
      const isDocx = file.name.toLowerCase().endsWith(".docx");
      // Read .docx bytes once and reuse the same ArrayBuffer for both parsing and in-place export.
      const rawBytes = isDocx ? await file.arrayBuffer() : null;
      const doc = await parseFileInBrowser(file, rawBytes);
      originalDocxBytesRef.current = rawBytes;
      setHasOriginalDocx(Boolean(rawBytes));
      setParsedDoc(doc);
      setBlocks(toInitialBlocks(doc));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse file.");
    } finally {
      setIsParsing(false);
    }
  };

  const handlePasteSubmitted = async (text: string) => {
    setError(null);
    setIsParsing(true);
    setHasCompleted(false);
    try {
      const file = new File([text], "pasted-document.md", { type: "text/markdown" });
      const doc = await parseFileInBrowser(file);
      originalDocxBytesRef.current = null;
      setHasOriginalDocx(false);
      setParsedDoc(doc);
      setBlocks(toInitialBlocks(doc));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse text.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleClearDocument = () => {
    originalDocxBytesRef.current = null;
    setHasOriginalDocx(false);
    setParsedDoc(null);
    setBlocks([]);
    setHasCompleted(false);
    setHfQuotaPaused(false);
    setError(null);
    setProgress({
      completed: 0,
      total: 0,
      lockedPlaceholders: 0,
      retries: 0,
      flagged: 0,
      activeMessage: "Ready",
    });
  };

  const handleDetectOllama = async () => {
    setOllamaError(null);
    setIsDetectingOllama(true);
    try {
      const models = await listLocalOllamaModels(ollamaUrl);
      setOllamaModels(models);
      if (models.length === 0) {
        setOllamaModel("");
        setOllamaError("Ollama is running, but no models are installed.");
      } else {
        const preferred =
          models.find((m) => /humanizer/i.test(m.name)) ??
          models.find((m) => /gemma/i.test(m.name)) ??
          models[0];
        setOllamaModel(preferred.name);
      }
    } catch (err) {
      setOllamaModels([]);
      setOllamaModel("");
      setOllamaError(
        err instanceof Error ? err.message : "Could not reach local Ollama.",
      );
    } finally {
      setIsDetectingOllama(false);
    }
  };

  const waitWhilePaused = async () => {
    while (pauseRef.current && !stopRef.current) {
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  const handleTogglePause = () => {
    const next = !pauseRef.current;
    pauseRef.current = next;
    setIsPaused(next);
    setProgress((p) => ({
      ...p,
      activeMessage: next
        ? "Paused — resume anytime or export current progress."
        : "Resuming...",
    }));
  };

  const handleStop = () => {
    stopRef.current = true;
    pauseRef.current = false;
    setIsPaused(false);
    abortRef.current?.abort();
  };

  const runPipeline = async (opts?: { resume?: boolean; overrideEngine?: ComputeEngine }) => {
    if (!parsedDoc) return;
    const activeEngine = opts?.overrideEngine ?? engine;
    if (opts?.overrideEngine && opts.overrideEngine !== engine) {
      setEngine(opts.overrideEngine);
    }
    const isResume = Boolean(opts?.resume && blocks.length > 0);
    setError(null);
    setHfQuotaPaused(false);
    pauseRef.current = false;
    stopRef.current = false;
    setIsPaused(false);
    setIsRunning(true);
    setHasCompleted(false);
    const controller = new AbortController();
    abortRef.current = controller;

    const doneBlockIds = new Set(
      isResume
        ? blocks
            .filter((b) => b.status === "ok" || b.status === "retried" || b.status === "edited")
            .map((b) => b.id)
        : [],
    );

    const effectiveBlocks = parsedDoc.blocks.map((b) => {
      const allowType = !paragraphsOnly || b.type === "paragraph";
      return {
        ...b,
        rewritable: b.rewritable && allowType && !doneBlockIds.has(b.id),
      };
    });

    if (!isResume) {
      const initialBlocks = parsedDoc.blocks.map((b) => {
        const allowType = !paragraphsOnly || b.type === "paragraph";
        const rew = b.rewritable && allowType;
        return {
          ...b,
          originalText: b.text,
          originalRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
          rewrittenText: b.text,
          rewrittenRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
          status: rew ? ("pending" as const) : ("locked" as const),
          attempts: 0,
        };
      });
      setBlocks(initialBlocks);
    }

    const chunkOpts =
      activeEngine === "hf_space"
        ? { minWords: 220, maxWords: 500, maxUnits: 32, contextWords: 55 }
        : undefined;
    const chunks = buildChunks(effectiveBlocks, chunkOpts);
    if (chunks.length === 0) {
      setIsRunning(false);
      setHasCompleted(true);
      setProgress({
        completed: 0,
        total: 0,
        lockedPlaceholders: 0,
        retries: 0,
        flagged: 0,
        activeMessage: isResume
          ? "No remaining blocks left to rewrite."
          : "No rewritable prose blocks found.",
      });
      return;
    }

    const totalLocked = chunks.reduce(
      (sum, ch) =>
        sum + lockUnitsPlaceholders(ch.units.map((u) => ({ key: u.key, text: u.text }))).allEntries.length,
      0,
    );

    setProgress({
      completed: 0,
      total: chunks.length,
      lockedPlaceholders: totalLocked,
      retries: 0,
      flagged: 0,
      activeMessage:
        activeEngine === "hf_space"
          ? `Running ${chunks.length} chunk${chunks.length === 1 ? "" : "s"} on public jialinyyzz/humanizer 12B Space...`
          : activeEngine === "ollama"
            ? `Running ${chunks.length} chunk${chunks.length === 1 ? "" : "s"} locally via Ollama (${ollamaModel})...`
            : mode === "deep_pivot" || mode === "reconstruct"
              ? `Starting ${chunks.length} chunk${chunks.length === 1 ? "" : "s"} in ${mode === "deep_pivot" ? "Deep Pivot" : "Reconstruct"} mode...`
              : `Starting ${chunks.length} chunk${chunks.length === 1 ? "" : "s"} in parallel with ${status.geminiModel}...`,
    });

    type ChunkApiResponse = {
      status: "ok" | "retried" | "flagged_original";
      attempts: number;
      restoredByKey: Record<string, string>;
      lockedCount: number;
      verification: MeaningVerification;
      styleWarnings: string[];
      flagReason?: string;
      error?: string;
    };

    let completed = 0;
    let retried = 0;
    let flagged = 0;
    let nextIdx = 0;
    let hitQuota = false;
    const errors: string[] = [];

    // Sequential for HF Space & local Ollama; 2 concurrent for Cloud API.
    const concurrency = activeEngine === "cloud" ? Math.min(2, chunks.length) : 1;

    const applyChunkResult = (
      chunkIdx: number,
      outcome: ChunkApiResponse,
    ) => {
      const chunk = chunks[chunkIdx];
      setBlocks((prev) =>
        prev.map((block) => {
          const matchingUnits = chunk.units.filter((u) => u.blockId === block.id);
          if (matchingUnits.length === 0) return block;

          if (block.type === "table") {
            const nextRows = (block.rewrittenRows ?? block.originalRows ?? []).map((r) => [...r]);
            for (const u of matchingUnits) {
              if (typeof u.rowIndex === "number" && typeof u.colIndex === "number" && nextRows[u.rowIndex]) {
                nextRows[u.rowIndex][u.colIndex] =
                  outcome.status === "flagged_original"
                    ? u.text
                    : (outcome.restoredByKey[u.key] ?? u.text);
              }
            }
            return {
              ...block,
              rewrittenRows: nextRows,
              rewrittenText: tableToText(nextRows),
              status: outcome.status,
              attempts: outcome.attempts,
              flagReason: outcome.flagReason,
              verification: {
                ...outcome.verification,
                styleWarnings: outcome.styleWarnings,
              },
            };
          }

          const unit = matchingUnits[0];
          const nextText =
            outcome.status === "flagged_original"
              ? unit.text
              : (outcome.restoredByKey[unit.key] ?? unit.text);
          return {
            ...block,
            rewrittenText: nextText,
            status: outcome.status,
            attempts: outcome.attempts,
            flagReason: outcome.flagReason,
            verification: {
              ...outcome.verification,
              styleWarnings: outcome.styleWarnings,
            },
          };
        }),
      );
    };

    const callCloudWithSplit = async (
      units: (typeof chunks)[number]["units"],
      previousContext: string,
      reqHeaders: Record<string, string>,
      depth = 0,
    ): Promise<ChunkApiResponse> => {
      const safeCtx = previousContext.slice(-900);
      let lastErr = "Network error.";
      for (let netTry = 0; netTry < 2; netTry++) {
        try {
          const res = await fetch("/api/humanize-chunk", {
            method: "POST",
            headers: reqHeaders,
            signal: controller.signal,
            body: JSON.stringify({
              units,
              tone,
              mode,
              writingSample,
              previousContext: safeCtx,
            }),
          });
          const data = (await res.json()) as ChunkApiResponse;
          if (!res.ok) {
            const msg = data.error || `HTTP ${res.status}`;
            if (
              units.length > 1 &&
              depth < 3 &&
              (res.status === 400 || res.status === 413 || res.status === 504 || /timed out|too big/i.test(msg))
            ) {
              const mid = Math.ceil(units.length / 2);
              const left = await callCloudWithSplit(units.slice(0, mid), safeCtx, reqHeaders, depth + 1);
              const rightCtx = units.slice(0, mid).map((u) => left.restoredByKey[u.key] ?? u.text).join(" ").slice(-700);
              const right = await callCloudWithSplit(units.slice(mid), rightCtx, reqHeaders, depth + 1);
              return {
                status:
                  left.status === "flagged_original" || right.status === "flagged_original"
                    ? "flagged_original"
                    : left.status === "retried" || right.status === "retried"
                      ? "retried"
                      : "ok",
                attempts: Math.max(left.attempts, right.attempts),
                restoredByKey: { ...left.restoredByKey, ...right.restoredByKey },
                lockedCount: left.lockedCount + right.lockedCount,
                verification: {
                  meaningPreserved: left.verification.meaningPreserved && right.verification.meaningPreserved,
                  droppedFacts: [...left.verification.droppedFacts, ...right.verification.droppedFacts].slice(0, 8),
                  addedFacts: [...left.verification.addedFacts, ...right.verification.addedFacts].slice(0, 8),
                  alteredTerms: [...left.verification.alteredTerms, ...right.verification.alteredTerms].slice(0, 8),
                  reason: "Sub-split automatically after request limit/timeout.",
                },
                styleWarnings: [...new Set([...left.styleWarnings, ...right.styleWarnings])].slice(0, 8),
                flagReason: left.flagReason || right.flagReason,
              };
            }
            throw new Error(msg);
          }
          return data;
        } catch (err) {
          if (stopRef.current) throw err;
          lastErr = err instanceof Error ? err.message : "Network error.";
          if (units.length > 1 && depth < 3 && /timed out|timeout|504|413|too big/i.test(lastErr)) {
            const mid = Math.ceil(units.length / 2);
            const left = await callCloudWithSplit(units.slice(0, mid), safeCtx, reqHeaders, depth + 1);
            const rightCtx = units.slice(0, mid).map((u) => left.restoredByKey[u.key] ?? u.text).join(" ").slice(-700);
            const right = await callCloudWithSplit(units.slice(mid), rightCtx, reqHeaders, depth + 1);
            return {
              status:
                left.status === "flagged_original" || right.status === "flagged_original"
                  ? "flagged_original"
                  : left.status === "retried" || right.status === "retried"
                    ? "retried"
                    : "ok",
              attempts: Math.max(left.attempts, right.attempts),
              restoredByKey: { ...left.restoredByKey, ...right.restoredByKey },
              lockedCount: left.lockedCount + right.lockedCount,
              verification: {
                meaningPreserved: left.verification.meaningPreserved && right.verification.meaningPreserved,
                droppedFacts: [...left.verification.droppedFacts, ...right.verification.droppedFacts].slice(0, 8),
                addedFacts: [...left.verification.addedFacts, ...right.verification.addedFacts].slice(0, 8),
                alteredTerms: [...left.verification.alteredTerms, ...right.verification.alteredTerms].slice(0, 8),
                reason: "Sub-split automatically after timeout.",
              },
              styleWarnings: [...new Set([...left.styleWarnings, ...right.styleWarnings])].slice(0, 8),
              flagReason: left.flagReason || right.flagReason,
            };
          }
        }
      }
      throw new Error(lastErr);
    };

    const callHfWithSplit = async (
      units: (typeof chunks)[number]["units"],
      depth = 0,
    ): Promise<ChunkApiResponse> => {
      const r = await rewriteChunkWithHfSpace({
        units: units.map((u) => ({ key: u.key, text: u.text })),
        hfToken,
        signal: controller.signal,
      });
      if (r.truncated && units.length > 1 && depth < 3) {
        const mid = Math.ceil(units.length / 2);
        const left = await callHfWithSplit(units.slice(0, mid), depth + 1);
        const right = await callHfWithSplit(units.slice(mid), depth + 1);
        return {
          status:
            left.status === "flagged_original" || right.status === "flagged_original"
              ? "flagged_original"
              : left.status === "retried" || right.status === "retried"
                ? "retried"
                : "ok",
          attempts: Math.max(left.attempts, right.attempts),
          restoredByKey: { ...left.restoredByKey, ...right.restoredByKey },
          lockedCount: left.lockedCount + right.lockedCount,
          verification: {
            meaningPreserved: left.verification.meaningPreserved && right.verification.meaningPreserved,
            droppedFacts: [...left.verification.droppedFacts, ...right.verification.droppedFacts].slice(0, 8),
            addedFacts: [],
            alteredTerms: [],
            reason: "Split automatically after HF Space output truncation.",
          },
          styleWarnings: [],
          flagReason: left.flagReason || right.flagReason,
        };
      }
      const keptOriginal = r.truncated || r.droppedLiterals.length > 0;
      return {
        status: keptOriginal ? "flagged_original" : r.attempts > 1 ? "retried" : "ok",
        attempts: r.attempts,
        restoredByKey: r.restoredByKey,
        lockedCount: lockUnitsPlaceholders(
          units.map((u) => ({ key: u.key, text: u.text })),
        ).allEntries.length,
        verification: {
          meaningPreserved: !keptOriginal,
          droppedFacts: r.droppedLiterals.slice(0, 8),
          addedFacts: [],
          alteredTerms: [],
          reason: r.truncated
            ? "HF Space truncated output — kept original."
            : keptOriginal
              ? `HF 12B dropped protected literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}.`
              : `Public jialinyyzz/humanizer 12B (${r.usedSectionMode ? "section mode" : "unit mode"}) preserved all protected literals.`,
        },
        styleWarnings: [],
        flagReason: r.truncated
          ? "Kept original — HF Space output truncated."
          : keptOriginal
            ? `Kept original — dropped literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}`
            : undefined,
      };
    };

    const worker = async () => {
      while (true) {
        await waitWhilePaused();
        if (stopRef.current || hitQuota) return;
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= chunks.length) return;
        const chunk = chunks[idx];

        let outcome: ChunkApiResponse | null = null;
        let lastErr = "";

        if (activeEngine === "hf_space") {
          try {
            outcome = await callHfWithSplit(chunk.units);
          } catch (err) {
            if (stopRef.current) return;
            if (err instanceof HfSpaceQuotaError) {
              hitQuota = true;
              setHfQuotaPaused(true);
              errors.push(err.message);
              return;
            }
            lastErr = err instanceof Error ? err.message : "HF Space error.";
          }
        } else if (activeEngine === "ollama") {
          try {
            const r = await rewriteChunkWithOllama({
              baseUrl: ollamaUrl,
              model: ollamaModel,
              units: chunk.units.map((u) => ({ key: u.key, text: u.text })),
              tone,
              writingSample,
              candidates: ollamaCandidates,
              signal: controller.signal,
            });
            if (stopRef.current) return;
            const keptOriginal = r.droppedLiterals.length > 0;
            outcome = {
              status: keptOriginal ? "flagged_original" : r.attempts > 1 ? "retried" : "ok",
              attempts: r.attempts,
              restoredByKey: r.restoredByKey,
              lockedCount: lockUnitsPlaceholders(
                chunk.units.map((u) => ({ key: u.key, text: u.text })),
              ).allEntries.length,
              verification: {
                meaningPreserved: !keptOriginal,
                droppedFacts: r.droppedLiterals.slice(0, 8),
                addedFacts: [],
                alteredTerms: [],
                reason: keptOriginal
                  ? `Local Ollama dropped protected literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}.`
                  : `Local Ollama (${ollamaModel}${r.usedSectionMode ? ", section mode" : ""}) preserved all protected literals.`,
              },
              styleWarnings: [],
              flagReason: keptOriginal
                ? `Kept original — dropped literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}`
                : undefined,
            };
          } catch (err) {
            if (stopRef.current) return;
            lastErr = err instanceof Error ? err.message : "Local Ollama error.";
          }
        } else {
          const reqHeaders: Record<string, string> = { "Content-Type": "application/json" };
          if (byok.geminiKey.trim()) reqHeaders["X-Humanize-Gemini-Key"] = byok.geminiKey.trim();
          if (byok.compatKey.trim()) reqHeaders["X-Humanize-Compat-Key"] = byok.compatKey.trim();
          if (byok.compatUrl.trim()) reqHeaders["X-Humanize-Compat-Url"] = byok.compatUrl.trim();
          if (byok.compatModel.trim()) reqHeaders["X-Humanize-Compat-Model"] = byok.compatModel.trim();
          try {
            outcome = await callCloudWithSplit(chunk.units, chunk.previousContext, reqHeaders);
          } catch (err) {
            if (stopRef.current) return;
            lastErr = err instanceof Error ? err.message : "Network error.";
          }
        }

        if (outcome) {
          applyChunkResult(idx, outcome);
          if (outcome.status === "retried") retried += 1;
          if (outcome.status === "flagged_original") flagged += 1;
        } else {
          const fallbackOutcome: ChunkApiResponse = {
            status: "flagged_original",
            attempts: 1,
            restoredByKey: {},
            lockedCount: 0,
            verification: {
              meaningPreserved: true,
              droppedFacts: [],
              addedFacts: [],
              alteredTerms: [],
              reason: `Kept original after request error: ${lastErr}`,
            },
            styleWarnings: [],
            flagReason: `Kept original after request error: ${lastErr}`,
          };
          applyChunkResult(idx, fallbackOutcome);
          flagged += 1;
          errors.push(`Chunk ${idx + 1}: ${lastErr}`);
        }

        completed += 1;
        setProgress({
          completed,
          total: chunks.length,
          lockedPlaceholders: totalLocked,
          retries: retried,
          flagged,
          activeMessage:
            completed < chunks.length
              ? `Completed ${completed}/${chunks.length} chunks — processing remaining...`
              : flagged > 0
                ? `Finished with ${flagged} flagged chunk${flagged === 1 ? "" : "s"} kept original.`
                : "All chunks rewritten and verified.",
        });
      }
    };

    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      if (hitQuota) {
        setProgress((p) => ({
          ...p,
          activeMessage: `Paused after ${completed}/${chunks.length} chunks (ZeroGPU free quota hit). Completed rewrites are kept — paste a free hf_... token, use Local Ollama, or finish remaining via Cloud API.`,
        }));
      } else if (stopRef.current) {
        setProgress((p) => ({
          ...p,
          activeMessage: `Stopped after ${completed}/${chunks.length} chunks — completed rewrites are kept for export.`,
        }));
      }
      if (errors.length > 0) {
        setError(errors.join(" | "));
      }
      setHasCompleted(true);
    } finally {
      abortRef.current = null;
      pauseRef.current = false;
      setIsPaused(false);
      setIsRunning(false);
    }
  };

  const handleRunHumanize = () => runPipeline();
  const handleResumeRemaining = (overrideEngine?: ComputeEngine) =>
    runPipeline({ resume: true, overrideEngine });

  const handleSaveEdit = (blockId: string, newText: string) => {
    const nextWarnings = evaluateStyleWarnings(computeStyleMetrics(newText));
    setBlocks((prev) =>
      prev.map((b) =>
        b.id === blockId
          ? {
              ...b,
              rewrittenText: newText,
              status: "edited",
              flagReason: undefined,
              verification: {
                meaningPreserved: b.verification?.meaningPreserved ?? true,
                droppedFacts: b.verification?.droppedFacts ?? [],
                addedFacts: b.verification?.addedFacts ?? [],
                alteredTerms: b.verification?.alteredTerms ?? [],
                reason: "Manually edited.",
                styleWarnings: nextWarnings,
              },
            }
          : b,
      ),
    );
  };

  const handleRevertBlock = (blockId: string) => {
    setBlocks((prev) =>
      prev.map((b) =>
        b.id === blockId
          ? {
              ...b,
              rewrittenText: b.originalText,
              rewrittenRows: b.originalRows ? b.originalRows.map((r) => [...r]) : undefined,
              status: b.rewritable ? "pending" : "locked",
              attempts: 0,
              flagReason: undefined,
              verification: undefined,
            }
          : b,
      ),
    );
  };

  const handleRegenerateBlock = async (blockId: string) => {
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return;
    const block = blocks[idx];
    const prevBlock = idx > 0 ? blocks[idx - 1] : undefined;
    const previousContext = prevBlock?.rewrittenText?.slice(-240) ?? "";

    setError(null);
    setRegeneratingBlockId(blockId);
    try {
      if (engine === "hf_space") {
        const r = await rewriteBlockWithHfSpace({
          text: block.originalText,
          hfToken,
          maxAttempts: 2,
        });
        const keptOriginal = r.truncated || r.droppedLiterals.length > 0;
        const updated: ProcessedBlock = {
          ...block,
          rewrittenText: keptOriginal ? block.originalText : r.rewrittenText,
          status: keptOriginal ? "flagged_original" : r.attempts > 1 ? "retried" : "ok",
          attempts: r.attempts,
          flagReason: r.truncated
            ? "Kept original — HF Space truncated output."
            : keptOriginal
              ? `Kept original — dropped literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}`
              : undefined,
          verification: {
            meaningPreserved: !keptOriginal,
            droppedFacts: r.droppedLiterals.slice(0, 8),
            addedFacts: [],
            alteredTerms: [],
            reason: keptOriginal
              ? `HF 12B could not preserve all protected literals.`
              : `Public jialinyyzz/humanizer 12B preserved all protected literals.`,
            styleWarnings: evaluateStyleWarnings(
              computeStyleMetrics(keptOriginal ? block.originalText : r.rewrittenText),
            ),
          },
        };
        setBlocks((prev) => prev.map((b) => (b.id === blockId ? updated : b)));
        return;
      }
      if (engine === "ollama") {
        if (!ollamaModel) {
          throw new Error("Select a local Ollama model first.");
        }
        const r = await rewriteBlockWithOllama({
          baseUrl: ollamaUrl,
          model: ollamaModel,
          text: block.originalText,
          tone,
          writingSample,
          candidates: ollamaCandidates,
        });
        const keptOriginal = r.droppedLiterals.length > 0;
        const updated: ProcessedBlock = {
          ...block,
          rewrittenText: keptOriginal ? block.originalText : r.rewrittenText,
          status: keptOriginal ? "flagged_original" : r.attempts > 1 ? "retried" : "ok",
          attempts: r.attempts,
          flagReason: keptOriginal
            ? `Kept original — dropped literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}`
            : undefined,
          verification: {
            meaningPreserved: !keptOriginal,
            droppedFacts: r.droppedLiterals.slice(0, 8),
            addedFacts: [],
            alteredTerms: [],
            reason: keptOriginal
              ? `Local Ollama dropped protected literal(s): ${r.droppedLiterals.slice(0, 5).join(", ")}.`
              : `Local Ollama (${ollamaModel}) preserved all protected literals.`,
            styleWarnings: evaluateStyleWarnings(
              computeStyleMetrics(keptOriginal ? block.originalText : r.rewrittenText),
            ),
          },
        };
        setBlocks((prev) => prev.map((b) => (b.id === blockId ? updated : b)));
        return;
      }
      const reqHeaders: Record<string, string> = { "Content-Type": "application/json" };
      if (byok.geminiKey.trim()) reqHeaders["X-Humanize-Gemini-Key"] = byok.geminiKey.trim();
      if (byok.compatKey.trim()) reqHeaders["X-Humanize-Compat-Key"] = byok.compatKey.trim();
      if (byok.compatUrl.trim()) reqHeaders["X-Humanize-Compat-Url"] = byok.compatUrl.trim();
      if (byok.compatModel.trim()) reqHeaders["X-Humanize-Compat-Model"] = byok.compatModel.trim();
      const res = await fetch("/api/regenerate", {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({
          block,
          tone,
          mode,
          writingSample,
          previousContext,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to regenerate paragraph.");
      }
      const updated = data.block as ProcessedBlock;
      setBlocks((prev) => prev.map((b) => (b.id === blockId ? updated : b)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to regenerate paragraph.");
    } finally {
      setRegeneratingBlockId(null);
    }
  };

  const flaggedCount = blocks.filter((b) => b.status === "flagged_original").length;
  const remainingPendingCount = hasCompleted
    ? blocks.filter((b) => b.status === "pending").length
    : 0;

  return (
    <div className="space-y-6">
      <UploadPanel
        parsedDoc={parsedDoc}
        tone={tone}
        onToneChange={setTone}
        mode={mode}
        onModeChange={setMode}
        engine={engine}
        onEngineChange={setEngine}
        hfToken={hfToken}
        onHfTokenChange={setHfToken}
        hfQuotaPaused={hfQuotaPaused}
        remainingPendingCount={remainingPendingCount}
        onResumeRemaining={handleResumeRemaining}
        ollamaUrl={ollamaUrl}
        onOllamaUrlChange={setOllamaUrl}
        ollamaModel={ollamaModel}
        onOllamaModelChange={setOllamaModel}
        ollamaModels={ollamaModels}
        ollamaError={ollamaError}
        isDetectingOllama={isDetectingOllama}
        onDetectOllama={handleDetectOllama}
        ollamaCandidates={ollamaCandidates}
        onOllamaCandidatesChange={setOllamaCandidates}
        byok={byok}
        onByokChange={setByok}
        paragraphsOnly={paragraphsOnly}
        onParagraphsOnlyChange={setParagraphsOnly}
        writingSample={writingSample}
        onWritingSampleChange={setWritingSample}
        onFileSelected={handleFileSelected}
        onPasteSubmitted={handlePasteSubmitted}
        onClearDocument={handleClearDocument}
        onRunHumanize={handleRunHumanize}
        isParsing={isParsing}
        isRunning={isRunning}
        geminiConfigured={status.geminiConfigured}
        geminiModel={status.geminiModel}
        crossFamilyProvider={status.crossFamilyProvider}
        crossFamilyModel={status.crossFamilyModel}
        error={error}
      />

      {(isRunning || hasCompleted || progress.total > 0) && (
        <ProgressBar
          completed={progress.completed}
          total={progress.total}
          lockedPlaceholders={progress.lockedPlaceholders}
          activeMessage={progress.activeMessage}
          retries={progress.retries}
          flagged={progress.flagged}
          isRunning={isRunning}
          isPaused={isPaused}
          onTogglePause={handleTogglePause}
          onStop={handleStop}
        />
      )}

      {blocks.length > 0 && (
        <div className="space-y-6">
          <StatsBar
            before={beforeMetrics}
            after={afterMetrics}
            flaggedCount={flaggedCount}
            lockedPlaceholders={progress.lockedPlaceholders}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="font-serif text-xl font-medium tracking-tight text-ink">
                Side-by-side review
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
                <input
                  id="highlight-changes"
                  name="highlight-changes"
                  type="checkbox"
                  checked={showDiffHighlights}
                  onChange={(e) => setShowDiffHighlights(e.target.checked)}
                  className="accent-accent"
                />
                Highlight changes
              </label>
            </div>
            {parsedDoc && (
              <ExportBar
                blocks={blocks}
                filename={parsedDoc.filename}
                originalDocxBytes={hasOriginalDocx ? originalDocxBytesRef.current : null}
              />
            )}
          </div>

          <SideBySideDiff
            blocks={blocks}
            showDiffHighlights={showDiffHighlights}
            regeneratingBlockId={regeneratingBlockId}
            isPipelineRunning={isRunning}
            onSaveEdit={handleSaveEdit}
            onRegenerateBlock={handleRegenerateBlock}
            onRevertBlock={handleRevertBlock}
          />

          <DetectorPanel
            status={status}
            getText={() => collectProse(blocks, "rewritten") || exportBlocksToText(blocks)}
            getOriginalText={() => collectProse(blocks, "original")}
          />
        </div>
      )}
    </div>
  );
}
