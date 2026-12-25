import { NextResponse } from "next/server";
import { z } from "zod";
import { exportBlocksToDocxBuffer } from "@/lib/export/docx-export";
import { exportBlocksToText } from "@/lib/export/text-export";
import type { ProcessedBlock } from "@/lib/types";

export const runtime = "nodejs";

const ExportBlockSchema = z.object({
  id: z.string(),
  type: z.enum(["heading", "paragraph", "list_item", "table", "code"]),
  text: z.string(),
  level: z.number().int().min(1).max(6).optional(),
  ordered: z.boolean().optional(),
  listIndex: z.number().int().optional(),
  listDepth: z.number().int().min(0).max(4).optional(),
  rows: z.array(z.array(z.string())).optional(),
  hasHeaderRow: z.boolean().optional(),
  language: z.string().optional(),
  sectionIndex: z.number().int().min(0),
  rewritable: z.boolean(),
  originalText: z.string(),
  originalRows: z.array(z.array(z.string())).optional(),
  rewrittenText: z.string(),
  rewrittenRows: z.array(z.array(z.string())).optional(),
  status: z.enum(["pending", "ok", "retried", "flagged_original", "locked", "edited"]),
  attempts: z.number().int().min(0),
});

const ExportSchema = z.object({
  format: z.enum(["docx", "txt"]),
  filename: z.string().max(180).optional(),
  blocks: z.array(ExportBlockSchema).min(1),
});

function safeFilename(raw: string | undefined, ext: "docx" | "txt"): string {
  const base = (raw ?? `humanized.${ext}`).replace(/[^A-Za-z0-9._-]/g, "_");
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export async function POST(req: Request) {
  try {
    const raw = await req.json();
    const parsed = ExportSchema.parse(raw);
    const blocks = parsed.blocks as ProcessedBlock[];
    const filename = safeFilename(parsed.filename, parsed.format);

    if (parsed.format === "txt") {
      const content = exportBlocksToText(blocks);
      return new Response(content, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const buffer = await exportBlocksToDocxBuffer(blocks, filename.replace(/\.docx$/i, ""));
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Export failed." },
      { status: 400 },
    );
  }
}
