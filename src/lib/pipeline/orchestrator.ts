import type {
  DocBlock,
  MeaningVerification,
  PipelineProgressEvent,
  PipelineSummary,
  ProcessedBlock,
  RewriteMode,
  RewriteUnit,
  Tone,
} from "@/lib/types";
import { buildChunks, extractTrailingContext } from "@/lib/chunking";
import { lockUnitsPlaceholders } from "@/lib/placeholders";
import { tableToText } from "@/lib/parsing/text-parser";
import { computeStyleMetrics } from "@/lib/style/metrics";
import { rewriteProtectedUnits, type HumanizeLLMClient } from "./rewrite";
import { verifyChunkRewrite } from "./verify";

export const MAX_VERIFICATION_RETRIES = 2;

export function toInitialProcessedBlocks(blocks: DocBlock[]): ProcessedBlock[] {
  return blocks.map((b) => ({
    ...b,
    originalText: b.text,
    originalRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
    rewrittenText: b.text,
    rewrittenRows: b.rows ? b.rows.map((r) => [...r]) : undefined,
    status: b.rewritable ? "pending" : "locked",
    attempts: 0,
  }));
}

function collectProseForMetrics(blocks: ProcessedBlock[], mode: "original" | "rewritten"): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (!b.rewritable) continue;
    if (b.type === "table") {
      const rows = mode === "original" ? b.originalRows : b.rewrittenRows;
      if (rows) {
        for (let r = b.hasHeaderRow ? 1 : 0; r < rows.length; r++) {
          parts.push(rows[r].join(". "));
        }
      }
      continue;
    }
    const text = mode === "original" ? b.originalText : b.rewrittenText;
    if (text.trim()) parts.push(text);
  }
  return parts.join("\n\n");
}

function applyUnitsToBlockMap(
  blockMap: Map<string, ProcessedBlock>,
  units: RewriteUnit[],
  restoredByKey: Map<string, string>,
  status: "ok" | "retried" | "flagged_original",
  attempts: number,
  verification: MeaningVerification,
  styleWarnings: string[],
  flagReason?: string,
): ProcessedBlock[] {
  const touched = new Set<string>();

  for (const unit of units) {
    const block = blockMap.get(unit.blockId);
    if (!block) continue;
    touched.add(block.id);

    const newText =
      status === "flagged_original"
        ? unit.text
        : (restoredByKey.get(unit.key) ?? unit.text);

    if (block.type === "table" && typeof unit.rowIndex === "number" && typeof unit.colIndex === "number") {
      if (!block.rewrittenRows && block.originalRows) {
        block.rewrittenRows = block.originalRows.map((r) => [...r]);
      }
      if (block.rewrittenRows && block.rewrittenRows[unit.rowIndex]) {
        block.rewrittenRows[unit.rowIndex][unit.colIndex] = newText;
        block.rewrittenText = tableToText(block.rewrittenRows);
      }
    } else {
      block.rewrittenText = newText;
    }

    block.status = status;
    block.attempts = attempts;
    block.flagReason = flagReason;
    block.verification = {
      meaningPreserved: verification.meaningPreserved,
      droppedFacts: verification.droppedFacts,
      addedFacts: verification.addedFacts,
      alteredTerms: verification.alteredTerms,
      reason: verification.reason,
      styleWarnings,
    };
  }

  return [...touched]
    .map((id) => blockMap.get(id))
    .filter((b): b is ProcessedBlock => Boolean(b));
}

