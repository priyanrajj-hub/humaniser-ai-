import type { DocBlock } from "@/lib/types";

const METADATA_LINE_RE =
  /^(?:Name|Roll\s*(?:No\.?|Number)|Programme|Program|Branch|Year|Semester|Section|Date(?:\s+of\s+Submission)?|Author|Student|Faculty|Instructor|Course|Subject|Department|Campus|Total\s+Questions|Maximum\s+Marks|Marks\s+per\s+Question|Programming\s+Language|CO\s+Mapping|Email|Phone|ID|Ref)\s*:/i;

const ORDERED_LIST_RE = /^(\s*)(\d+)[.)]\s+(.+)$/;
const UNORDERED_LIST_RE = /^(\s*)[-*+•◦▪]\s+(.+)$/;
const ATX_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)\s*$/;

function cleanInlineWhitespace(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim();
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cleanInlineWhitespace(cell));
}

function isLikelyPlainHeading(line: string, prevBlank: boolean, nextBlank: boolean): boolean {
  const trimmed = line.trim();
  if (!trimmed || !prevBlank || !nextBlank) return false;
  if (trimmed.length > 90) return false;
  if (/[.,;:!?]$/.test(trimmed)) return false;
  if (METADATA_LINE_RE.test(trimmed)) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 12) return false;
  return /^[A-Z0-9]/.test(trimmed);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function shouldRewriteTableCell(cell: string): boolean {
  const trimmed = cell.trim();
  if (!trimmed) return false;
  if (countWords(trimmed) < 8) return false;
  // Avoid rewriting code/formula cells
  if (/[{};]|^\s*`/.test(trimmed)) return false;
  return true;
}

export function makeBlockId(index: number): string {
  return `b-${String(index + 1).padStart(4, "0")}`;
}

export function tableToText(rows: string[][]): string {
  return rows.map((row) => row.join(" | ")).join("\n");
}

export function parsePlainText(input: string, isMarkdown = false): DocBlock[] {
  const normalized = input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/^\uFEFF/, "");

  const lines = normalized.split("\n");
  const blocks: DocBlock[] = [];
  let sectionIndex = 0;
  let paragraphBuf: string[] = [];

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
    if (paragraphBuf.length === 0) return;
    const text = cleanInlineWhitespace(paragraphBuf.join(" "));
    paragraphBuf = [];
    if (!text) return;
    pushBlock({
      type: "paragraph",
      text,
      rewritable: true,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Fenced code blocks
    const fenceMatch = rawLine.match(FENCE_RE);
    if (fenceMatch) {
      flushParagraph();
      const fenceChar = fenceMatch[2][0];
      const fenceLen = fenceMatch[2].length;
      const language = fenceMatch[3] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeLine = lines[i];
        const closeTrim = closeLine.trim();
        const isClosing =
          closeTrim.length >= fenceLen &&
          [...closeTrim].every((ch) => ch === fenceChar);
        if (isClosing) {
          i += 1;
          break;
        }
        codeLines.push(closeLine);
        i += 1;
      }
      pushBlock({
        type: "code",
        text: codeLines.join("\n"),
        language,
        rewritable: false,
      });
      continue;
    }

    // ATX Markdown heading
    const headingMatch = trimmed.match(ATX_HEADING_RE);
    if (headingMatch && (isMarkdown || headingMatch[1].length >= 1)) {
      flushParagraph();
      pushBlock({
        type: "heading",
        level: Math.min(6, headingMatch[1].length),
        text: cleanInlineWhitespace(headingMatch[2]),
        rewritable: false,
      });
      i += 1;
      continue;
    }

    // Markdown pipe table: header row + separator row (+ body rows)
    if (
      rawLine.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      flushParagraph();
      const header = splitMarkdownTableRow(rawLine);
      const rows: string[][] = [header];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const row = splitMarkdownTableRow(lines[i]);
        while (row.length < header.length) row.push("");
        rows.push(row.slice(0, Math.max(header.length, row.length)));
        i += 1;
      }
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
      continue;
    }

    // Tab-separated table (2+ consecutive lines with at least 1 tab and same column count >= 2)
    if (rawLine.includes("\t")) {
      const cols0 = rawLine.split("\t").map((c) => cleanInlineWhitespace(c));
      if (cols0.length >= 2) {
        const rows: string[][] = [cols0];
        let j = i + 1;
        while (j < lines.length && lines[j].trim() && lines[j].includes("\t")) {
          const cols = lines[j].split("\t").map((c) => cleanInlineWhitespace(c));
          if (cols.length !== cols0.length) break;
          rows.push(cols);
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
    }

    // Unordered list item
    const ulMatch = rawLine.match(UNORDERED_LIST_RE);
    if (ulMatch) {
      flushParagraph();
      const depth = Math.floor(ulMatch[1].replace(/\t/g, "  ").length / 2);
      pushBlock({
        type: "list_item",
        ordered: false,
        listDepth: Math.min(4, depth),
        text: cleanInlineWhitespace(ulMatch[2]),
        rewritable: true,
      });
      i += 1;
      continue;
    }

    // Ordered list item
    const olMatch = rawLine.match(ORDERED_LIST_RE);
    if (olMatch) {
      flushParagraph();
      const depth = Math.floor(olMatch[1].replace(/\t/g, "  ").length / 2);
      pushBlock({
        type: "list_item",
        ordered: true,
        listIndex: Number.parseInt(olMatch[2], 10),
        listDepth: Math.min(4, depth),
        text: cleanInlineWhitespace(olMatch[3]),
        rewritable: true,
      });
      i += 1;
      continue;
    }

    // Standalone plain heading in .txt (surrounded by blank lines)
    const prevBlank = i === 0 || !lines[i - 1].trim();
    const nextBlank = i === lines.length - 1 || !lines[i + 1].trim();
    if (!isMarkdown && isLikelyPlainHeading(rawLine, prevBlank, nextBlank)) {
      flushParagraph();
      pushBlock({
        type: "heading",
        level: 2,
        text: cleanInlineWhitespace(trimmed),
        rewritable: false,
      });
      i += 1;
      continue;
    }

    // Metadata key: value lines stay on their own paragraph
    if (METADATA_LINE_RE.test(trimmed)) {
      flushParagraph();
      pushBlock({
        type: "paragraph",
        text: cleanInlineWhitespace(trimmed),
        rewritable: false,
      });
      i += 1;
      continue;
    }

    paragraphBuf.push(trimmed);
    i += 1;
  }

  flushParagraph();
  return blocks;
}
