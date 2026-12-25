import { NextResponse } from "next/server";
import { z } from "zod";
import { exportBlocksToDocxBuffer } from "@/lib/export/docx-export";
import { exportBlocksToText } from "@/lib/export/text-export";
import { safeDownloadFilename, sanitizeErrorMessage } from "@/lib/security";
import type { ProcessedBlock } from "@/lib/types";

export const runtime = "nodejs";

const ExportBlockSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(["heading", "paragraph", "list_item", "table", "code"]),
  text: z.string().max(50_000),
  level: z.number().int().min(1).max(6).optional(),
  ordered: z.boolean().optional(),
  listIndex: z.number().int().min(0).max(10_000).optional(),
  listDepth: z.number().int().min(0).max(4).optional(),
  rows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
  hasHeaderRow: z.boolean().optional(),
  language: z.string().max(40).optional(),
  sectionIndex: z.number().int().min(0).max(5_000),
  rewritable: z.boolean(),
  originalText: z.string().max(50_000),
  originalRows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
  rewrittenText: z.string().max(50_000),
  rewrittenRows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
  status: z.enum(["pending", "ok", "retried", "flagged_original", "locked", "edited"]),
  attempts: z.number().int().min(0).max(20),
});

const ExportSchema = z.object({
  format: z.enum(["docx", "txt"]),
  filename: z.string().max(180).optional(),
  blocks: z.array(ExportBlockSchema).min(1).max(2000),
});

export async function POST(req: Request) {
  try {
    const raw = await req.json();
    const parsed = ExportSchema.parse(raw);
    const blocks = parsed.blocks as ProcessedBlock[];
    const filename = safeDownloadFilename(parsed.filename, parsed.format);

    if (parsed.format === "txt") {
      const content = exportBlocksToText(blocks);
      return new Response(content, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "X-Content-Type-Options": "nosniff",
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
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Export failed.") },
      { status: 400 },
    );
  }
}