export async function runChunkWithRetries(params: {
  client: HumanizeLLMClient;
  units: RewriteUnit[];
  tone: Tone;
  mode?: RewriteMode;
  writingSample?: string;
  previousContext?: string;
  maxRetries?: number;
  onRetry?: (attempt: number, reasons: string[]) => void;
}): Promise<{
  status: "ok" | "retried" | "flagged_original";
  attempts: number;
  restoredByKey: Map<string, string>;
  lockedCount: number;
  verification: MeaningVerification;
  styleWarnings: string[];
  flagReason?: string;
}> {
  const maxRetries = params.maxRetries ?? MAX_VERIFICATION_RETRIES;
  const maxAttempts = maxRetries + 1;

  const { prefix, locked, allEntries } = lockUnitsPlaceholders(
    params.units.map((u) => ({ key: u.key, text: u.text })),
  );
  const lockedUnits = params.units.map((u, idx) => ({
    key: u.key,
    originalText: u.text,
    protectedText: locked[idx].protectedText,
    entries: locked[idx].entries,
  }));

  let retryFeedback: string[] = [];
  let lastVerification: MeaningVerification = {
    meaningPreserved: false,
    droppedFacts: [],
    addedFacts: [],
    alteredTerms: [],
    reason: "Rewrite did not complete.",
  };
  let lastStyleWarnings: string[] = [];
  let lastFailureReasons: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const rewriteRes = await rewriteProtectedUnits({
      client: params.client,
      units: lockedUnits.map((u) => ({ key: u.key, protectedText: u.protectedText })),
      tone: params.tone,
      mode: params.mode,
      writingSample: params.writingSample,
      previousContext: params.previousContext,
      retryFeedback,
      attempt,
    });

    const verifyRes = await verifyChunkRewrite({
      client: params.client,
      prefix,
      lockedUnits,
      rewrittenUnits: rewriteRes.units,
      structureError: rewriteRes.mismatchError,
      attempt,
    });

    lastVerification = verifyRes.meaning;
    lastStyleWarnings = verifyRes.styleWarnings;
    lastFailureReasons = verifyRes.failureReasons;

    if (verifyRes.ok) {
      const restoredByKey = new Map<string, string>();
      for (const pc of verifyRes.placeholderChecks) {
        restoredByKey.set(pc.key, pc.result.restoredText);
      }
      return {
        status: attempt === 1 ? "ok" : "retried",
        attempts: attempt,
        restoredByKey,
        lockedCount: allEntries.length,
        verification: verifyRes.meaning,
        styleWarnings: verifyRes.styleWarnings,
      };
    }

    retryFeedback = [
      ...verifyRes.failureReasons,
      ...verifyRes.styleWarnings.map((w) => `Style improvement: ${w}`),
    ];

    if (attempt < maxAttempts) {
      params.onRetry?.(attempt + 1, verifyRes.failureReasons);
    }
  }

  // Fallback to original source text and flag the chunk
  const originalByKey = new Map<string, string>();
  for (const unit of params.units) {
    originalByKey.set(unit.key, unit.text);
  }
  const flagReason =
    lastFailureReasons.length > 0
      ? `Kept original after ${maxAttempts} attempts: ${lastFailureReasons.join(" ")}`
      : `Kept original after ${maxAttempts} attempts.`;

  return {
    status: "flagged_original",
    attempts: maxAttempts,
    restoredByKey: originalByKey,
    lockedCount: allEntries.length,
    verification: lastVerification,
    styleWarnings: lastStyleWarnings,
    flagReason,
  };
}

