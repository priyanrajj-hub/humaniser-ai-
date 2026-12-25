import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { ProcessedBlock } from "@/lib/types";

const HEADING_MAP: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
};

// Strip XML 1.0 illegal control characters so Word/Google Docs never reject the file.
function sanitizeXmlText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

export function buildDocxDocument(
  blocks: ProcessedBlock[],
  title = "HumanizeDoc Export",
): Document {
  const children: Array<Paragraph | Table> = [];
  let orderedListInstance = 0;
  let inOrderedList = false;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const text = sanitizeXmlText(block.rewrittenText ?? block.originalText ?? "");
    const rows = block.rewrittenRows ?? block.originalRows;

    const isNestedSubItem = block.type === "list_item" && (block.listDepth ?? 0) > 0;

    if (block.type === "list_item" && block.ordered) {
      if (!inOrderedList) {
        orderedListInstance += 1;
        inOrderedList = true;
      }
    } else if (!isNestedSubItem) {
      // Keep the ordered list sequence alive across nested bullet sub-items (depth > 0)
      inOrderedList = false;
    }

    if (block.type === "heading") {
      const level = Math.min(6, Math.max(1, block.level ?? 2));
      children.push(
        new Paragraph({
          heading: HEADING_MAP[level] ?? HeadingLevel.HEADING_2,
          spacing: { before: level === 1 ? 280 : 200, after: 100 },
          children: [new TextRun({ text })],
        }),
      );
      continue;
    }

    if (block.type === "code") {
      const codeLines = text.split("\n");
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          shading: { type: ShadingType.CLEAR, color: "auto", fill: "F4F4F5" },
          border: {
            left: { style: BorderStyle.SINGLE, size: 12, color: "D4D4D8", space: 8 },
          },
          children: codeLines.flatMap((line, idx) => {
            const run = new TextRun({
              text: line || " ",
              font: "Consolas",
              size: 18,
              color: "18181B",
            });
            return idx === 0 ? [run] : [new TextRun({ break: 1 }), run];
          }),
        }),
      );
      continue;
    }

    if (block.type === "list_item") {
      const depth = Math.min(4, Math.max(0, block.listDepth ?? 0));
      if (block.ordered) {
        children.push(
          new Paragraph({
            numbering: {
              reference: "ordered-list",
              level: depth,
              instance: orderedListInstance,
            },
            spacing: { after: 60 },
            children: [new TextRun({ text })],
          }),
        );
      } else {
        children.push(
          new Paragraph({
            bullet: { level: depth },
            spacing: { after: 60 },
            children: [new TextRun({ text })],
          }),
        );
      }
      continue;
    }

    if (block.type === "table" && rows && rows.length > 0) {
      const colCount = Math.max(1, ...rows.map((r) => r.length));
      const colWidthPct = Math.floor(100 / colCount);

      const tableRows = rows.map((row, rIdx) => {
        const isHeader = Boolean(block.hasHeaderRow && rIdx === 0);
        const cells = Array.from({ length: colCount }, (_, cIdx) => {
          const cellText = sanitizeXmlText(row[cIdx] ?? "");
          return new TableCell({
            width: { size: colWidthPct, type: WidthType.PERCENTAGE },
            shading: isHeader
              ? { type: ShadingType.CLEAR, color: "auto", fill: "F1F5F4" }
              : undefined,
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [
                  new TextRun({
                    text: cellText,
                    bold: isHeader,
                    size: 20,
                  }),
                ],
              }),
            ],
          });
        });
        return new TableRow({
          tableHeader: isHeader,
          children: cells,
        });
      });

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        }),
      );
      children.push(new Paragraph({ text: "", spacing: { after: 100 } }));
      continue;
    }

    children.push(
      new Paragraph({
        spacing: { after: 120, line: 276 },
        children: [new TextRun({ text })],
      }),
    );
  }

  return new Document({
    title: sanitizeXmlText(title),
    creator: "HumanizeDoc",
    description: "Rewritten document exported by HumanizeDoc",
    numbering: {
      config: [
        {
          reference: "ordered-list",
          levels: [0, 1, 2, 3, 4].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: {
              paragraph: {
                indent: { left: 360 + level * 360, hanging: 240 },
              },
            },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {},
        children: children.length > 0 ? children : [new Paragraph({ text: "" })],
      },
    ],
  });
}

export async function exportBlocksToDocxBuffer(
  blocks: ProcessedBlock[],
  title = "HumanizeDoc Export",
): Promise<Buffer> {
  const doc = buildDocxDocument(blocks, title);
  const buffer = await Packer.toBuffer(doc);
  return Buffer.from(buffer);
}

export async function exportBlocksToDocxBlob(
  blocks: ProcessedBlock[],
  title = "HumanizeDoc Export",
): Promise<Blob> {
  const doc = buildDocxDocument(blocks, title);
  return Packer.toBlob(doc);
}
