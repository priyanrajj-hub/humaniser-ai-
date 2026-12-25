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
export const DEFAULT_PIVOT_RETURN_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_FALLBACK_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
];
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export function getDefaultGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getVerifyGeminiModel(): string {
  return process.env.GEMINI_VERIFY_MODEL?.trim() || getDefaultGeminiModel();
}

export function getGeminiApiKeys(): string[] {
  const candidates: string[] = [];
  if (process.env.GEMINI_API_KEYS?.trim()) {
    candidates.push(
      ...process.env.GEMINI_API_KEYS.split(",")
        .map((k) => k.trim())
        .filter(Boolean),
    );
  }
  for (const name of ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"]) {
    const val = process.env[name]?.trim();
    if (val) candidates.push(val);
  }
  return [...new Set(candidates)];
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
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s (DEADLINE_EXCEEDED)`));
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
let keyCursor = 0;

function getSharedQueue(): RequestQueue {
  if (!sharedQueue) {
    sharedQueue = new RequestQueue({
      concurrency: parseEnvInt("GEMINI_MAX_CONCURRENCY", 2, 1),
      minIntervalMs: parseEnvInt("GEMINI_MIN_INTERVAL_MS", 150, 0),
      // Keep per-attempt retries low because we also rotate across keys and fallback models.
      maxRetries: parseEnvInt("GEMINI_MAX_RETRIES", 1, 0),
      baseDelayMs: 600,
      maxDelayMs: 3000,
    });
  }
  return sharedQueue;
}

async function callOpenAiFallback(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: string;
  temperature: number;
  timeoutMs: number;
}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        temperature: params.temperature,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: params.systemInstruction },
          { role: "user", content: params.contents },
        ],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      throw new Error(`OpenAI HTTP ${resp.status}: ${sanitizeErrorMessage(body).slice(0, 140)}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content || !content.trim()) {
      throw new Error("OpenAI returned an empty response.");
    }
    return content;
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithFallback(params: {
  clients: GoogleGenAI[];
  queue: RequestQueue;
  primaryModel: string;
  fallbackModels: string[];
  openaiApiKey?: string;
  openaiModel: string;
  contents: string;
  systemInstruction: string;
  temperature: number;
  responseJsonSchema: unknown;
  timeoutMs: number;
}): Promise<{ text: string; usedModel: string }> {
  const modelCandidates = [params.primaryModel, ...params.fallbackModels];
  let lastErr: unknown;

  // Rotate starting key so traffic spreads evenly across configured Gemini keys
  const startKey = params.clients.length > 0 ? keyCursor % params.clients.length : 0;
  keyCursor += 1;

  for (let mIdx = 0; mIdx < modelCandidates.length; mIdx++) {
    const model = modelCandidates[mIdx];
    for (let offset = 0; offset < params.clients.length; offset++) {
      const ai = params.clients[(startKey + offset) % params.clients.length];
      try {
        const text = await params.queue.enqueue(async () => {
          const response = await withTimeout(
            ai.models.generateContent({
              model,
              contents: params.contents,
              config: {
                systemInstruction: params.systemInstruction,
                temperature: params.temperature,
                topP: params.temperature >= 0.7 ? 0.9 : 1.0,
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
        const hasMoreGeminiAttempts =
          offset < params.clients.length - 1 || mIdx < modelCandidates.length - 1;
        const canRetryNext = isRateLimitOrTransientError(err);
        if (!canRetryNext && !params.openaiApiKey) {
          throw new Error(sanitizeErrorMessage(err, "Gemini request failed."));
        }
        if (!hasMoreGeminiAttempts && !params.openaiApiKey) {
          throw new Error(sanitizeErrorMessage(err, "All configured Gemini models/keys failed."));
        }
      }
    }
  }

  if (params.openaiApiKey) {
    try {
      const text = await callOpenAiFallback({
        apiKey: params.openaiApiKey,
        model: params.openaiModel,
        systemInstruction: params.systemInstruction,
        contents: params.contents,
        temperature: params.temperature,
        timeoutMs: params.timeoutMs,
      });
      return { text, usedModel: params.openaiModel };
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(sanitizeErrorMessage(lastErr, "All configured LLM providers failed."));
}

export function createGeminiClient(options?: {
  apiKey?: string;
  apiKeys?: string[];
  model?: string;
  verifyModel?: string;
  fallbackModels?: string[];
  openaiApiKey?: string;
  openaiModel?: string;
  queue?: RequestQueue;
  timeoutMs?: number;
}): HumanizeLLMClient {
  const keys =
    options?.apiKeys ??
    (options?.apiKey ? [options.apiKey] : getGeminiApiKeys());
  const openaiApiKey = options?.openaiApiKey ?? process.env.OPENAI_API_KEY?.trim();

  if (keys.length === 0 && !openaiApiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to .env.local (or Vercel environment variables) and restart the server.",
    );
  }

  const model = options?.model ?? getDefaultGeminiModel();
  const verifyModel = options?.verifyModel ?? getVerifyGeminiModel();
  const fallbackModels = options?.fallbackModels ?? getFallbackGeminiModels(model);
  const verifyFallbacks = options?.fallbackModels ?? getFallbackGeminiModels(verifyModel);
  const openaiModel = options?.openaiModel ?? (process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL);
  const queue = options?.queue ?? getSharedQueue();
  const timeoutMs = options?.timeoutMs ?? 15000;
  const clients = keys.map((apiKey) => new GoogleGenAI({ apiKey }));

  return {
    modelName: keys.length > 0 ? model : openaiModel,

    async rewriteUnits({ systemPrompt, userPrompt, preferredModel, temperature }): Promise<RewrittenUnit[]> {
      const targetModel = preferredModel ?? model;
      const targetFallbacks =
        preferredModel && preferredModel !== model
          ? [model, ...fallbackModels.filter((m) => m !== preferredModel)]
          : fallbackModels;
      const { text } = await generateWithFallback({
        clients,
        queue,
        primaryModel: targetModel,
        fallbackModels: targetFallbacks,
        openaiApiKey,
        openaiModel,
        contents: userPrompt,
        systemInstruction: systemPrompt,
        temperature: temperature ?? 0.75,
        responseJsonSchema: RewriteJsonSchema,
        timeoutMs,
      });
      const parsed = RewriteResponseSchema.parse(parseJsonLoose(text));
      return parsed.units;
    },

    async verifyMeaning({ systemPrompt, userPrompt }): Promise<MeaningVerification> {
      const { text } = await generateWithFallback({
        clients,
        queue,
        primaryModel: verifyModel,
        fallbackModels: verifyFallbacks,
        openaiApiKey,
        openaiModel,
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
