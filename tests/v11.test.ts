import { describe, expect, it, vi } from "vitest";
import { buildChunks, extractTrailingContext } from "@/lib/chunking";
import { extractByokOptions } from "@/lib/llm/byok";
import {
  HfSpaceQuotaError,
  rewriteChunkWithHfSpace,
} from "@/lib/llm/hf-space-client";
import { extractRewriteUnits } from "@/lib/parsing/serialize";
import { lockUnitsPlaceholders } from "@/lib/placeholders";
import { verifyChunkRewrite } from "@/lib/pipeline/verify";
import type { DocBlock } from "@/lib/types";

describe("v11 PDF / chunking / previousContext regressions", () => {
  it("caps extractTrailingContext at 700 chars even with unbroken PDF tokens", () => {
    const hugeUnbroken = "x".repeat(2500);
    const out = extractTrailingContext(hugeUnbroken, 55, 700);
    expect(out.length).toBeLessThanOrEqual(700);
    expect(out.length).toBeGreaterThan(0);

    const longSentence = Array.from({ length: 40 }, (_, i) => `longtoken${i}_` + "a".repeat(30)).join(" ");
    const out2 = extractTrailingContext(longSentence, 55, 700);
    expect(out2.length).toBeLessThanOrEqual(700);
  });

  it("keeps previousContext <= 1000 chars across a 64-page 350-block 21-table synthetic document", () => {
    const blocks: DocBlock[] = [];
    for (let i = 0; i < 350; i++) {
      if (i % 29 === 0) {
        blocks.push({
          id: `b-${i}`,
          type: "heading",
          level: 2,
          text: `Section ${i}`,
          sectionIndex: i,
          rewritable: false,
        });
      } else if (i % 16 === 0) {
        const rows = [
          ["Col1", "Col2", "Col3"],
          [
            "Long_table_token_" + "z".repeat(120),
            "This cell holds a full descriptive sentence about hospital database indexing speed.",
            "Metric_" + "9".repeat(180),
          ],
        ];
        blocks.push({
          id: `b-${i}`,
          type: "table",
          rows,
          hasHeaderRow: true,
          text: rows.map((r) => r.join(" | ")).join("\n"),
          sectionIndex: Math.floor(i / 29),
          rewritable: true,
        });
      } else {
        blocks.push({
          id: `b-${i}`,
          type: "paragraph",
          text:
            `Paragraph ${i} explains how binary search reduces comparison steps on sorted records while keeping memory usage steady at O(1). ` +
            "URL_ref_" + "k".repeat(180),
          sectionIndex: Math.floor(i / 29),
          rewritable: true,
        });
      }
    }

    const chunks = buildChunks(blocks);
    expect(chunks.length).toBeGreaterThan(5);
    for (const ch of chunks) {
      expect(ch.previousContext.length).toBeLessThanOrEqual(1000);
      expect(ch.units.length).toBeLessThanOrEqual(120);
      for (const u of ch.units) {
        expect(u.text.length).toBeLessThanOrEqual(20_000);
      }
    }
  });

  it("clamps oversized table indices in extractRewriteUnits to server schema bounds", () => {
    const rows = Array.from({ length: 520 }, (_, r) =>
      Array.from({ length: 65 }, (_, c) => `Long descriptive sentence for row ${r} column ${c} inside table data.`),
    );
    const units = extractRewriteUnits([
      {
        id: "t-1",
        type: "table",
        rows,
        hasHeaderRow: true,
        text: "table",
        sectionIndex: 0,
        rewritable: true,
      },
    ]);
    expect(units.length).toBeGreaterThan(0);
    expect(units.every((u) => (u.rowIndex ?? 0) <= 500)).toBe(true);
    expect(units.every((u) => (u.colIndex ?? 0) <= 60)).toBe(true);
  });
});

