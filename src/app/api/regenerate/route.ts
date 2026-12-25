import { NextResponse } from "next/server";
import { z } from "zod";
import { createGeminiClient } from "@/lib/llm/gemini";
import { regenerateSingleBlock } from "@/lib/pipeline/orchestrator";
import type { ProcessedBlock } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const RegenerateSchema = z.object({
  block: z.object({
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
  }),
  tone: z.enum(["academic", "professional", "casual"]).default("academic"),
  writingSample: z.string().max(4000).optional(),
  previousContext: z.string().max(1000).optional(),
});

export async function POST(req: Request) {
  try {
    const raw = await req.json();
    const parsed = RegenerateSchema.parse(raw);
    const client = createGeminiClient();
    const updated = await regenerateSingleBlock({
      block: parsed.block as ProcessedBlock,
      tone: parsed.tone,
      writingSample: parsed.writingSample,
      previousContext: parsed.previousContext,
      client,
    });
    return NextResponse.json({ block: updated });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to regenerate paragraph.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
