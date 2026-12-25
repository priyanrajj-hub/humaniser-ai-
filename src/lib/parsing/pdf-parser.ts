import { extractTextItems } from "unpdf";
import type { DocBlock } from "@/lib/types";
import { makeBlockId, shouldRewriteTableCell, tableToText } from "./text-parser";

interface TextLine {
  page: number;
  y: number;
  fontSize: number;
  cells: string[]; // split by large horizontal gaps
  text: string;
}

const ORDERED_LIST_RE = /^(\d+)[.)]\s+(.+)$/;
const UNORDERED_LIST_RE = /^[-*•◦▪]\s+(.+)$/;
const NUMBERED_HEADING_RE = /^(?:\d+(?:\.\d+)*\.)\s+[A-Z]/;

function cleanStr(s: string): string {
  return s.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim();
}

export async function parsePdfBuffer(buffer: Uint8Array): Promise<{
  blocks: DocBlock[];
  pageCount: number;
  warnings: string[];
}> {
  const uint8 =
    buffer instanceof Uint8Array
      ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new Uint8Array(buffer);
  const { totalPages, items: pages } = await extractTextItems(uint8);

  const lines: TextLine[] = [];
  const fontSizeCounts = new Map<number, number>();

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const rawItems = pages[pIdx]
      .filter((it) => it.str.trim().length > 0)
      .sort((a, b) => {
        if (Math.abs(a.y - b.y) > Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.4)) {
          return b.y - a.y; // PDF Y grows upward
        }
        return a.x - b.x;
      });

    // Cluster items into visual lines by baseline Y proximity
    const rowBuckets: typeof rawItems[] = [];
    for (const item of rawItems) {
      const tolerance = Math.max(2.5, (item.fontSize || 10) * 0.45);
      const last = rowBuckets[rowBuckets.length - 1];
      if (last && Math.abs(last[0].y - item.y) <= tolerance) {
        last.push(item);
      } else {
        rowBuckets.push([item]);
      }
    }

    for (const bucket of rowBuckets) {
      bucket.sort((a, b) => a.x - b.x);
      const avgFontSize =
        bucket.reduce((sum, it) => sum + (it.fontSize || 11), 0) / bucket.length;
      const roundedFs = Math.round(avgFontSize * 2) / 2;

      const cells: string[] = [];
      let currentCell = "";
      let prevEndX = -1;
      const colGapThreshold = Math.max(18, avgFontSize * 2.1);

      for (const item of bucket) {
        const piece = item.str;
        if (prevEndX >= 0) {
          const gap = item.x - prevEndX;
          if (gap > colGapThreshold) {
            if (currentCell.trim()) cells.push(cleanStr(currentCell));
            currentCell = piece;
          } else if (gap > avgFontSize * 0.15 && !/\s$/.test(currentCell) && !/^\s/.test(piece)) {
            currentCell += " " + piece;
          } else {
            currentCell += piece;
          }
        } else {
          currentCell = piece;
        }
        prevEndX = item.x + (item.width || 0);
      }
      if (currentCell.trim()) cells.push(cleanStr(currentCell));

      const joinedText = cleanStr(cells.join(" "));
      if (!joinedText) continue;

      fontSizeCounts.set(roundedFs, (fontSizeCounts.get(roundedFs) ?? 0) + joinedText.length);
      lines.push({
        page: pIdx + 1,
        y: bucket[0].y,
        fontSize: avgFontSize,
        cells,
        text: joinedText,
      });
    }
  }

  const warnings: string[] = [];
  if (lines.length === 0) {
    warnings.push(
      "No selectable text found in PDF. Scanned image-only PDFs are not supported without OCR.",
    );
    return { blocks: [], pageCount: totalPages, warnings };
  }

  // Body font size = size carrying the most text characters
  let bodyFontSize = 11;
  let maxChars = -1;
  for (const [fs, chars] of fontSizeCounts.entries()) {
    if (chars > maxChars) {
      maxChars = chars;
      bodyFontSize = fs;
    }
  }

  const blocks: DocBlock[] = [];
  let sectionIndex = 0;
  let paragraphLines: string[] = [];

  const pushBlock = (block: Omit<DocBlock, "id" | "sectionIndex">) => {
    if (block.type === "heading" && blocks.length > 0) {
      sectionIndex += 1;
    }
    blocks.push({
      ...block,
      id: makeBlockId(blocks.length),
      sectionIndex,
    });
  };

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = cleanStr(paragraphLines.join(" "));
    paragraphLines = [];
    if (!text) return;
    pushBlock({
      type: "paragraph",
      text,
      rewritable: true,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Table detection: 2+ consecutive lines with same column count >= 2 split by horizontal gaps
    if (line.cells.length >= 2) {
      const colCount = line.cells.length;
      const rows: string[][] = [line.cells];
      let j = i + 1;
      while (j < lines.length && lines[j].page === line.page && lines[j].cells.length === colCount) {
        rows.push(lines[j].cells);
        j += 1;
      }
      if (rows.length >= 2) {
        flushParagraph();
        const hasProseCell = rows
          .slice(1)
          .some((r) => r.some((cell) => shouldRewriteTableCell(cell)));
        pushBlock({
          type: "table",
          rows,
          hasHeaderRow: true,
          text: tableToText(rows),
          rewritable: hasProseCell,
        });
        i = j;
        continue;
      }
    }

    // Visual spacing gap check against previous line
    const prev = i > 0 ? lines[i - 1] : undefined;
    const lineGap =
      prev && prev.page === line.page ? prev.y - line.y : 0;
    const largeGap = Boolean(
      prev && (prev.page !== line.page || lineGap > Math.max(prev.fontSize, line.fontSize) * 1.65),
    );
    if (largeGap) {
      flushParagraph();
    }

    // Larger-font heading or short numbered section heading ("1. Overview")
    const isLargerFont =
      line.fontSize >= bodyFontSize * 1.18 &&
      line.text.length <= 120 &&
      !/[.?!]$/.test(line.text);
    const isShortNumberedHeading =
      NUMBERED_HEADING_RE.test(line.text) &&
      line.text.split(/\s+/).length <= 8 &&
      !/[.?!]$/.test(line.text);

    if (isLargerFont || isShortNumberedHeading) {
      flushParagraph();
      const ratio = line.fontSize / Math.max(1, bodyFontSize);
      const level = ratio >= 1.55 ? 1 : ratio >= 1.3 ? 2 : 3;
      pushBlock({
        type: "heading",
        level,
        text: line.text,
        rewritable: false,
      });
      i += 1;
      continue;
    }

    // Bullet list item
    const ulMatch = line.text.match(UNORDERED_LIST_RE);
    if (ulMatch) {
      flushParagraph();
      pushBlock({
        type: "list_item",
        ordered: false,
        listDepth: 0,
        text: cleanStr(ulMatch[1]),
        rewritable: true,
      });
      i += 1;
      continue;
    }

    // Ordered list item
    const olMatch = line.text.match(ORDERED_LIST_RE);
    if (olMatch) {
      flushParagraph();
      pushBlock({
        type: "list_item",
        ordered: true,
        listIndex: Number.parseInt(olMatch[1], 10),
        listDepth: 0,
        text: cleanStr(olMatch[2]),
        rewritable: true,
      });
      i += 1;
      continue;
    }

    // Merge wrapped line into paragraph (de-hyphenate trailing word break)
    if (paragraphLines.length > 0 && paragraphLines[paragraphLines.length - 1].endsWith("-")) {
      paragraphLines[paragraphLines.length - 1] =
        paragraphLines[paragraphLines.length - 1].slice(0, -1) + line.text;
    } else {
      paragraphLines.push(line.text);
    }
    i += 1;
  }

  flushParagraph();
  return { blocks, pageCount: totalPages, warnings };
}
