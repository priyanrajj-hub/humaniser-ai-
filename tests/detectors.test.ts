import { afterEach, describe, expect, it, vi } from "vitest";
import { runDetectorCheck } from "@/lib/detectors";

describe("pluggable AI-detector API clients", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("never fabricates a score when GPTZERO_API_KEY and SAPLING_API_KEY are unset", async () => {
    vi.stubEnv("GPTZERO_API_KEY", "");
    vi.stubEnv("SAPLING_API_KEY", "");

    const gz = await runDetectorCheck("gptzero", "Some sample text.");
    expect(gz.configured).toBe(false);
    expect(gz.isEstimate).toBe(true);
    expect(gz.estimatedAiScore).toBeUndefined();

    const sp = await runDetectorCheck("sapling", "Some sample text.");
    expect(sp.configured).toBe(false);
    expect(sp.isEstimate).toBe(true);
    expect(sp.estimatedAiScore).toBeUndefined();
  });

  it("parses GPTZero v2 response schema and labels it as an estimate", async () => {
    vi.stubEnv("GPTZERO_API_KEY", "test-gz-key");
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          version: "2025-11-28-base",
          documents: [
            {
              predicted_class: "human",
              document_classification: "HUMAN_ONLY",
              class_probabilities: { ai: 0.084, human: 0.906, mixed: 0.01 },
              sentences: [{ sentence: "Short check.", generated_prob: 0.05 }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await runDetectorCheck(
      "gptzero",
      "Short check.",
      mockFetch as unknown as typeof fetch,
    );
    expect(res.configured).toBe(true);
    expect(res.isEstimate).toBe(true);
    expect(res.estimatedAiScore).toBe(8.4);
    expect(res.verdict).toBe("HUMAN_ONLY");
    expect(res.sentenceScores?.[0]).toEqual({ sentence: "Short check.", score: 5 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("parses Sapling v1 response schema and labels it as an estimate", async () => {
    vi.stubEnv("SAPLING_API_KEY", "test-sp-key");
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          score: 0.142,
          verdict: "human",
          sentence_scores: [{ sentence: "Natural line.", score: 0.12 }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await runDetectorCheck(
      "sapling",
      "Natural line.",
      mockFetch as unknown as typeof fetch,
    );
    expect(res.configured).toBe(true);
    expect(res.isEstimate).toBe(true);
    expect(res.estimatedAiScore).toBe(14.2);
    expect(res.verdict).toBe("human");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
