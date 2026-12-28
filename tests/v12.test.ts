import { describe, expect, it } from "vitest";
import { evaluateMultiDetectorCritic } from "@/lib/detectors/multi-critic";
import { exportBlocksToTextBlob } from "@/lib/export/text-export";
import { parsePlainTextFromLines } from "@/lib/parsing/text-parser";
import { MAX_FILE_BYTES, type ProcessedBlock } from "@/lib/types";

describe("v12 100MB+ limits & streaming helpers", () => {
  it("allows uploads above 100 MB up to 500 MB", () => {
    expect(MAX_FILE_BYTES).toBe(500 * 1024 * 1024);
    expect(MAX_FILE_BYTES).toBeGreaterThan(100 * 1024 * 1024);
  });

  it("parses streamed line arrays without joining into one mega string", () => {
    const blocks = parsePlainTextFromLines(
      [
        "# Overview",
        "",
        "First streamed paragraph with solid facts and 42 records.",
        "",
        "- Bullet one",
        "- Bullet two",
        "",
        "```c",
        "int main() { return 0; }",
        "```",
      ],
      true,
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "list_item",
      "list_item",
      "code",
    ]);
    expect(blocks[0].rewritable).toBe(false);
    expect(blocks[4].rewritable).toBe(false);
  });

  it("exports processed blocks to a UTF-8 Blob from chunked parts", async () => {
    const blocks: ProcessedBlock[] = [
      {
        id: "b-1",
        type: "heading",
        level: 2,
        text: "Results",
        originalText: "Results",
        rewrittenText: "Results",
        sectionIndex: 0,
        rewritable: false,
        status: "locked",
        attempts: 0,
      },
      {
        id: "b-2",
        type: "paragraph",
        text: "Original prose.",
        originalText: "Original prose.",
        rewrittenText: "Rewritten prose with 100% accuracy.",
        sectionIndex: 0,
        rewritable: true,
        status: "ok",
        attempts: 1,
      },
    ];
    const blob = exportBlocksToTextBlob(blocks);
    expect(blob.type).toContain("text/plain");
    const txt = await blob.text();
    expect(txt).toContain("## Results");
    expect(txt).toContain("Rewritten prose with 100% accuracy.");
  });
});

describe("v12 calibrated 6-detector offline critic", () => {
  it("scores all 6 detectors and ranks deep plain ASCII rewrite higher than shallow AI copy", () => {
    const src =
      "Furthermore, it is important to note that comprehensive utilization of robust binary search algorithms facilitates optimal retrieval performance across extraordinarily large sorted hospital databases—yielding significant improvements.";
    const shallow =
      "Furthermore, it is important to note that comprehensive utilization of robust binary search algorithms facilitates optimal retrieval performance across extraordinarily large sorted hospital databases—yielding significant improvements.";
    const deep =
      "Binary search cuts a sorted hospital list in half on each check. That keeps lookups fast even when the database holds a million patient IDs, and it doesn't waste extra memory.";

    const shallowRes = evaluateMultiDetectorCritic(src, shallow);
    const deepRes = evaluateMultiDetectorCritic(src, deep);

    expect(shallowRes.detectors.map((d) => d.id)).toEqual([
      "zerogpt",
      "gptzero",
      "originality",
      "pangram",
      "winston",
      "copyleaks",
    ]);
    expect(deepRes.compositePassScore).toBeGreaterThan(shallowRes.compositePassScore);
    expect(shallowRes.fixes.some((f) => /bigram overlap/i.test(f))).toBe(true);
    expect(shallowRes.fixes.some((f) => /em-dash/i.test(f))).toBe(true);
    expect(deepRes.features.emDashCount).toBe(0);
    expect(deepRes.features.bigramOverlapPct).toBeLessThan(shallowRes.features.bigramOverlapPct);
  });
});
