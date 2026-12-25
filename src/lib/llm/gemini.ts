import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import type { MeaningVerification } from "@/lib/types";
import type { HumanizeLLMClient, RewrittenUnit } from "@/lib/pipeline/rewrite";
import { sanitizeErrorMessage } from "@/lib/security";
import { RequestQueue, isRateLimitOrTransientError } from "./queue";

// Verified against https://ai.google.dev/gemini-api/docs/models and /pricing (Dec 2026):
// gemini-2.5-flash is deprecated and auto-routes to gemini-3.5-flash-lite.
// Defaulting to gemini-3.5-flash-lite keeps multi-chunk Vercel requests fast and responsive
// on the free tier; override via GEMINI_MODEL (e.g., gemini-3.8-flash or gemini-3.6-flash).
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_FALLBACK_MODELS = ["gemini-3.6-flash", "gemini-3.8-flash"];

export function getDefaultGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getVerifyGeminiModel(): string {
  return process.env.GEMINI_VERIFY_MODEL?.trim() || getDefaultGeminiModel();
}

export function getFallbackGeminiModels(primary: string): string[] {
  const raw = process.env.GEMINI_FALLBACK_MODELS;
  const list = raw
    ? raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_FALLBACK_MODELS;
  return [...new Set(list.filter((m) => m !== primary))];
}

const RewriteResponseSchema = z.object({
  units: z.array(
    z.object({
      key: z.string(),
      text: z.string(),
    }),
  ),
});

const RewriteJsonSchema = {
  type: "object",
  properties: {
    units: {
      type: "array",
      items: {
        type: "object",
        properties: {
          key: { type: "string" },
          text: { type: "string" },
        },
        required: ["key", "text"],
      },
    },
  },
  required: ["units"],
} as const;

const VerifyResponseSchema = z.object({
  meaningPreserved: z.boolean(),
  droppedFacts: z.array(z.string()).default([]),
  addedFacts: z.array(z.string()).default([]),
  alteredTerms: z.array(z.string()).default([]),
  reason: z.string().default(""),
});

const VerifyJsonSchema = {
  type: "object",
  properties: {
    meaningPreserved: { type: "boolean" },
    droppedFacts: { type: "array", items: { type: "string" } },
    addedFacts: { type: "array", items: { type: "string" } },
    alteredTerms: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
  },
  required: ["meaningPreserved", "droppedFacts", "addedFacts", "alteredTerms", "reason"],
} as const;

function parseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return JSON.parse(fenced[1].trim());
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Model returned non-JSON output: ${trimmed.slice(0, 200)}`);
  }
}

function parseEnvInt(name: string, fallback: number, min: number): number {
  const val = process.env[name];
  if (!val) return fallback;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s (DEADLINE_EXCEEDED)`);
      reject(err);
    }, timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

let sharedQueue: RequestQueue | null = null;

function getSharedQueue(): RequestQueue {
  if (!sharedQueue) {
    sharedQueue = new RequestQueue({
      concurrency: parseEnvInt("GEMINI_MAX_CONCURRENCY", 1, 1),
      minIntervalMs: parseEnvInt("GEMINI_MIN_INTERVAL_MS", 500, 0),
      // Keep per-model transient retries tight because we also cascade to fallback free-tier models.
      maxRetries: parseEnvInt("GEMINI_MAX_RETRIES", 2, 0),
      baseDelayMs: 900,
      maxDelayMs: 6000,
    });
  }
  return sharedQueue;
}

async function generateWithFallback(params: {
  ai: GoogleGenAI;
  queue: RequestQueue;
  primaryModel: string;
  fallbackModels: string[];
  contents: string;
  systemInstruction: string;
  temperature: number;
  responseJsonSchema: unknown;
  timeoutMs: number;
}): Promise<{ text: string; usedModel: string }> {
  const candidates = [params.primaryModel, ...params.fallbackModels];
  let lastErr: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const text = await params.queue.enqueue(async () => {
        const response = await withTimeout(
          params.ai.models.generateContent({
            model,
            contents: params.contents,
            config: {
              systemInstruction: params.systemInstruction,
              temperature: params.temperature,
              responseMimeType: "application/json",
              responseJsonSchema: params.responseJsonSchema,
              // gemini-3.8-flash supports LOW / MEDIUM / HIGH (MINIMAL returns an error).
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
          params.timeoutMs,
          `Gemini (${model})`,
        );

        if (!response.text || !response.text.trim()) {
          throw new Error(`Gemini (${model}) returned an empty response.`);
        }
        return response.text;
      });
      return { text, usedModel: model };
    } catch (err) {
      lastErr = err;
      const canFallback = i < candidates.length - 1 && isRateLimitOrTransientError(err);
      if (!canFallback) {
        throw new Error(sanitizeErrorMessage(err, "Gemini request failed."));
      }
    }
  }

  throw new Error(sanitizeErrorMessage(lastErr, "All configured Gemini models failed."));
}

export function createGeminiClient(options?: {
  apiKey?: string;
  model?: string;
  verifyModel?: string;
  fallbackModels?: string[];
  queue?: RequestQueue;
  timeoutMs?: number;
}): HumanizeLLMClient {
  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to .env.local (or Vercel environment variables) and restart the server.",
    );
  }

  const model = options?.model ?? getDefaultGeminiModel();
  const verifyModel = options?.verifyModel ?? getVerifyGeminiModel();
  const fallbackModels = options?.fallbackModels ?? getFallbackGeminiModels(model);
  const verifyFallbacks = options?.fallbackModels ?? getFallbackGeminiModels(verifyModel);
  const queue = options?.queue ?? getSharedQueue();
  const timeoutMs = options?.timeoutMs ?? 20000;
  const ai = new GoogleGenAI({ apiKey });

  return {
    modelName: model,

    async rewriteUnits({ systemPrompt, userPrompt }): Promise<RewrittenUnit[]> {
      const { text } = await generateWithFallback({
        ai,
        queue,
        primaryModel: model,
        fallbackModels,
        contents: userPrompt,
        systemInstruction: systemPrompt,
        temperature: 0.85,
        responseJsonSchema: RewriteJsonSchema,
        timeoutMs,
      });
      const parsed = RewriteResponseSchema.parse(parseJsonLoose(text));
      return parsed.units;
    },

    async verifyMeaning({ systemPrompt, userPrompt }): Promise<MeaningVerification> {
      const { text } = await generateWithFallback({
        ai,
        queue,
        primaryModel: verifyModel,
        fallbackModels: verifyFallbacks,
        contents: userPrompt,
        systemInstruction: systemPrompt,
        temperature: 0.0,
        responseJsonSchema: VerifyJsonSchema,
        timeoutMs,
      });
      return VerifyResponseSchema.parse(parseJsonLoose(text));
    },
  };
}
