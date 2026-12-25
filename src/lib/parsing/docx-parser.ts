import mammoth from "mammoth";
import { parse as parseHtml, type HTMLElement, type Node, NodeType } from "node-html-parser";
import type { DocBlock } from "@/lib/types";
import {
  isImplicitDocxSection,
  isMetadataOrLabelParagraph,
  makeBlockId,
  shouldRewriteTableCell,
  tableToText,
} from "./text-parser";

function normalizeText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function getInlineText(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return node.rawText;
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return "";
  }
  const el = node as HTMLElement;
  const tag = el.tagName?.toLowerCase() ?? "";
  if (tag === "br") return " ";
  if (tag === "ul" || tag === "ol") return "";
  return el.childNodes.map((child) => getInlineText(child)).join("");
}

function getCellText(cell: HTMLElement): string {
  const parts: string[] = [];
  for (const child of cell.childNodes) {
    if (child.nodeType === NodeType.TEXT_NODE) {
      const t = normalizeText(child.rawText);
      if (t) parts.push(t);
    } else if (child.nodeType === NodeType.ELEMENT_NODE) {
      const el = child as HTMLElement;
      const tag = el.tagName?.toLowerCase() ?? "";
      if (tag === "p" || tag === "div" || tag === "li") {
        const t = normalizeText(getInlineText(el));
        if (t) parts.push(t);
      } else {
        const t = normalizeText(getInlineText(el));
        if (t) parts.push(t);
      }
    }
  }
  return parts.join(" ").trim();
}

export const DOCX_STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h5:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
  "p[style-name='Code'] => pre:fresh",
];

export async function parseDocxBuffer(buffer: Buffer): Promise<{
  blocks: DocBlock[];
  warnings: string[];
}> {
  const result = await mammoth.convertToHtml(
    { buffer },
    { styleMap: DOCX_STYLE_MAP },
  );
  return parseDocxHtml(result.value, result.messages);
}

export function parseDocxHtml(
  html: string,
  messages: Array<{ type: string; message: string }> = [],
): {
  blocks: DocBlock[];
  warnings: string[];
} {
  const warnings = messages
    .filter((m) => m.type === "warning")
    .map((m) => m.message)
    .slice(0, 10);

  const MAX_EXPANDED_HTML_CHARS = 15 * 1024 * 1024;
  if (html.length > MAX_EXPANDED_HTML_CHARS) {
    throw new Error("Expanded .docx content exceeds safe processing limit (15 MB).");
  }

  const root = parseHtml(html, { blockTextElements: { pre: true } });
  const blocks: DocBlock[] = [];
  let sectionIndex = 0;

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

  const walkList = (listEl: HTMLElement, ordered: boolean, depth: number) => {
    let idx = 1;
    for (const child of listEl.childNodes) {
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
      const item = child as HTMLElement;
      if (item.tagName?.toLowerCase() !== "li") continue;

      const textParts: string[] = [];
      const nestedLists: { el: HTMLElement; ordered: boolean }[] = [];

      for (const liChild of item.childNodes) {
        if (liChild.nodeType === NodeType.TEXT_NODE) {
          textParts.push(liChild.rawText);
        } else if (liChild.nodeType === NodeType.ELEMENT_NODE) {
          const el = liChild as HTMLElement;
          const tag = el.tagName?.toLowerCase() ?? "";
          if (tag === "ul") {
            nestedLists.push({ el, ordered: false });
          } else if (tag === "ol") {
            nestedLists.push({ el, ordered: true });
          } else {
            textParts.push(getInlineText(el));
          }
        }
      }

      const text = normalizeText(textParts.join(" "));
      if (text) {
        pushBlock({
          type: "list_item",
          text,
          ordered,
          listIndex: ordered ? idx : undefined,
          listDepth: Math.min(4, depth),
          rewritable: true,
        });
        idx += 1;
      }

      for (const nested of nestedLists) {
        walkList(nested.el, nested.ordered, depth + 1);
      }
    }
  };

  const walkNode = (node: Node) => {
    if (node.nodeType !== NodeType.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName?.toLowerCase() ?? "";

    const headingMatch = tag.match(/^h([1-6])$/);
    if (headingMatch) {
      const text = normalizeText(getInlineText(el));
      if (text) {
        pushBlock({
          type: "heading",
          level: Number.parseInt(headingMatch[1], 10),
          text,
          rewritable: false,
        });
      }
      return;
    }

    if (tag === "pre") {
      const raw = el.text.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").trimEnd();
      if (raw.trim()) {
        pushBlock({
          type: "code",
          text: raw,
          rewritable: false,
        });
      }
      return;
    }

    if (tag === "ul" || tag === "ol") {
      walkList(el, tag === "ol", 0);
      return;
    }

    if (tag === "table") {
      const rowEls = el.querySelectorAll("tr").filter((tr) => tr.closest("table") === el);
      const rows: string[][] = [];
      let hasHeaderRow = false;

      rowEls.forEach((tr, rowIdx) => {
        const cellEls = tr.childNodes.filter((c): c is HTMLElement => {
          if (c.nodeType !== NodeType.ELEMENT_NODE) return false;
          const ct = (c as HTMLElement).tagName?.toLowerCase();
          return ct === "td" || ct === "th";
        });
        if (cellEls.length === 0) return;
        if (
          rowIdx === 0 &&
          (tr.parentNode && (tr.parentNode as HTMLElement).tagName?.toLowerCase() === "thead"
            || cellEls.every((c) => c.tagName?.toLowerCase() === "th"))
        ) {
          hasHeaderRow = true;
        }
        rows.push(cellEls.map((c) => getCellText(c)));
      });

      if (rows.length > 0) {
        const maxCols = Math.max(...rows.map((r) => r.length));
        const normalizedRows = rows.map((r) => {
          const copy = [...r];
          while (copy.length < maxCols) copy.push("");
          return copy;
        });
        const startRow = hasHeaderRow ? 1 : 0;
        const hasProseCell = normalizedRows
          .slice(startRow)
          .some((r) => r.some((cell) => shouldRewriteTableCell(cell)));
        pushBlock({
          type: "table",
          rows: normalizedRows,
          hasHeaderRow,
          text: tableToText(normalizedRows),
          rewritable: hasProseCell,
        });
      }
      return;
    }

    if (tag === "p" || tag === "blockquote") {
      const text = normalizeText(getInlineText(el));
      if (text) {
        if (isImplicitDocxSection(text) && blocks.length > 0) {
          sectionIndex += 1;
        }
        pushBlock({
          type: "paragraph",
          text,
          rewritable: !isMetadataOrLabelParagraph(text),
        });
      }
      return;
    }

    // Container element (div, section, body, etc.)
    for (const child of el.childNodes) {
      walkNode(child);
    }
  };

  for (const child of root.childNodes) {
    walkNode(child);
  }

  return { blocks, warnings };
}
