import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { exportBlocksToDocxBuffer } from "@/lib/export/docx-export";
import { patchDocxInPlace } from "@/lib/export/docx-patch";
import { exportBlocksToText } from "@/lib/export/text-export";
import { parseDocument } from "@/lib/parsing";
import { toInitialProcessedBlocks } from "@/lib/pipeline/orchestrator";

describe("export round-trip", () => {
  it("exports headings, lists, tables, code, and paragraphs to .docx and re-parses cleanly via mammoth", async () => {
    const md = [
      "# Weekly Sales Review",
      "",
      "The store tracked seven daily totals and reversed the order for management review.",
      "",
      "## Summary Points",
      "",
      "- Total weekly sales equal 1025 units.",
      "- Average daily sales reached 146.43 units.",
      "",
      "1. Read daily figures.",
      "2. Reverse the array in place.",
      "",
      "| Metric | Value |",
      "| --- | --- |",
      "| Maximum | 200 (Day 4) |",
      "| Minimum | 90 (Day 3) |",
      "",
      "```c",
      "int temp = a[i];",
      "```",
    ].join("\n");

    const parsed = await parseDocument(Buffer.from(md, "utf8"), "sales.md");
    const processed = toInitialProcessedBlocks(parsed.blocks);
    // Simulate a rewritten paragraph
    const para = processed.find((b) => b.type === "paragraph")!;
    para.rewrittenText = "Management reviewed seven daily totals shown in reverse order.";

    const docxBuffer = await exportBlocksToDocxBuffer(processed, "Weekly Sales Review");
    expect(docxBuffer.length).toBeGreaterThan(1000);
    // Verify ZIP/OOXML magic header (PK)
    expect(docxBuffer[0]).toBe(0x50);
    expect(docxBuffer[1]).toBe(0x4b);

    const reparsed = await parseDocument(docxBuffer, "exported.docx");
    expect(reparsed.blocks.some((b) => b.type === "heading" && b.text === "Weekly Sales Review")).toBe(
      true,
    );
    expect(
      reparsed.blocks.some(
        (b) => b.type === "paragraph" && b.text.includes("Management reviewed seven daily totals"),
      ),
    ).toBe(true);
    expect(reparsed.blocks.filter((b) => b.type === "list_item" && !b.ordered)).toHaveLength(2);
    expect(reparsed.blocks.filter((b) => b.type === "list_item" && b.ordered)).toHaveLength(2);
    const table = reparsed.blocks.find((b) => b.type === "table");
    expect(table?.rows?.[0]).toEqual(["Metric", "Value"]);
    expect(table?.rows?.[1]).toEqual(["Maximum", "200 (Day 4)"]);
    expect(table?.rows?.[2]).toEqual(["Minimum", "90 (Day 3)"]);
  });

  it("exports clean markdown/plain text preserving rewritten text, headings, lists, and tables", async () => {
    const md = [
      "# Title",
      "",
      "Original line.",
      "",
      "- Item one.",
      "- Item two.",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n");

    const parsed = await parseDocument(Buffer.from(md, "utf8"), "doc.md");
    const processed = toInitialProcessedBlocks(parsed.blocks);
    processed.find((b) => b.type === "paragraph")!.rewrittenText = "Rewritten line.";

    const out = exportBlocksToText(processed);
    expect(out).toContain("# Title");
    expect(out).toContain("Rewritten line.");
    expect(out).not.toContain("Original line.");
    expect(out).toContain("- Item one.\n- Item two.");
    expect(out).toContain("| Col A | Col B |");
    expect(out).toContain("| --- | --- |");
  });

  it("strips XML-illegal control characters from exported .docx files", async () => {
    const parsed = await parseDocument(
      Buffer.from("Clean heading\n\nText with \u0007bell and \u000bvertical tab.", "utf8"),
      "ctrl.txt",
    );
    const processed = toInitialProcessedBlocks(parsed.blocks);
    const docxBuffer = await exportBlocksToDocxBuffer(processed, "Control\u0008Title");
    const reparsed = await parseDocument(docxBuffer, "ctrl.docx");
    const joined = reparsed.blocks.map((b) => b.text).join(" ");
    expect(joined).toContain("bell");
    expect(joined).toContain("vertical tab");
    expect(joined).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });

  it("keeps ordered list numbering unbroken across nested bullet sub-items", async () => {
    const md = [
      "1. Write a C program using:",
      "  - Linear Search.",
      "  - Binary Search.",
      "2. Display whether the ID is found.",
      "3. Compare comparison counts.",
    ].join("\n");
    const parsed = await parseDocument(Buffer.from(md, "utf8"), "nested.md");
    const processed = toInitialProcessedBlocks(parsed.blocks);
    const docxBuffer = await exportBlocksToDocxBuffer(processed, "Nested List Test");
    const reparsed = await parseDocument(docxBuffer, "nested.docx");
    const ordered = reparsed.blocks.filter((b) => b.type === "list_item" && b.ordered);
    expect(ordered).toHaveLength(3);
    expect(ordered.map((b) => b.listIndex)).toEqual([1, 2, 3]);
  });

  it("patches .docx archives in place keeping embedded media images and <w:drawing> intact", async () => {
    const parsed = await parseDocument(
      Buffer.from("Heading One\n\nOriginal paragraph text here.\n\nUntouched closing line.", "utf8"),
      "sample.txt",
    );
    const processed = toInitialProcessedBlocks(parsed.blocks);
    const baseBuf = await exportBlocksToDocxBuffer(processed, "Image Preservation Test");

    // Inject an embedded PNG + <w:drawing> into the base .docx archive
    const zip = await JSZip.loadAsync(baseBuf);
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    zip.file("word/media/image1.png", fakePng);
    const xml = await zip.file("word/document.xml")!.async("string");
    const withDrawing = xml.replace(
      "</w:body>",
      '<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p></w:body>',
    );
    zip.file("word/document.xml", withDrawing);
    const origWithMedia = await zip.generateAsync({ type: "uint8array" });

    processed[1].rewrittenText = "Updated paragraph wording kept clean.";
    const { bytes, patchedCount } = await patchDocxInPlace(origWithMedia, processed);
    expect(patchedCount).toBe(1);

    const outZip = await JSZip.loadAsync(bytes);
    const media = await outZip.file("word/media/image1.png")?.async("uint8array");
    expect(media).toEqual(fakePng);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain("<w:drawing>");
    expect(outXml).toContain("Updated paragraph wording kept clean.");
    expect(outXml).not.toContain("Original paragraph text here.");
    expect(outXml).toContain("Untouched closing line.");
  });

  it("preserves mixed bold prefix + normal body run styling during in-place .docx patching", async () => {
    const parsed = await parseDocument(
      Buffer.from("Task 1 (search): Old body wording stays simple.", "utf8"),
      "mixed.txt",
    );
    const processed = toInitialProcessedBlocks(parsed.blocks);
    const baseBuf = await exportBlocksToDocxBuffer(processed, "Mixed Run Test");

    const zip = await JSZip.loadAsync(baseBuf);
    const xml = await zip.file("word/document.xml")!.async("string");
    const mixedXml = xml.replace(
      /<w:p\b[\s\S]*?<\/w:p>/,
      '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Task 1 (search): </w:t></w:r><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">Old body wording stays simple.</w:t></w:r></w:p>',
    );
    zip.file("word/document.xml", mixedXml);
    const origMixed = await zip.generateAsync({ type: "uint8array" });

    processed[0].rewrittenText = "Task 1 (search): New body wording reads cleanly.";
    const { bytes, patchedCount } = await patchDocxInPlace(origMixed, processed);
    expect(patchedCount).toBe(1);

    const outZip = await JSZip.loadAsync(bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Task 1 (search): </w:t>');
    expect(outXml).toContain(
      '<w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">New body wording reads cleanly.</w:t>',
    );
  });
});
