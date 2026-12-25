import type {
  DetectorProvider,
  DetectorResult,
  DetectorSentenceScore,
  DetectorStatus,
} from "@/lib/types";
import {
  getCrossFamilyProvider,
  getDefaultGeminiModel,
  getGeminiApiKeys,
} from "@/lib/llm/gemini";
import { sanitizeErrorMessage } from "@/lib/security";

export function getDetectorStatus(): DetectorStatus {
  const cross = getCrossFamilyProvider();
  return {
    gptzero: Boolean(process.env.GPTZERO_API_KEY?.trim()),
    sapling: Boolean(process.env.SAPLING_API_KEY?.trim()),
    geminiConfigured:
      getGeminiApiKeys().length > 0 ||
      Boolean(cross) ||
      Boolean(process.env.OPENAI_API_KEY?.trim()),
    geminiModel: getDefaultGeminiModel(),
    ...(cross
      ? {
          crossFamilyProvider: cross.name,
          crossFamilyModel: cross.model,
        }
      : {}),
  };
}

export async function runDetectorCheck(
  provider: DetectorProvider,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DetectorResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      provider,
      configured: provider === "gptzero" ? Boolean(process.env.GPTZERO_API_KEY?.trim()) : Boolean(process.env.SAPLING_API_KEY?.trim()),
      isEstimate: true,
      label: `${provider === "gptzero" ? "GPTZero" : "Sapling"} estimate`,
      error: "No text provided to analyze.",
    };
  }

  if (provider === "gptzero") {
    const apiKey = process.env.GPTZERO_API_KEY?.trim();
    if (!apiKey) {
      return {
        provider: "gptzero",
        configured: false,
        isEstimate: true,
        label: "GPTZero estimate (not configured)",
      };
    }

    try {
      const response = await fetchImpl("https://api.gptzero.me/v2/predict/text", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ document: trimmed }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        return {
          provider: "gptzero",
          configured: true,
          isEstimate: true,
          label: "GPTZero estimate",
          error: `GPTZero returned HTTP ${response.status}${body ? `: ${sanitizeErrorMessage(body).slice(0, 140)}` : ""}`,
        };
      }

      const data = (await response.json()) as {
        version?: string;
        documents?: Array<{
          predicted_class?: string;
          document_classification?: string;
          class_probabilities?: { ai?: number; human?: number; mixed?: number };
          sentences?: Array<{ sentence?: string; generated_prob?: number }>;
        }>;
      };

      const doc = data.documents?.[0];
      const aiProb = doc?.class_probabilities?.ai;
      if (typeof aiProb !== "number" || !Number.isFinite(aiProb)) {
        return {
          provider: "gptzero",
          configured: true,
          isEstimate: true,
          label: "GPTZero estimate",
          error: "GPTZero response did not include class_probabilities.ai.",
        };
      }

      const sentenceScores: DetectorSentenceScore[] = (doc?.sentences ?? [])
        .filter((s) => typeof s.sentence === "string" && typeof s.generated_prob === "number")
        .map((s) => ({
          sentence: s.sentence as string,
          score: Math.round((s.generated_prob as number) * 1000) / 10,
        }));

      return {
        provider: "gptzero",
        configured: true,
        isEstimate: true,
        label: "GPTZero estimate",
        estimatedAiScore: Math.round(aiProb * 1000) / 10,
        verdict: doc?.document_classification ?? doc?.predicted_class,
        modelVersion: data.version,
        sentenceScores,
      };
    } catch (err) {
      return {
        provider: "gptzero",
        configured: true,
        isEstimate: true,
        label: "GPTZero estimate",
        error: sanitizeErrorMessage(err, "Failed to reach GPTZero API."),
      };
    }
  }

  // Sapling AI Detector API v1
  const apiKey = process.env.SAPLING_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: "sapling",
      configured: false,
      isEstimate: true,
      label: "Sapling estimate (not configured)",
    };
  }

  try {
    const response = await fetchImpl("https://api.sapling.ai/api/v1/aidetect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key: apiKey,
        text: trimmed,
        sent_scores: true,
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return {
        provider: "sapling",
        configured: true,
        isEstimate: true,
        label: "Sapling estimate",
        error: `Sapling returned HTTP ${response.status}${body ? `: ${sanitizeErrorMessage(body).slice(0, 140)}` : ""}`,
      };
    }

    const data = (await response.json()) as {
      score?: number;
      verdict?: string;
      sentence_scores?: Array<{ sentence?: string; score?: number }>;
    };

    if (typeof data.score !== "number" || !Number.isFinite(data.score)) {
      return {
        provider: "sapling",
        configured: true,
        isEstimate: true,
        label: "Sapling estimate",
        error: "Sapling response did not include a numeric score.",
      };
    }

    const sentenceScores: DetectorSentenceScore[] = (data.sentence_scores ?? [])
      .filter((s) => typeof s.sentence === "string" && typeof s.score === "number")
      .map((s) => ({
        sentence: s.sentence as string,
        score: Math.round((s.score as number) * 1000) / 10,
      }));

    return {
      provider: "sapling",
      configured: true,
      isEstimate: true,
      label: "Sapling estimate",
      estimatedAiScore: Math.round(data.score * 1000) / 10,
      verdict: data.verdict,
      sentenceScores,
    };
  } catch (err) {
    return {
      provider: "sapling",
      configured: true,
      isEstimate: true,
      label: "Sapling estimate",
      error: sanitizeErrorMessage(err, "Failed to reach Sapling API."),
    };
  }
}
