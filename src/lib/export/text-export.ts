import type { ProcessedBlock } from "@/lib/types";

export function exportBlocksToText(blocks: ProcessedBlock[]): string {
  const sections: string[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : undefined;
    const text = block.rewrittenText ?? block.originalText;
    const rows = block.rewrittenRows ?? block.originalRows;

    if (block.type === "heading") {
      const hashes = "#".repeat(Math.min(6, Math.max(1, block.level ?? 2)));
      sections.push(`${hashes} ${text}`);
      continue;
    }

    if (block.type === "code") {
      const lang = block.language ?? "";
      sections.push(`\`\`\`${lang}\n${text}\n\`\`\``);
      continue;
    }

    if (block.type === "list_item") {
      const indent = "  ".repeat(block.listDepth ?? 0);
      const marker = block.ordered ? `${block.listIndex ?? 1}.` : "-";
      const line = `${indent}${marker} ${text}`;
      if (prev?.type === "list_item") {
        sections[sections.length - 1] += `\n${line}`;
      } else {
        sections.push(line);
      }
      continue;
    }

    if (block.type === "table" && rows && rows.length > 0) {
      const mdRows = rows.map((row) => `| ${row.join(" | ")} |`);
      if (block.hasHeaderRow) {
        const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
        mdRows.splice(1, 0, sep);
      }
      sections.push(mdRows.join("\n"));
      continue;
    }

    sections.push(text);
  }

  return sections.join("\n\n").trim() + "\n";
}

/**
 * Builds a plain-text Blob directly from per-block parts so exporting 100 MB+
 * documents never allocates a single giant joined JavaScript string.
 */
export function exportBlocksToTextBlob(blocks: ProcessedBlock[]): Blob {
  const parts: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : undefined;
    const text = block.rewrittenText ?? block.originalText;
    const rows = block.rewrittenRows ?? block.originalRows;

    const sep =
      i === 0 ? "" : block.type === "list_item" && prev?.type === "list_item" ? "\n" : "\n\n";

    if (block.type === "heading") {
      const hashes = "#".repeat(Math.min(6, Math.max(1, block.level ?? 2)));
      parts.push(`${sep}${hashes} ${text}`);
      continue;
    }
    if (block.type === "code") {
      const lang = block.language ?? "";
      parts.push(`${sep}\`\`\`${lang}\n${text}\n\`\`\``);
      continue;
    }
    if (block.type === "list_item") {
      const indent = "  ".repeat(block.listDepth ?? 0);
      const marker = block.ordered ? `${block.listIndex ?? 1}.` : "-";
      parts.push(`${sep}${indent}${marker} ${text}`);
      continue;
    }
    if (block.type === "table" && rows && rows.length > 0) {
      const mdRows = rows.map((row) => `| ${row.join(" | ")} |`);
      if (block.hasHeaderRow) {
        mdRows.splice(1, 0, `| ${rows[0].map(() => "---").join(" | ")} |`);
      }
      parts.push(`${sep}${mdRows.join("\n")}`);
      continue;
    }
    parts.push(`${sep}${text}`);
  }
  if (parts.length > 0) parts.push("\n");
  return new Blob(parts, { type: "text/plain;charset=utf-8" });
}
