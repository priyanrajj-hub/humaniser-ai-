import type { DocBlock, RewriteUnit } from "@/lib/types";
import { shouldRewriteTableCell } from "./text-parser";

export function blocksToPlainText(blocks: DocBlock[], useRewritten = false): string {
  const parts: string[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : undefined;

    if (block.type === "heading") {
      const prefix = "#".repeat(Math.min(6, Math.max(1, block.level ?? 2)));
      parts.push(`${prefix} ${block.text}`);
      continue;
    }

    if (block.type === "code") {
      const lang = block.language ?? "";
      parts.push(`\`\`\`${lang}\n${block.text}\n\`\`\``);
      continue;
    }

    if (block.type === "list_item") {
      const indent = "  ".repeat(block.listDepth ?? 0);
      const marker = block.ordered ? `${block.listIndex ?? 1}.` : "-";
      const line = `${indent}${marker} ${block.text}`;
      if (prev?.type === "list_item") {
        parts[parts.length - 1] += `\n${line}`;
      } else {
        parts.push(line);
      }
      continue;
    }

    if (block.type === "table" && block.rows && block.rows.length > 0) {
      const mdRows = block.rows.map((row) => `| ${row.join(" | ")} |`);
      if (block.hasHeaderRow && block.rows.length >= 1) {
        const sep = `| ${block.rows[0].map(() => "---").join(" | ")} |`;
        mdRows.splice(1, 0, sep);
      }
      parts.push(mdRows.join("\n"));
      continue;
    }

    void useRewritten;
    parts.push(block.text);
  }

  return parts.join("\n\n").trim();
}

export function extractRewriteUnits(blocks: DocBlock[]): RewriteUnit[] {
  const units: RewriteUnit[] = [];

  for (const block of blocks) {
    if (!block.rewritable) continue;

    if (block.type === "paragraph" || block.type === "list_item") {
      if (block.text.trim()) {
        units.push({
          key: block.id,
          blockId: block.id,
          text: block.text,
        });
      }
      continue;
    }

    if (block.type === "table" && block.rows) {
      const startRow = block.hasHeaderRow ? 1 : 0;
      // Match server UnitSchema bounds (rowIndex <= 500, colIndex <= 60)
      const maxRow = Math.min(block.rows.length, 501);
      for (let r = startRow; r < maxRow; r++) {
        const maxCol = Math.min(block.rows[r].length, 61);
        for (let c = 0; c < maxCol; c++) {
          const cell = block.rows[r][c];
          if (shouldRewriteTableCell(cell)) {
            units.push({
              key: `${block.id}:r${r}:c${c}`,
              blockId: block.id,
              rowIndex: r,
              colIndex: c,
              text: cell,
            });
          }
        }
      }
    }
  }

  return units;
}

export function countDocumentWords(blocks: DocBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (block.type === "table" && block.rows) {
      for (const row of block.rows) {
        for (const cell of row) {
          const words = cell.trim().split(/\s+/).filter(Boolean);
          total += words.length;
        }
      }
      continue;
    }
    const words = block.text.trim().split(/\s+/).filter(Boolean);
    total += words.length;
  }
  return total;
}
