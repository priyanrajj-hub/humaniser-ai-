import { describe, expect, it } from "vitest";
import { RequestQueue } from "@/lib/llm/queue";
import { parseDocument } from "@/lib/parsing";
import { runHumanizePipeline } from "@/lib/pipeline/orchestrator";
import type { HumanizeLLMClient } from "@/lib/pipeline/rewrite";
import type { MeaningVerification } from "@/lib/types";

describe("request queue and backoff", () => {
  it("enforces concurrency=1 and retries 429 errors with exponential backoff", async () => {
    const delays: number[] = [];
    let running = 0;
    let maxConcurrent = 0;

    const queue = new RequestQueue({
      concurrency: 1,
      minIntervalMs: 0,
      maxRetries: 3,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      random: () => 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    let flakyCalls = 0;
    const p1 = queue.enqueue(async () => {
      running += 1;
      maxConcurrent = Math.max(maxConcurrent, running);
      try {
        flakyCalls += 1;
        if (flakyCalls <= 2) {
          const err = new Error("429 RESOURCE_EXHAUSTED");
          (err as Error & { status?: number }).status = 429;
          throw err;
        }
        return "ok-1";
      } finally {
        running -= 1;
      }
    });

    const p2 = queue.enqueue(async () => {
      running += 1;
      maxConcurrent = Math.max(maxConcurrent, running);
      try {
        return "ok-2";
      } finally {
        running -= 1;
      }
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe("ok-1");
    expect(r2).toBe("ok-2");
    expect(maxConcurrent).toBe(1);
    expect(flakyCalls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  it("does not retry non-retryable 401 auth errors", async () => {
    let calls = 0;
    const queue = new RequestQueue({
      maxRetries: 3,
      sleep: async () => {},
    });

    await expect(
      queue.enqueue(async () => {
        calls += 1;
        const err = new Error("401 Unauthorized API key");
        (err as Error & { status?: number }).status = 401;
        throw err;
      }),
    ).rejects.toThrow(/401/);
    expect(calls).toBe(1);
  });
});

describe("rewrite and verification pipeline", () => {
  it("passes on attempt 1 when placeholders and meaning are preserved", async () => {
    const parsed = await parseDocument(
      Buffer.from(
        "The hospital checked patient ID 1105 across 8 records and finished in O(log n) steps.",
        "utf8",
      ),
      "hospital.txt",
    );

    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ userPrompt }) {
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        return payload.units.map((u) => ({
          key: u.key,
          text: u.text.replace("The hospital checked", "Staff looked up").replace("across", "through"),
        }));
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "All facts preserved.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "professional",
      client: mockClient,
    });

    expect(summary.okChunks).toBe(1);
    expect(summary.flaggedChunks).toBe(0);
    expect(blocks[0].status).toBe("ok");
    expect(blocks[0].attempts).toBe(1);
    expect(blocks[0].rewrittenText).toContain("Staff looked up");
    expect(blocks[0].rewrittenText).toContain("1105");
    expect(blocks[0].rewrittenText).toContain("O(log n)");
  });

  it("retries up to 2 times when placeholders are dropped, then succeeds on retry 1", async () => {
    const parsed = await parseDocument(
      Buffer.from("Linear search scanned 1025 first and took 8 comparisons.", "utf8"),
      "search.txt",
    );

    let rewriteCall = 0;
    const seenFeedback: string[] = [];

    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ userPrompt, expectedKeys }) {
        rewriteCall += 1;
        if (rewriteCall === 2) {
          seenFeedback.push(userPrompt);
        }
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        if (rewriteCall === 1) {
          // Intentionally drop all placeholders on attempt 1
          return [{ key: expectedKeys[0], text: "Linear search scanned the first item quickly." }];
        }
        return payload.units.map((u) => ({
          key: u.key,
          text: u.text.replace("Linear search scanned", "The linear scan checked"),
        }));
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(rewriteCall).toBe(2);
    expect(seenFeedback[0]).toContain("dropped placeholder");
    expect(summary.retriedChunks).toBe(1);
    expect(blocks[0].status).toBe("retried");
    expect(blocks[0].attempts).toBe(2);
    expect(blocks[0].rewrittenText).toContain("1025");
    expect(blocks[0].rewrittenText).toContain("8");
  });

  it("keeps original and flags chunk after failing meaning verification 3 total attempts", async () => {
    const source = "Binary search works only on sorted records and stops when low exceeds high.";
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "binary.txt");

    let rewriteCalls = 0;
    let verifyCalls = 0;

    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ expectedKeys }) {
        rewriteCalls += 1;
        return [
          {
            key: expectedKeys[0],
            text: "Binary search works on any unsorted list and never stops early.",
          },
        ];
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        verifyCalls += 1;
        return {
          meaningPreserved: false,
          droppedFacts: ["stops when low exceeds high"],
          addedFacts: [],
          alteredTerms: ["sorted -> unsorted"],
          reason: "Reversed sorted requirement.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(rewriteCalls).toBe(3); // 1 initial + 2 retries
    expect(verifyCalls).toBe(3);
    expect(summary.flaggedChunks).toBe(1);
    expect(blocks[0].status).toBe("flagged_original");
    expect(blocks[0].rewrittenText).toBe(source);
    expect(blocks[0].flagReason).toMatch(/Kept original after 3 attempts/i);
  });

  it("triggers one structural retry on attempt 1 when rewrite keeps clichés or template openers", async () => {
    const source = [
      "Task 1 covers searching and checks the target ID in the sorted array.",
      "Task 2 covers comparisons and counts each step across eight items.",
      "Furthermore, this comprehensive approach utilizes robust logic every time.",
    ].join("\n\n");
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "templates.txt");

    let rewriteCalls = 0;
    const feedbackSeen: string[] = [];
    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ userPrompt, expectedKeys }) {
        rewriteCalls += 1;
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        if (rewriteCalls === 2) feedbackSeen.push(userPrompt);
        if (rewriteCalls === 1) {
          // Return source verbatim (high bigram overlap + template openers + clichés)
          return payload.units.map((u) => ({ key: u.key, text: u.text }));
        }
        return [
          {
            key: expectedKeys[0],
            text: payload.units[0].text.replace(
              /^Task (\[\[[^\]]+\]\]) covers searching and checks the target ID in the sorted array\.$/,
              "Finding the target ID in a sorted array comes first (Task $1).",
            ),
          },
          {
            key: expectedKeys[1],
            text: payload.units[1].text.replace(
              /^Task (\[\[[^\]]+\]\]) covers comparisons and counts each step across eight items\.$/,
              "Each step across eight entries gets counted next (Task $1).",
            ),
          },
          {
            key: expectedKeys[2],
            text: "That plain setup stays reliable and thorough every time.",
          },
        ];
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(rewriteCalls).toBe(2);
    expect(feedbackSeen[0]).toMatch(/banned AI-favored|template openers|shared word pairs/i);
    expect(summary.retriedChunks).toBe(1);
    expect(blocks[2].rewrittenText).not.toMatch(/furthermore|comprehensive|utilizes|robust/i);
  });

  it("deep_pivot mode translates EN -> JA -> EN via gemini-3.1-flash-lite and preserves placeholders", async () => {
    const source = "Binary search checked patient ID 1105 across 8 records in O(log n) steps.";
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "pivot.txt");

    const calls: { systemPrompt: string; preferredModel?: string; temperature?: number }[] = [];
    const mockClient: HumanizeLLMClient = {
      modelName: "gemini-3.5-flash-lite",
      async rewriteUnits({ systemPrompt, userPrompt, preferredModel, temperature }) {
        calls.push({ systemPrompt, preferredModel, temperature });
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        if (calls.length === 1) {
          expect(systemPrompt).toMatch(/Japanese/i);
          expect(temperature).toBe(0.3);
          return payload.units.map((u) => ({
            key: u.key,
            // Simulate JA translation preserving placeholders verbatim
            text: u.text.replace(
              /^Binary search checked patient ID (.*) across (.*) records in (.*) steps\.$/,
              "二分探索は $2 件の記録から患者ID $1 を $3 手順で確認しました。",
            ),
          }));
        }
        expect(preferredModel).toBe("gemini-3.1-flash-lite");
        expect(temperature).toBe(0.8);
        return payload.units.map((u) => {
          const ph = u.text.match(/\[\[[^\]]+\]\]/g) ?? [];
          return {
            key: u.key,
            text: `Using ${ph[2]}, binary search located patient ID ${ph[0]} inside ${ph[1]} records.`,
          };
        });
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      mode: "deep_pivot",
      client: mockClient,
    });

    expect(calls).toHaveLength(2);
    expect(summary.okChunks).toBe(1);
    expect(summary.flaggedChunks).toBe(0);
    expect(blocks[0].rewrittenText).toContain("1105");
    expect(blocks[0].rewrittenText).toContain("8");
    expect(blocks[0].rewrittenText).toContain("O(log n)");
  });

  it("fixes singular count agreement after restoring literal 1 without touching label phrases", async () => {
    const source = "Binary search takes 1 check and linear search takes 8 checks. Task 1 checks the sorted array.";
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "singular.txt");

    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ userPrompt }) {
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        return payload.units.map((u) => ({
          key: u.key,
          text: u.text.replace(/\bcheck\b/, "checks"),
        }));
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(blocks[0].rewrittenText).toContain("takes 1 check");
    expect(blocks[0].rewrittenText).toContain("takes 8 checks");
    expect(blocks[0].rewrittenText).toContain("Task 1 checks the sorted array.");
  });

  it("retries once on trailing participle tails or 4+ repeated sentence openings", async () => {
    const source = [
      "For A, run step one. For B, run step two. For C, run step three. For D, run step four. It finishes fast, resulting in less wait time.",
    ].join("\n\n");
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "style-retry.txt");

    let rewriteCalls = 0;
    const seenFeedback: string[] = [];
    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ userPrompt, expectedKeys }) {
        rewriteCalls += 1;
        if (rewriteCalls === 2) seenFeedback.push(userPrompt);
        if (rewriteCalls === 1) {
          return [{ key: expectedKeys[0], text: source }];
        }
        return [
          {
            key: expectedKeys[0],
            text: "Start with A for step one, then handle B and C. D runs last. That keeps wait time short.",
          },
        ];
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(rewriteCalls).toBe(2);
    expect(seenFeedback[0]).toMatch(/repeated sentence opener "for"/i);
    expect(seenFeedback[0]).toMatch(/participle tails/i);
    expect(summary.retriedChunks).toBe(1);
    expect(blocks[0].rewrittenText).not.toMatch(/resulting in/i);
  });

  it("reconstruct mode extracts fact notes then writes fresh prose via gemini-3.1-flash-lite and collapses double periods", async () => {
    const source = "The expected sum is N(N+1)/2. It overflows a 32-bit int from N = 46341.";
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "reconstruct.txt");

    const calls: { systemPrompt: string; preferredModel?: string; temperature?: number }[] = [];
    const mockClient: HumanizeLLMClient = {
      modelName: "gemini-3.5-flash-lite",
      async rewriteUnits({ systemPrompt, userPrompt, preferredModel, temperature }) {
        calls.push({ systemPrompt, preferredModel, temperature });
        const match = userPrompt.match(/\{\s*"units":[\s\S]*\}/);
        const payload = JSON.parse(match![0]) as { units: { key: string; text: string }[] };
        if (calls.length === 1) {
          expect(systemPrompt).toMatch(/atomic factual claims/i);
          expect(temperature).toBe(0.2);
          return payload.units.map((u) => ({ key: u.key, text: u.text }));
        }
        expect(preferredModel).toBe("gemini-3.1-flash-lite");
        expect(temperature).toBe(0.85);
        return payload.units.map((u) => {
          const ph = u.text.match(/\[\[[^\]]+\]\]/g) ?? [];
          // Intentionally emit a trailing double period after the formula placeholder
          return {
            key: u.key,
            text: `Using ${ph[0]}.. A ${ph[1]} int overflows starting at ${ph[2]}.`,
          };
        });
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      mode: "reconstruct",
      client: mockClient,
    });

    expect(calls).toHaveLength(2);
    expect(summary.okChunks).toBe(1);
    expect(blocks[0].rewrittenText).toContain("N(N+1)/2.");
    expect(blocks[0].rewrittenText).not.toContain("..");
    expect(blocks[0].rewrittenText).toContain("46341");
  });

  it("keeps style/cliche guards active on attempt 2 and strips injected em-dashes before restore", async () => {
    const source = "Binary search halves the sorted list on every check so lookups finish fast.";
    const parsed = await parseDocument(Buffer.from(source, "utf8"), "retry-style.txt");

    let rewriteCalls = 0;
    const mockClient: HumanizeLLMClient = {
      modelName: "mock-flash",
      async rewriteUnits({ expectedKeys }) {
        rewriteCalls += 1;
        if (rewriteCalls === 1) {
          return [{ key: expectedKeys[0], text: "Binary search works—halving the sorted list—and yields fast results." }];
        }
        if (rewriteCalls === 2) {
          return [{ key: expectedKeys[0], text: "Binary search outperforms linear scan and yields fast lookups." }];
        }
        return [{ key: expectedKeys[0], text: "Binary search cuts the sorted list in half each step—so lookups stay fast." }];
      },
      async verifyMeaning(): Promise<MeaningVerification> {
        return {
          meaningPreserved: true,
          droppedFacts: [],
          addedFacts: [],
          alteredTerms: [],
          reason: "Equivalent.",
        };
      },
    };

    const { blocks, summary } = await runHumanizePipeline({
      blocks: parsed.blocks,
      tone: "academic",
      client: mockClient,
    });

    expect(rewriteCalls).toBe(3);
    expect(summary.retriedChunks).toBe(1);
    expect(blocks[0].status).toBe("retried");
    expect(blocks[0].rewrittenText).not.toContain("—");
    expect(blocks[0].rewrittenText).not.toMatch(/\byields\b|\boutperforms\b/i);
  });
});
