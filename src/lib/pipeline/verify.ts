import type {
  ChunkVerificationResult,
  HygieneCheckResult,
  MeaningVerification,
  PlaceholderEntry,
  PlaceholderValidationResult,
} from "@/lib/types";
import { validateAndRestorePlaceholders } from "@/lib/placeholders";
import { checkTextHygiene } from "@/lib/style/hygiene";
import {
  computeBigramOverlap,
  computeStyleMetrics,
  detectTemplateOpeners,
  evaluateStyleWarnings,
} from "@/lib/style/metrics";
import { runMeaningVerification, type HumanizeLLMClient } from "./rewrite";

export interface LockedUnitInput {
  key: string;
  originalText: string;
  protectedText: string;
  entries: PlaceholderEntry[];
}

export async function verifyChunkRewrite(params: {
  client: HumanizeLLMClient;
  prefix: string;
  lockedUnits: LockedUnitInput[];
  rewrittenUnits: { key: string; text: string }[];
  structureError?: string;
  attempt?: number;
}): Promise<ChunkVerificationResult> {
  const rewrittenByKey = new Map(params.rewrittenUnits.map((u) => [u.key, u.text]));
  const placeholderChecks: { key: string; result: PlaceholderValidationResult }[] = [];
  const hygieneChecks: { key: string; result: HygieneCheckResult }[] = [];
  const failureReasons: string[] = [];

  if (params.structureError) {
    failureReasons.push(params.structureError);
  }

  const restoredPairs: { key: string; original: string; rewritten: string }[] = [];

  for (const unit of params.lockedUnits) {
    const candidateRaw = rewrittenByKey.get(unit.key) ?? "";
    const ph = validateAndRestorePlaceholders(candidateRaw, unit.entries, params.prefix);
    placeholderChecks.push({ key: unit.key, result: ph });

    if (!ph.ok) {
      if (ph.missing.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} dropped placeholder(s): ${ph.missing.join(", ")}.`,
        );
      }
      if (ph.duplicated.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} duplicated placeholder(s): ${ph.duplicated.join(", ")}.`,
        );
      }
      if (ph.unknownTokens.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} invented or corrupted placeholder(s): ${ph.unknownTokens.join(", ")}.`,
        );
      }
    }

    const hygiene = checkTextHygiene(ph.restoredText, unit.originalText);
    hygieneChecks.push({ key: unit.key, result: hygiene });
    if (!hygiene.ok) {
      for (const issue of hygiene.issues) {
        failureReasons.push(`Unit ${unit.key}: ${issue}`);
      }
    }

    restoredPairs.push({
      key: unit.key,
      original: unit.originalText,
      rewritten: ph.restoredText,
    });
  }

  const combinedRewritten = restoredPairs.map((p) => p.rewritten).join("\n\n");
  const combinedOriginal = restoredPairs.map((p) => p.original).join("\n\n");
  const metrics = computeStyleMetrics(combinedRewritten);
  const styleWarnings = evaluateStyleWarnings(metrics);

  // On attempt 1 only, nudge one genuine structural retry if the rewrite stayed too close
  // to the source phrasing, repeated "Task N covers..." templates, or left banned clichés.
  const styleRetryReasons: string[] = [];
  if ((params.attempt ?? 1) === 1 && failureReasons.length === 0) {
    if (metrics.clicheHits.length > 0) {
      const banned = metrics.clicheHits.map((c) => `"${c.phrase}"`).join(", ");
      styleRetryReasons.push(`Replace banned AI-favored word(s): ${banned}.`);
    }
    const templates = detectTemplateOpeners(combinedRewritten);
    if (templates.length >= 2) {
      styleRetryReasons.push(
        `Break repeated template openers (${templates.slice(0, 3).join("; ")}). Vary clause order and move task labels inside sentences.`,
      );
    }
    const overlap = computeBigramOverlap(combinedOriginal, combinedRewritten);
    if (metrics.wordCount >= 35 && overlap > 0.45) {
      styleRetryReasons.push(
        `Phrasing is still too close to source (${Math.round(overlap * 100)}% shared word pairs). Rebuild sentence structure from scratch instead of swapping individual words.`,
      );
    }
  }

  // Skip the second LLM call when deterministic placeholder/structure/hygiene checks already failed
  // so we save rate-limit quota and immediately retry with concrete deterministic fixes.
  if (failureReasons.length > 0) {
    const meaning: MeaningVerification = {
      meaningPreserved: false,
      droppedFacts: [],
      addedFacts: [],
      alteredTerms: [],
      reason: "Skipped meaning check because placeholder, hygiene, or structure checks failed.",
    };
    return {
      ok: false,
      meaning,
      placeholderChecks,
      hygieneChecks,
      styleWarnings,
      failureReasons,
    };
  }

  const meaning = await runMeaningVerification({
    client: params.client,
    pairs: restoredPairs,
  });

  if (!meaning.meaningPreserved) {
    if (meaning.droppedFacts.length > 0) {
      failureReasons.push(`Dropped facts: ${meaning.droppedFacts.join("; ")}`);
    }
    if (meaning.addedFacts.length > 0) {
      failureReasons.push(`Added unsupported facts: ${meaning.addedFacts.join("; ")}`);
    }
    if (meaning.alteredTerms.length > 0) {
      failureReasons.push(`Altered terms/values: ${meaning.alteredTerms.join("; ")}`);
    }
    if (meaning.reason) {
      failureReasons.push(`Meaning check failed: ${meaning.reason}`);
    } else if (failureReasons.length === 0) {
      failureReasons.push("Meaning verification failed.");
    }
  }

  if (styleRetryReasons.length > 0) {
    failureReasons.push(...styleRetryReasons);
  }

  return {
    ok: failureReasons.length === 0 && meaning.meaningPreserved,
    meaning,
    placeholderChecks,
    hygieneChecks,
    styleWarnings,
    failureReasons,
  };
}
