import type { MeaningVerification, Tone } from "@/lib/types";
import {
  buildRewriteSystemPrompt,
  buildRewriteUserPrompt,
  buildVerifySystemPrompt,
  buildVerifyUserPrompt,
} from "@/lib/llm/prompts";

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
  }): Promise<RewrittenUnit[]>;
  verifyMeaning(params: {
    systemPrompt: string;
    userPrompt: string;
  }): Promise<MeaningVerification>;
}

export async function rewriteProtectedUnits(params: {
  client: HumanizeLLMClient;
  units: { key: string; protectedText: string }[];
  tone: Tone;
  writingSample?: string;
  previousContext?: string;
  retryFeedback?: string[];
  attempt: number;
}): Promise<{ units: RewrittenUnit[]; mismatchError?: string }> {
  const systemPrompt = buildRewriteSystemPrompt(params.tone, params.writingSample);
  const userPrompt = buildRewriteUserPrompt({
    units: params.units,
    previousContext: params.previousContext,
    retryFeedback: params.retryFeedback,
    attempt: params.attempt,
  });

  const expectedKeys = params.units.map((u) => u.key);
  const rawUnits = await params.client.rewriteUnits({
    systemPrompt,
    userPrompt,
    expectedKeys,
  });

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
  if (missingKeys.length > 0) {
    problems.push(`Missing unit keys: ${missingKeys.join(", ")}`);
  }
  if (duplicateKeys.length > 0) {
    problems.push(`Duplicate unit keys: ${duplicateKeys.join(", ")}`);
  }
  if (extraKeys.length > 0) {
    problems.push(`Unexpected unit keys: ${extraKeys.join(", ")}`);
  }
  if (emptyKeys.length > 0) {
    problems.push(`Empty rewritten text for unit keys: ${emptyKeys.join(", ")}`);
  }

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

export async function runMeaningVerification(params: {
  client: HumanizeLLMClient;
  pairs: { key: string; original: string; rewritten: string }[];
}): Promise<MeaningVerification> {
  const systemPrompt = buildVerifySystemPrompt();
  const userPrompt = buildVerifyUserPrompt(params.pairs);
  return params.client.verifyMeaning({ systemPrompt, userPrompt });
}
