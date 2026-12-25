import type { MeaningVerification, RewriteMode, Tone } from "@/lib/types";
import {
  buildDeconstructFactsPrompt,
  buildPivotToEnglishSystemPrompt,
  buildPivotToJapanesePrompt,
  buildReconstructFromFactsSystemPrompt,
  buildRewriteSystemPrompt,
  buildRewriteUserPrompt,
  buildVerifySystemPrompt,
  buildVerifyUserPrompt,
} from "@/lib/llm/prompts";

export const PIVOT_RETURN_MODEL = "gemini-3.1-flash-lite";

export interface RewrittenUnit {
  key: string;
  text: string;
}

export interface HumanizeLLMClient {
  readonly modelName: string;
  rewriteUnits(params: {
    systemPrompt: string;
    userPrompt: string;
    expectedKeys: string[];
    preferredModel?: string;
    temperature?: number;
  }): Promise<RewrittenUnit[]>;
  verifyMeaning(params: {
    systemPrompt: string;
    userPrompt: string;
  }): Promise<MeaningVerification>;
}

function alignUnits(
  rawUnits: RewrittenUnit[],
  expectedKeys: string[],
): { units: RewrittenUnit[]; mismatchError?: string } {
  const byKey = new Map<string, string>();
  const duplicateKeys: string[] = [];

  for (const item of rawUnits) {
    if (byKey.has(item.key)) {
      duplicateKeys.push(item.key);
    } else {
      byKey.set(item.key, item.text);
    }
  }

  const missingKeys = expectedKeys.filter((k) => !byKey.has(k));
  const extraKeys = rawUnits
    .map((u) => u.key)
    .filter((k) => !expectedKeys.includes(k));
  const emptyKeys = expectedKeys.filter((k) => {
    const val = byKey.get(k);
    return typeof val !== "string" || val.trim().length === 0;
  });

  const problems: string[] = [];
  if (missingKeys.length > 0) problems.push(`Missing unit keys: ${missingKeys.join(", ")}`);
  if (duplicateKeys.length > 0) problems.push(`Duplicate unit keys: ${duplicateKeys.join(", ")}`);
  if (extraKeys.length > 0) problems.push(`Unexpected unit keys: ${extraKeys.join(", ")}`);
  if (emptyKeys.length > 0) problems.push(`Empty rewritten text for unit keys: ${emptyKeys.join(", ")}`);

  if (problems.length > 0) {
    return {
      units: expectedKeys.map((key) => ({ key, text: byKey.get(key) ?? "" })),
      mismatchError: problems.join("; "),
    };
  }

  return {
    units: expectedKeys.map((key) => ({
      key,
      text: (byKey.get(key) ?? "").replace(/\r\n/g, "\n").trim(),
    })),
  };
}

export async function rewriteProtectedUnits(params: {
  client: HumanizeLLMClient;
  units: { key: string; protectedText: string }[];
  tone: Tone;
  mode?: RewriteMode;
  writingSample?: string;
  previousContext?: string;
  retryFeedback?: string[];
  attempt: number;
}): Promise<{ units: RewrittenUnit[]; mismatchError?: string }> {
  const expectedKeys = params.units.map((u) => u.key);
  const mode = params.mode ?? "standard";
  const usePivot = mode === "deep_pivot" && params.attempt === 1;
  const useReconstruct = mode === "reconstruct" && params.attempt === 1;

  if (useReconstruct) {
    // Stage 1: Semantic deconstruction into neutral fact fragments (drops source syntax)
    const factsRaw = await params.client.rewriteUnits({
      systemPrompt: buildDeconstructFactsPrompt(),
      userPrompt: JSON.stringify(
        { units: params.units.map((u) => ({ key: u.key, text: u.protectedText })) },
        null,
        2,
      ),
      expectedKeys,
      temperature: 0.2,
    });
    const factsAligned = alignUnits(factsRaw, expectedKeys);
    if (!factsAligned.mismatchError) {
      // Stage 2: Fresh prose reconstruction via secondary / cross-family model when configured
      const freshRaw = await params.client.rewriteUnits({
        systemPrompt: buildReconstructFromFactsSystemPrompt(params.tone, params.writingSample),
        userPrompt: [
          params.previousContext?.trim()
            ? `PREVIOUS SECTION ENDING (read-only context — do not include):\n${params.previousContext.trim()}\n`
            : "",
          "WRITE FRESH NATURAL PROSE FOR EACH UNIT FROM THESE FACT NOTES (preserve every [[PREFIX_NNN]] placeholder verbatim):",
          JSON.stringify({ units: factsAligned.units }, null, 2),
        ]
          .filter(Boolean)
          .join("\n"),
        expectedKeys,
        preferredModel: PIVOT_RETURN_MODEL,
        temperature: 0.85,
      });
      return alignUnits(freshRaw, expectedKeys);
    }
    // Fall through cleanly to direct rewrite if stage 1 keys mismatched.
  }

  if (usePivot) {
    // Stage 1: EN -> Japanese pivot (breaks English LLM token curvature while keeping placeholders verbatim)
    const jaRaw = await params.client.rewriteUnits({
      systemPrompt: buildPivotToJapanesePrompt(),
      userPrompt: JSON.stringify(
        { units: params.units.map((u) => ({ key: u.key, text: u.protectedText })) },
        null,
        2,
      ),
      expectedKeys,
      temperature: 0.3,
    });
    const jaAligned = alignUnits(jaRaw, expectedKeys);
    if (!jaAligned.mismatchError) {
      // Stage 2: Japanese -> natural English using a different free-tier model family (gemini-3.1-flash-lite)
      const enRaw = await params.client.rewriteUnits({
        systemPrompt: buildPivotToEnglishSystemPrompt(params.tone, params.writingSample),
        userPrompt: [
          params.previousContext?.trim()
            ? `PREVIOUS SECTION ENDING (read-only context — do not include):\n${params.previousContext.trim()}\n`
            : "",
          "TRANSLATE EACH JAPANESE UNIT INTO NATURAL ENGLISH (preserve every [[PREFIX_NNN]] placeholder verbatim):",
          JSON.stringify({ units: jaAligned.units }, null, 2),
        ]
          .filter(Boolean)
          .join("\n"),
        expectedKeys,
        preferredModel: PIVOT_RETURN_MODEL,
        temperature: 0.8,
      });
      return alignUnits(enRaw, expectedKeys);
    }
    // If stage 1 keys mismatched, fall through cleanly to direct rewrite below.
  }

  const systemPrompt = buildRewriteSystemPrompt(params.tone, params.writingSample);
  const userPrompt = buildRewriteUserPrompt({
    units: params.units,
    previousContext: params.previousContext,
    retryFeedback: params.retryFeedback,
    attempt: params.attempt,
  });

  const rawUnits = await params.client.rewriteUnits({
    systemPrompt,
    userPrompt,
    expectedKeys,
    preferredModel:
      mode === "deep_pivot" || mode === "reconstruct" ? PIVOT_RETURN_MODEL : undefined,
    temperature: 0.75,
  });

  return alignUnits(rawUnits, expectedKeys);
}

export async function runMeaningVerification(params: {
  client: HumanizeLLMClient;
  pairs: { key: string; original: string; rewritten: string }[];
}): Promise<MeaningVerification> {
  const systemPrompt = buildVerifySystemPrompt();
  const userPrompt = buildVerifyUserPrompt(params.pairs);
  return params.client.verifyMeaning({ systemPrompt, userPrompt });
}