export async function runHumanizePipeline(params: {
  blocks: DocBlock[];
  tone: Tone;
  mode?: RewriteMode;
  writingSample?: string;
  client: HumanizeLLMClient;
  maxRetries?: number;
  onEvent?: (event: PipelineProgressEvent) => void;
}): Promise<{ blocks: ProcessedBlock[]; summary: PipelineSummary }> {
  const processed = toInitialProcessedBlocks(params.blocks);
  const blockMap = new Map(processed.map((b) => [b.id, b]));
  const chunks = buildChunks(params.blocks);

  const totalLockedPlaceholders = chunks.reduce((sum, chunk) => {
    const locked = lockUnitsPlaceholders(
      chunk.units.map((u) => ({ key: u.key, text: u.text })),
    );
    return sum + locked.allEntries.length;
  }, 0);

  params.onEvent?.({
    type: "start",
    totalChunks: chunks.length,
    model: params.client.modelName,
    lockedPlaceholders: totalLockedPlaceholders,
  });

  let okChunks = 0;
  let retriedChunks = 0;
  let flaggedChunks = 0;
  let prevEnding = "";

  for (const chunk of chunks) {
    params.onEvent?.({
      type: "chunk_start",
      chunkIndex: chunk.index,
      totalChunks: chunks.length,
      wordCount: chunk.wordCount,
    });

    const outcome = await runChunkWithRetries({
      client: params.client,
      units: chunk.units,
      tone: params.tone,
      mode: params.mode,
      writingSample: params.writingSample,
      previousContext: chunk.index === 0 ? "" : prevEnding || chunk.previousContext,
      maxRetries: params.maxRetries,
      onRetry: (attempt, reasons) => {
        params.onEvent?.({
          type: "chunk_retry",
          chunkIndex: chunk.index,
          attempt,
          reasons,
        });
      },
    });

    if (outcome.status === "ok") okChunks += 1;
    else if (outcome.status === "retried") retriedChunks += 1;
    else flaggedChunks += 1;

    const updatedBlocks = applyUnitsToBlockMap(
      blockMap,
      chunk.units,
      outcome.restoredByKey,
      outcome.status,
      outcome.attempts,
      outcome.verification,
      outcome.styleWarnings,
      outcome.flagReason,
    );

    const joinedChunkOutput = chunk.units
      .map((u) => outcome.restoredByKey.get(u.key) ?? u.text)
      .join(" ");
    prevEnding = extractTrailingContext(joinedChunkOutput, 55, 700);

    params.onEvent?.({
      type: "chunk_done",
      chunkIndex: chunk.index,
      totalChunks: chunks.length,
      status: outcome.status,
      attempts: outcome.attempts,
      updatedBlocks,
      flagReason: outcome.flagReason,
      styleWarnings: outcome.styleWarnings,
      verification: outcome.verification,
    });
  }

  const beforeMetrics = computeStyleMetrics(collectProseForMetrics(processed, "original"));
  const afterMetrics = computeStyleMetrics(collectProseForMetrics(processed, "rewritten"));

  const summary: PipelineSummary = {
    totalChunks: chunks.length,
    completedChunks: chunks.length,
    okChunks,
    retriedChunks,
    flaggedChunks,
    lockedPlaceholders: totalLockedPlaceholders,
    beforeMetrics,
    afterMetrics,
  };

  params.onEvent?.({
    type: "complete",
    blocks: processed,
    summary,
  });

  return { blocks: processed, summary };
}

export async function regenerateSingleBlock(params: {
  block: ProcessedBlock;
  tone: Tone;
  mode?: RewriteMode;
  writingSample?: string;
  previousContext?: string;
  client: HumanizeLLMClient;
}): Promise<ProcessedBlock> {
  if (!params.block.rewritable || params.block.type === "table") {
    return params.block;
  }

  const unit: RewriteUnit = {
    key: params.block.id,
    blockId: params.block.id,
    text: params.block.originalText,
  };

  const outcome = await runChunkWithRetries({
    client: params.client,
    units: [unit],
    tone: params.tone,
    mode: params.mode,
    writingSample: params.writingSample,
    previousContext: params.previousContext,
  });

  const nextText = outcome.restoredByKey.get(unit.key) ?? params.block.originalText;
  return {
    ...params.block,
    rewrittenText: nextText,
    status: outcome.status,
    attempts: outcome.attempts,
    flagReason: outcome.flagReason,
    verification: {
      meaningPreserved: outcome.verification.meaningPreserved,
      droppedFacts: outcome.verification.droppedFacts,
      addedFacts: outcome.verification.addedFacts,
      alteredTerms: outcome.verification.alteredTerms,
      reason: outcome.verification.reason,
      styleWarnings: outcome.styleWarnings,
    },
  };
}
