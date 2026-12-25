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
