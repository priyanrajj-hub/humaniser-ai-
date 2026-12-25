"use client";

import { useEffect, useMemo, useState } from "react";
import { computeStyleMetrics } from "@/lib/style/metrics";
import { exportBlocksToText } from "@/lib/export/text-export";
import type {
  DetectorStatus,
  ParsedDocument,
  PipelineProgressEvent,
  ProcessedBlock,
  Tone,
} from "@/lib/types";
import { DetectorPanel } from "./DetectorPanel";
import { ExportBar } from "./ExportBar";
import { ProgressBar } from "./ProgressBar";
import { SideBySideDiff } from "./SideBySideDiff";
import { StatsBar } from "./StatsBar";
import { UploadPanel } from "./UploadPanel";

function collectProse(blocks: ProcessedBlock[], which: "original" | "rewritten"): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (!b.rewritable) continue;
    if (b.type === "table") {
      const rows = which === "original" ? b.originalRows : b.rewrittenRows;
      if (rows) {
        for (let r = b.hasHeaderRow ? 1 : 0; r < rows.length; r++) {
          parts.push(rows[r].join(". "));
        }
      }
      continue;
    }
    const text = which === "original" ? b.originalText : b.rewrittenText;
    if (text.trim()) parts.push(text);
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
  const [writingSample, setWritingSample] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [hasCompleted, setHasCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDiffHighlights, setShowDiffHighlights] = useState(true);
  const [regeneratingBlockId, setRegeneratingBlockId] = useState<string | null>(null);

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

  const beforeMetrics = useMemo(
    () => computeStyleMetrics(collectProse(blocks, "original")),
    [blocks],
  );
  const afterMetrics = useMemo(
    () => computeStyleMetrics(collectProse(blocks, "rewritten")),
    [blocks],
  );

  const handleFileSelected = async (file: File) => {
    setError(null);
    setIsParsing(true);
    setHasCompleted(false);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/parse", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to parse file.");
      }
      const doc = data as ParsedDocument;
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
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/parse", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to parse text.");
      }
      const doc = data as ParsedDocument;
      setParsedDoc(doc);
      setBlocks(toInitialBlocks(doc));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse text.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleClearDocument = () => {
    setParsedDoc(null);
    setBlocks([]);
    setHasCompleted(false);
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

  const handleRunHumanize = async () => {
    if (!parsedDoc) return;
    setError(null);
    setIsRunning(true);
    setHasCompleted(false);
    setBlocks(toInitialBlocks(parsedDoc));
    setProgress({
      completed: 0,
      total: 0,
      lockedPlaceholders: 0,
      retries: 0,
      flagged: 0,
      activeMessage: "Preparing chunks and locking protected items...",
    });

    try {
      const res = await fetch("/api/humanize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blocks: parsedDoc.blocks,
          tone,
          writingSample,
        }),
      });

      if (!res.ok) {
        const payload = await res.json().catch(() => ({ error: "Humanize request failed." }));
        throw new Error(payload.error || `HTTP ${res.status}`);
      }

      if (!res.body) {
        throw new Error("Streaming response body was unavailable.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as PipelineProgressEvent;

          if (event.type === "start") {
            setProgress({
              completed: 0,
              total: event.totalChunks,
              lockedPlaceholders: event.lockedPlaceholders,
              retries: 0,
              flagged: 0,
              activeMessage: `Starting ${event.totalChunks} chunk${event.totalChunks === 1 ? "" : "s"} with ${event.model}...`,
            });
          } else if (event.type === "chunk_start") {
            setProgress((prev) => ({
              ...prev,
              activeMessage: `Rewriting & verifying chunk ${event.chunkIndex + 1} of ${event.totalChunks} (${event.wordCount} words)...`,
            }));
          } else if (event.type === "chunk_retry") {
            setProgress((prev) => ({
              ...prev,
              retries: prev.retries + 1,
              activeMessage: `Chunk ${event.chunkIndex + 1} failed check — retry ${event.attempt - 1}/2...`,
            }));
          } else if (event.type === "chunk_done") {
            setBlocks((prev) => {
              const map = new Map(event.updatedBlocks.map((b) => [b.id, b]));
              return prev.map((b) => map.get(b.id) ?? b);
            });
            setProgress((prev) => ({
              ...prev,
              completed: event.chunkIndex + 1,
              flagged: prev.flagged + (event.status === "flagged_original" ? 1 : 0),
              activeMessage:
                event.status === "flagged_original"
                  ? `Chunk ${event.chunkIndex + 1} kept original after retries.`
                  : `Chunk ${event.chunkIndex + 1} verified.`,
            }));
          } else if (event.type === "complete") {
            setBlocks(event.blocks);
            setProgress({
              completed: event.summary.completedChunks,
              total: event.summary.totalChunks,
              lockedPlaceholders: event.summary.lockedPlaceholders,
              retries: event.summary.retriedChunks,
              flagged: event.summary.flaggedChunks,
              activeMessage:
                event.summary.flaggedChunks > 0
                  ? `Finished with ${event.summary.flaggedChunks} flagged chunk${event.summary.flaggedChunks === 1 ? "" : "s"} kept original.`
                  : "All chunks rewritten and verified.",
            });
            setHasCompleted(true);
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pipeline failed.");
      setProgress((prev) => ({
        ...prev,
        activeMessage: "Stopped due to an error.",
      }));
    } finally {
      setIsRunning(false);
    }
  };

  const handleSaveEdit = (blockId: string, newText: string) => {
    setBlocks((prev) =>
      prev.map((b) =>
        b.id === blockId
          ? {
              ...b,
              rewrittenText: newText,
              status: "edited",
              flagReason: undefined,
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
              status: b.rewritable ? "edited" : "locked",
              flagReason: undefined,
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
      const res = await fetch("/api/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          block,
          tone,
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

  return (
    <div className="space-y-6">
      <UploadPanel
        parsedDoc={parsedDoc}
        tone={tone}
        onToneChange={setTone}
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
                  type="checkbox"
                  checked={showDiffHighlights}
                  onChange={(e) => setShowDiffHighlights(e.target.checked)}
                  className="accent-accent"
                />
                Highlight changes
              </label>
            </div>
            {parsedDoc && <ExportBar blocks={blocks} filename={parsedDoc.filename} />}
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
            getText={() => exportBlocksToText(blocks)}
          />
        </div>
      )}
    </div>
  );
}
