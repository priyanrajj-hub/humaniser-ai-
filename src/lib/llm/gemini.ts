import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import type { MeaningVerification } from "@/lib/types";
import type { HumanizeLLMClient, RewrittenUnit } from "@/lib/pipeline/rewrite";
import { RequestQueue } from "./queue";

// Verified against https://ai.google.dev/gemini-api/docs/models and /pricing (Dec 2026):
// gemini-2.5-flash is deprecated; gemini-3.8-flash is the current stable free-tier Flash model.
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export function getDefaultGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getVerifyGeminiModel(): string {
  return process.env.GEMINI_VERIFY_MODEL?.trim() || getDefaultGeminiModel();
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

// Module-level shared queue across concurrent requests in the same server instance
let sharedQueue: RequestQueue | null = null;

function getSharedQueue(): RequestQueue {
  if (!sharedQueue) {
    sharedQueue = new RequestQueue({
      concurrency: parseEnvInt("GEMINI_MAX_CONCURRENCY", 1, 1),
      minIntervalMs: parseEnvInt("GEMINI_MIN_INTERVAL_MS", 600, 0),
      maxRetries: parseEnvInt("GEMINI_MAX_RETRIES", 4, 0),
    });
  }
  return sharedQueue;
}

export function createGeminiClient(options?: {
  apiKey?: string;
  model?: string;
  verifyModel?: string;
  queue?: RequestQueue;
}): HumanizeLLMClient {
  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to .env.local (or Vercel environment variables) and restart the server.",
    );
  }

  const model = options?.model ?? getDefaultGeminiModel();
  const verifyModel = options?.verifyModel ?? getVerifyGeminiModel();
  const queue = options?.queue ?? getSharedQueue();
  const ai = new GoogleGenAI({ apiKey });

  return {
    modelName: model,

    async rewriteUnits({ systemPrompt, userPrompt }): Promise<RewrittenUnit[]> {
      return queue.enqueue(async () => {
        const response = await ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.85,
            responseMimeType: "application/json",
            responseJsonSchema: RewriteJsonSchema,
            // gemini-3.8-flash supports LOW / MEDIUM / HIGH (MINIMAL returns an error).
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        const text = response.text;
        if (!text || !text.trim()) {
          throw new Error("Gemini returned an empty rewrite response.");
        }
        const parsed = RewriteResponseSchema.parse(parseJsonLoose(text));
        return parsed.units;
      });
    },

    async verifyMeaning({ systemPrompt, userPrompt }): Promise<MeaningVerification> {
      return queue.enqueue(async () => {
        const response = await ai.models.generateContent({
          model: verifyModel,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.0,
            responseMimeType: "application/json",
            responseJsonSchema: VerifyJsonSchema,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        const text = response.text;
        if (!text || !text.trim()) {
          throw new Error("Gemini returned an empty verification response.");
        }
        return VerifyResponseSchema.parse(parseJsonLoose(text));
      });
    },
  };
}