describe("v11 BYOK cross-family priority & overlap critic", () => {
  it("sets preferCrossFamilyAlways for Groq/OpenRouter/Cerebras/custom keys", () => {
    const groqReq = new Request("https://humanizedoc.vercel.app/api/humanize-chunk", {
      headers: { "x-humanize-compat-key": "gsk_test1234567890" },
    });
    const res = extractByokOptions(groqReq);
    expect(res.validationError).toBeUndefined();
    expect(res.crossFamilyProvider?.name).toBe("groq");
    expect(res.preferCrossFamilyAlways).toBe(true);

    const gemReq = new Request("https://humanizedoc.vercel.app/api/humanize-chunk", {
      headers: { "x-humanize-gemini-key": "AIzaSyTest1234567890" },
    });
    const gemRes = extractByokOptions(gemReq);
    expect(gemRes.preferCrossFamilyAlways).toBe(false);
  });

  it("requests deeper rewrite on attempt 1 when bigram overlap exceeds 42%", async () => {
    const src =
      "In an emergency the hospital has to find a patient ID fast so we scan the list one by one and also halve the sorted array to count how many checks each method needs across records.";
    const locked = lockUnitsPlaceholders([{ key: "u1", text: src }]);
    const client = {
      modelName: "mock",
      rewriteUnits: vi.fn(),
      verifyMeaning: vi.fn().mockResolvedValue({
        meaningPreserved: true,
        droppedFacts: [],
        addedFacts: [],
        alteredTerms: [],
        reason: "Exact match.",
      }),
    };

    const res1 = await verifyChunkRewrite({
      client,
      prefix: locked.prefix,
      lockedUnits: [
        {
          key: "u1",
          originalText: src,
          protectedText: locked.locked[0].protectedText,
          entries: locked.locked[0].entries,
        },
      ],
      rewrittenUnits: [{ key: "u1", text: locked.locked[0].protectedText }],
      attempt: 1,
    });
    expect(res1.ok).toBe(false);
    expect(res1.failureReasons.some((r) => /bigram overlap/i.test(r))).toBe(true);

    // Attempt 3 never blocks purely on soft overlap check
    const res3 = await verifyChunkRewrite({
      client,
      prefix: locked.prefix,
      lockedUnits: [
        {
          key: "u1",
          originalText: src,
          protectedText: locked.locked[0].protectedText,
          entries: locked.locked[0].entries,
        },
      ],
      rewrittenUnits: [{ key: "u1", text: locked.locked[0].protectedText }],
      attempt: 3,
    });
    expect(res3.ok).toBe(true);
  });
});

describe("v11 public HF 12B Space client", () => {
  it("maps section-mode output 1:1 and preserves numbers/literals", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ event_id: "ev-123" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          [
            "event: heartbeat",
            "data: null",
            "",
            "event: complete",
            `data: ${JSON.stringify([
              {
                text: "Linear scans check every entry in order until 1105 turns up.\n\nSorted lists let binary search drop half the range at each step, cutting checks down to 4.",
                copy_rate: 0.08,
                truncated: false,
              },
            ])}`,
          ].join("\n"),
          { status: 200 },
        ),
      );

    const out = await rewriteChunkWithHfSpace({
      units: [
        { key: "b1", text: "Linear search inspects each item sequentially until 1105 appears." },
        { key: "b2", text: "Binary search removes half of the sorted entries every step and finishes in 4 checks." },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(out.usedSectionMode).toBe(true);
    expect(out.droppedLiterals).toEqual([]);
    expect(out.truncated).toBe(false);
    expect(out.restoredByKey.b1).toContain("1105");
    expect(out.restoredByKey.b2).toContain("4");
  });

  it("raises HfSpaceQuotaError on ZeroGPU quota exhaustion", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ event_id: "ev-q" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          'event: error\ndata: {"error":"You have exceeded your ZeroGPU runs limit."}\n',
          { status: 200 },
        ),
      );

    await expect(
      rewriteChunkWithHfSpace({
        units: [{ key: "b1", text: "Some test paragraph about arrays and complexity." }],
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(HfSpaceQuotaError);
  });
});
