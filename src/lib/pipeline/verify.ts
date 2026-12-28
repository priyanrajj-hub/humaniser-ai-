import type {
  ChunkVerificationResult,
  HygieneCheckResult,
  MeaningVerification,
  PlaceholderEntry,
  PlaceholderValidationResult,
} from "@/lib/types";
import {
  fixSingularCountAgreement,
  normalizeSmartPunctuation,
  stripInjectedEmDashes,
  validateAndRestorePlaceholders,
} from "@/lib/placeholders";
import { checkTextHygiene } from "@/lib/style/hygiene";
import {
  computeBigramOverlap,
  computeStyleMetrics,
  detectTemplateOpeners,
  evaluateStyleWarnings,
} from "@/lib/style/metrics";
import { detectAiPatterns } from "@/lib/style/sentence-audit";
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
    const candidateClean = normalizeSmartPunctuation(
      stripInjectedEmDashes(candidateRaw, unit.originalText),
    );
    const ph = validateAndRestorePlaceholders(candidateClean, unit.entries, params.prefix);
    const repairedText = fixSingularCountAgreement(ph.restoredText, unit.entries);
    const checkedPh: PlaceholderValidationResult =
      repairedText === ph.restoredText ? ph : { ...ph, restoredText: repairedText };
    placeholderChecks.push({ key: unit.key, result: checkedPh });

    if (!checkedPh.ok) {
      if (checkedPh.missing.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} dropped placeholder(s): ${checkedPh.missing.join(", ")}.`,
        );
      }
      if (checkedPh.duplicated.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} duplicated placeholder(s): ${checkedPh.duplicated.join(", ")}.`,
        );
      }
      if (checkedPh.unknownTokens.length > 0) {
        failureReasons.push(
          `Unit ${unit.key} invented or corrupted placeholder(s): ${checkedPh.unknownTokens.join(", ")}.`,
        );
      }
    }

    const hygiene = checkTextHygiene(checkedPh.restoredText, unit.originalText);
    hygieneChecks.push({ key: unit.key, result: hygiene });
    if (!hygiene.ok) {
      for (const issue of hygiene.issues) {
        failureReasons.push(`Unit ${unit.key}: ${issue}`);
      }
    }

    restoredPairs.push({
      key: unit.key,
      original: unit.originalText,
      rewritten: checkedPh.restoredText,
    });
  }

  const combinedRewritten = restoredPairs.map((p) => p.rewritten).join("\n\n");
  const metrics = computeStyleMetrics(combinedRewritten);
  const styleWarnings = evaluateStyleWarnings(metrics);

  // On attempts 1 and 2, nudge cleanup retry if banned AI clichés, trailing participles,
  // or repeated "Task N covers..." templates remain. Never block attempt 3+ on soft style
  // checks alone so valid meaning-preserving rewrites aren't discarded to original.
  const styleRetryReasons: string[] = [];
  if ((params.attempt ?? 1) <= 2 && failureReasons.length === 0) {
    if (metrics.clicheHits.length > 0) {
      const banned = metrics.clicheHits.map((c) => `"${c.phrase}"`).join(", ");
      styleRetryReasons.push(`Replace banned AI-favored word(s) with plain words: ${banned}.`);
    }
    const templates = detectTemplateOpeners(combinedRewritten);
    if (templates.length >= 2) {
      styleRetryReasons.push(
        `Break repeated template openers (${templates.slice(0, 3).join("; ")}). Vary sentence openings naturally.`,
      );
    }
    const heavyRepeat = metrics.repeatedOpenings.find((o) => o.count >= 4);
    if (metrics.sentenceCount >= 5 && heavyRepeat) {
      styleRetryReasons.push(
        `Break repeated sentence opener "${heavyRepeat.word}" (used ${heavyRepeat.count} times) by reordering clauses or merging short neighboring lines.`,
      );
    }
    if (
      /,\s+(?:resulting in|requiring|making|ensuring|allowing|enabling|demonstrating|highlighting|underscoring|proving|yielding|incurring|indicating|reflecting|providing|giving)\b/i.test(
        combinedRewritten,
      )
    ) {
      styleRetryReasons.push(
        `Replace trailing ", -ing" participle tails (like ", resulting in..." or ", requiring...") with a separate short sentence or a "so/which/and" clause.`,
      );
    }
    const { tags, vocabHits } = detectAiPatterns(combinedRewritten);
    const hardPatternTags = tags.filter((t) =>
      [
        "Not just X, but Y",
        "Overblown Importance",
        "Empty Commentary",
        "Sales-pitch Tone",
        "Chatbot Language",
        "Em-dash Clause",
      ].includes(t),
    );
    if (hardPatternTags.length > 0) {
      styleRetryReasons.push(
        `Remove AI rhetorical pattern(s): ${hardPatternTags.join(", ")}. Rewrite in plain direct phrasing.`,
      );
    }
    if (vocabHits.length > 0) {
      styleRetryReasons.push(
        `Replace AI-vocab phrase(s): ${vocabHits.slice(0, 4).map((v) => `"${v}"`).join(", ")}.`,
      );
    }
    // Push shallow Cloud API drafts to actually restructure prose (HumanizerBench Dec 2026:
    // ZeroGPT/GPTZero passing docs average 6%-11% bigram overlap, vs ~65% on shallow passes).
    const combinedOriginal = restoredPairs.map((p) => p.original).join("\n\n");
    if (metrics.wordCount >= 30 && (params.attempt ?? 1) === 1) {
      const overlap = computeBigramOverlap(combinedOriginal, combinedRewritten);
      if (overlap > 0.42) {
        styleRetryReasons.push(
          `Rewrite too closely mirrors the source phrasing (${Math.round(overlap * 100)}% bigram overlap). Reorder clauses, swap sentence boundaries, and rephrase naturally to drop overlap below 35% while keeping every fact, term, and placeholder verbatim.`,
        );
      }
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
