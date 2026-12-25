import { describe, expect, it, vi } from "vitest";
import {
  buildHumanizer12bPrompt,
  detectHumanizerFamily,
  detectMainScript,
  findDroppedProtectedLiterals,
  HUMANIZER_12B_INSTR,
  HUMANIZER_12B_SEP,
  isDedicatedHumanizerModel,
  normalizeLocalOllamaUrl,
  rewriteBlockWithOllama,
  rewriteChunkWithOllama,
  scoreLocalCandidate,
  SMAUG_HUMANIZER_PROMPT,
  stripThinkingTags,
} from "@/lib/llm/ollama-client";

describe("local Ollama connector", () => {
  it("allows loopback URLs only and rejects remote SSRF targets", () => {
    expect(normalizeLocalOllamaUrl("http://127.0.0.1:11434/")).toBe("http://127.0.0.1:11434");
    expect(normalizeLocalOllamaUrl("http://localhost:11434")).toBe("http://localhost:11434");
    expect(() => normalizeLocalOllamaUrl("http://169.254.169.254")).toThrow(/127\.0\.0\.1|localhost/);
    expect(() => normalizeLocalOllamaUrl("https://evil.example.com")).toThrow(/127\.0\.0\.1|localhost/);
  });

  it("builds exact byte-for-byte jialinyyzz/humanizer-GGUF raw completion prompts", () => {
    const prompt = buildHumanizer12bPrompt("  Sample draft here.  ");
    expect(prompt).toBe(`${HUMANIZER_12B_INSTR}\n\nSample draft here.${HUMANIZER_12B_SEP}`);
    expect(isDedicatedHumanizerModel("humanizer-12b")).toBe(true);
    expect(isDedicatedHumanizerModel("qwen3.5:4b")).toBe(false);
    expect(stripThinkingTags("<think>internal reasoning</think>\nFinal text.")).toBe("Final text.");
  });

  it("detects dropped numbers and Big-O bounds in raw rewrites and tolerates spacing/casing in equations", () => {
    const orig = "Linear takes 10,00,000 checks in O(n); {1, 2, 3} gives 1025 / 7 = 146.43 in O(log n).";
    expect(
      findDroppedProtectedLiterals(
        orig,
        "Linear needs 10,00,000 in o(n); {1,2,3} gives 1025/7=146.43 in o(log n).",
      ),
    ).toEqual([]);
    const dropped = findDroppedProtectedLiterals(orig, "Linear takes 1,000,000 checks, binary takes 20.");
    expect(dropped).toContain("10,00,000");
    expect(dropped).toContain("O(n)");
    expect(dropped).toContain("O(log n)");
  });

  it("calls /api/generate with raw:true and zero stop strings for dedicated humanizer-12b models", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("http://127.0.0.1:11434/api/generate");
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.raw).toBe(true);
      expect(body.stream).toBe(false);
      expect(body.stop).toBeUndefined();
      return new Response(
        JSON.stringify({ response: "Checked 1105 across 8 sorted IDs in O(log n)." }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await rewriteBlockWithOllama({
      baseUrl: "http://127.0.0.1:11434",
      model: "humanizer-12b",
      text: "Binary search checked 1105 across 8 sorted IDs in O(log n).",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(res.droppedLiterals).toEqual([]);
    expect(res.attempts).toBe(1);
    expect(res.rewrittenText).toContain("1105");
  });

  it("routes Smaug and RAIW families cleanly, catches script drift, and picks lowest-overlap Best-of-K", async () => {
    expect(detectHumanizerFamily("abacusai/Smaug-Humanizer-Dial:IQ3_M")).toBe("smaug");
    expect(detectHumanizerFamily("wiltodelta/ai-text-humanizer:4b")).toBe("raiw");
    expect(detectHumanizerFamily("humanizer-12b")).toBe("humanizer_12b");
    expect(detectHumanizerFamily("qwen3.5:4b")).toBe("general");
    expect(detectMainScript("Hello world")).toBe("latin");
    expect(detectMainScript("Привет мир")).toBe("cyrillic");

    let call = 0;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      call += 1;
      expect(String(url)).toBe("http://127.0.0.1:11434/api/chat");
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
      expect(body.messages[0].content).toContain(SMAUG_HUMANIZER_PROMPT.trim());
      if (call === 1) {
        // Script drift sample — must be rejected and resampled
        return new Response(
          JSON.stringify({ message: { content: "Линейный поиск проверяет записи 1025 по очереди." } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (call === 2) {
        // Faithful but shallow copy (high bigram overlap)
        return new Response(
          JSON.stringify({ message: { content: "The linear search checked record 1025 first and finished in 8 checks." } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      // Faithful AND deeply rewritten (low bigram overlap, curly apostrophe normalized)
      return new Response(
        JSON.stringify({ message: { content: "Starting at 1025, it’s only 8 scans before a plain loop wraps up." } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await rewriteBlockWithOllama({
      model: "abacusai/Smaug-Humanizer-Dial:IQ3_M",
      text: "The linear search checked record 1025 first and took 8 checks.",
      candidates: 2,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(call).toBe(3);
    expect(res.droppedLiterals).toEqual([]);
    expect(res.rewrittenText).toContain("it's only 8 scans");
    expect(res.rewrittenText).not.toContain("\u2019");
  });

  it("rewrites dedicated humanizer chunks in section mode when paragraph count matches and falls back safely otherwise", async () => {
    // Case 1: 1:1 section match
    const mockSection = vi.fn(async () =>
      new Response(
        JSON.stringify({ response: "First check hits 1025.\n\nSecond check ends at 1300." }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const res1 = await rewriteChunkWithOllama({
      model: "humanizer-12b",
      units: [
        { key: "b-1", text: "The first check looks up 1025." },
        { key: "b-2", text: "The second check stops at 1300." },
      ],
      candidates: 1,
      fetchImpl: mockSection as unknown as typeof fetch,
    });
    expect(res1.usedSectionMode).toBe(true);
    expect(res1.droppedLiterals).toEqual([]);
    expect(res1.restoredByKey["b-1"]).toBe("First check hits 1025.");
    expect(res1.restoredByKey["b-2"]).toBe("Second check ends at 1300.");

    // Case 2: Model merges paragraphs -> cleanly falls back to per-unit calls so .docx slots never shift
    let calls = 0;
    const mockMerge = vi.fn(async () => {
      calls += 1;
      const body =
        calls === 1
          ? "First check hits 1025 and second hits 1300."
          : calls === 2
            ? "First lookup sees 1025."
            : "Second lookup sees 1300.";
      return new Response(JSON.stringify({ response: body }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const res2 = await rewriteChunkWithOllama({
      model: "humanizer-12b",
      units: [
        { key: "b-1", text: "The first check looks up 1025." },
        { key: "b-2", text: "The second check stops at 1300." },
      ],
      candidates: 1,
      fetchImpl: mockMerge as unknown as typeof fetch,
    });
    expect(res2.usedSectionMode).toBe(false);
    expect(res2.restoredByKey["b-1"]).toBe("First lookup sees 1025.");
    expect(res2.restoredByKey["b-2"]).toBe("Second lookup sees 1300.");
  });

  it("penalizes choppy 2-bit fragments and excessive colons in scoreLocalCandidate", () => {
    const src =
      "The hospital stores sorted patient records so binary search can halve the remaining range on every comparison step. During emergencies staff need quick lookups across thousands of entries without scanning every row sequentially.";
    const choppy =
      "Hospital keeps records sorted. Binary halves range. Every step halves. Quick lookups work. Staff need speed. No full scan. Fast in ER.";
    const cohesive =
      "Because the hospital keeps IDs in sorted order, binary search cuts the search window in half on every step so ER staff reach the record quickly instead of walking through every row.";
    const choppyScore = scoreLocalCandidate(src, choppy);
    const cohesiveScore = scoreLocalCandidate(src, cohesive);
    expect(cohesiveScore.score).toBeLessThan(choppyScore.score);
  });
});
