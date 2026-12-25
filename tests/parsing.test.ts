import { describe, expect, it } from "vitest";
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from "docx";
import { parseDocument } from "@/lib/parsing";
import { buildChunks } from "@/lib/chunking";
import { MAX_FILE_BYTES } from "@/lib/types";

function makeMinimalPdf(lines: string[]): Buffer {
  const escaped = lines.map((l) =>
    l.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"),
  );
  const contentLines = ["BT", "/F1 12 Tf", "50 750 Td", "16 TL"];
  escaped.forEach((line, idx) => {
    if (idx === 0) contentLines.push(`(${line}) Tj`);
    else contentLines.push(`T* (${line}) Tj`);
  });
  contentLines.push("ET");
  const stream = contentLines.join("\n");

  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objs.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

describe("document parsing", () => {
  it("parses markdown with headings, lists, tables, code blocks, and prose", async () => {
    const md = [
      "# Patient Search Notes",
      "",
      "The hospital stores sorted IDs so lookup stays fast during emergencies.",
      "",
      "## Methods",
      "",
      "- Linear scan checks each item in order.",
      "- Binary search halves the range each step.",
      "",
      "1. Read the target ID.",
      "2. Report position and comparison count.",
      "",
      "| Algorithm | Best | Worst |",
      "| --- | --- | --- |",
      "| Linear | O(1) | O(n) |",
      "| Binary | O(1) | O(log n) |",
      "",
      "```c",
      "int mid = low + (high - low) / 2;",
      "```",
    ].join("\n");

    const parsed = await parseDocument(Buffer.from(md, "utf8"), "notes.md");
    expect(parsed.format).toBe("md");
    expect(parsed.blocks.some((b) => b.type === "heading" && b.level === 1)).toBe(true);
    expect(parsed.blocks.some((b) => b.type === "heading" && b.level === 2)).toBe(true);
    expect(parsed.blocks.filter((b) => b.type === "list_item" && !b.ordered)).toHaveLength(2);
    expect(parsed.blocks.filter((b) => b.type === "list_item" && b.ordered)).toHaveLength(2);
    const table = parsed.blocks.find((b) => b.type === "table");
    expect(table?.rows).toHaveLength(3);
    expect(table?.rows?.[0]).toEqual(["Algorithm", "Best", "Worst"]);
    const code = parsed.blocks.find((b) => b.type === "code");
    expect(code?.rewritable).toBe(false);
    expect(code?.text).toContain("int mid");
    // Table cell separator "|" must not inflate word count ("O(log n)" is 2 tokens -> 10 table tokens)
    const codeWords = "int mid = low + (high - low) / 2;".split(/\s+/).length;
    expect(parsed.wordCount).toBe(3 + 11 + 1 + 7 + 7 + 4 + 5 + 10 + codeWords);
  });

  it("parses a real .docx buffer via mammoth preserving headings, lists, and tables", async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({
              heading: HeadingLevel.HEADING_1,
              children: [new TextRun("Inventory Check")],
            }),
            new Paragraph({
              children: [
                new TextRun("One product serial is missing and one appears twice in the batch."),
              ],
            }),
            new Paragraph({
              bullet: { level: 0 },
              children: [new TextRun("Reject empty input when N equals zero.")],
            }),
            new Paragraph({
              bullet: { level: 0 },
              children: [new TextRun("Reject values outside the range 1 to N.")],
            }),
            new Table({
              rows: [
                new TableRow({
                  tableHeader: true,
                  children: [
                    new TableCell({ children: [new Paragraph("Input")] }),
                    new TableCell({ children: [new Paragraph("Expected")] }),
                  ],
                }),
                new TableRow({
                  children: [
                    new TableCell({ children: [new Paragraph("N=7")] }),
                    new TableCell({ children: [new Paragraph("Missing=4, Duplicate=5")] }),
                  ],
                }),
              ],
            }),
          ],
        },
      ],
    });
    const buffer = Buffer.from(await Packer.toBuffer(doc));
    const parsed = await parseDocument(buffer, "inventory.docx");

    expect(parsed.format).toBe("docx");
    expect(parsed.blocks.some((b) => b.type === "heading" && b.text === "Inventory Check")).toBe(
      true,
    );
    expect(
      parsed.blocks.some((b) => b.type === "paragraph" && b.text.includes("serial is missing")),
    ).toBe(true);
    expect(parsed.blocks.filter((b) => b.type === "list_item")).toHaveLength(2);
    const table = parsed.blocks.find((b) => b.type === "table");
    expect(table?.rows?.[0]).toEqual(["Input", "Expected"]);
    expect(table?.rows?.[1]).toEqual(["N=7", "Missing=4, Duplicate=5"]);
  });

  it("parses a real .pdf buffer via unpdf preserving headings, lists, and prose", async () => {
    const pdfBuf = makeMinimalPdf([
      "1. Overview",
      "The warehouse keeps serial numbers from 1 to N in an array.",
      "- Empty input returns an error immediately.",
      "- Duplicate IDs are detected using sign marking.",
    ]);

    const parsed = await parseDocument(pdfBuf, "report.pdf");
    expect(parsed.format).toBe("pdf");
    expect(parsed.pageCount).toBe(1);
    expect(parsed.blocks.length).toBeGreaterThanOrEqual(2);
    const fullText = parsed.blocks.map((b) => b.text).join(" ");
    expect(fullText).toContain("warehouse");
    expect(fullText).toContain("Duplicate IDs");
  });

  it("rejects files over 100 MB and unsupported file extensions", async () => {
    const oversized = Buffer.alloc(MAX_FILE_BYTES + 1, 0x41);
    await expect(parseDocument(oversized, "huge.txt")).rejects.toThrow(/100 MB/i);
    await expect(parseDocument(Buffer.from("hi"), "archive.zip")).rejects.toThrow(
      /unsupported/i,
    );
  });

  it("chunks by section into 300-500 word groups with previous ending context", async () => {
    const makePara = (label: string, words: number) =>
      `${label} ${Array.from({ length: words - 1 }, (_, i) => `word${i}`).join(" ")}.`;

    const md = [
      "# Section One",
      "",
      makePara("Alpha", 200),
      "",
      makePara("Beta", 200),
      "",
      "# Section Two",
      "",
      makePara("Gamma", 220),
      "",
      makePara("Delta", 200),
    ].join("\n");

    const parsed = await parseDocument(Buffer.from(md, "utf8"), "long.md");
    const chunks = buildChunks(parsed.blocks, { minWords: 300, maxWords: 500 });
    expect(chunks).toHaveLength(2);
    expect(chunks[0].wordCount).toBeGreaterThanOrEqual(300);
    expect(chunks[0].wordCount).toBeLessThanOrEqual(500);
    expect(chunks[0].previousContext).toBe("");
    expect(chunks[1].wordCount).toBeGreaterThanOrEqual(300);
    expect(chunks[1].wordCount).toBeLessThanOrEqual(500);
    expect(chunks[1].previousContext.length).toBeGreaterThan(0);
  });

  it("locks .docx metadata/label lines, splits implicit question sections, and caps chunk unit count", async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph("Name: Sample Student"),
            new Paragraph("Roll Number: XX.EN.U4CCE00001"),
            new Paragraph("CO1"),
            new Paragraph("10 Marks"),
            new Paragraph("Expected Outcome: Students should understand binary search runtime."),
            new Paragraph("Answer"),
            new Paragraph("Linear search checks each record one by one until it finds a match."),
            new Paragraph("Test 1: ID at beginning"),
            new Paragraph("Question 2 - Missing and Duplicate"),
            new Paragraph("Every value from 1 to N appears once except for one duplicate entry."),
          ],
        },
      ],
    });
    const buffer = Buffer.from(await Packer.toBuffer(doc));
    const parsed = await parseDocument(buffer, "sheet.docx");

    const byText = (prefix: string) => parsed.blocks.find((b) => b.text.startsWith(prefix));
    expect(byText("Name:")?.rewritable).toBe(false);
    expect(byText("Roll Number:")?.rewritable).toBe(false);
    expect(byText("CO1")?.rewritable).toBe(false);
    expect(byText("10 Marks")?.rewritable).toBe(false);
    expect(byText("Expected Outcome:")?.rewritable).toBe(false);
    expect(byText("Answer")?.rewritable).toBe(false);
    expect(byText("Test 1:")?.rewritable).toBe(false);
    expect(byText("Question 2")?.rewritable).toBe(false);
    expect(byText("Linear search")?.rewritable).toBe(true);
    expect(byText("Every value")?.rewritable).toBe(true);
    expect(byText("Every value")!.sectionIndex).toBeGreaterThan(
      byText("Linear search")!.sectionIndex,
    );

    const manyShort = Array.from({ length: 30 }, (_, i) => ({
      id: `p-${i + 1}`,
      type: "paragraph" as const,
      text: `Paragraph sentence number ${i + 1} explains one step clearly.`,
      rewritable: true,
      sectionIndex: 0,
    }));
    const capped = buildChunks(manyShort, { maxWords: 1000, maxUnits: 12 });
    expect(capped.every((c) => c.units.length <= 12)).toBe(true);
    expect(capped.length).toBeGreaterThanOrEqual(3);
  });
});
