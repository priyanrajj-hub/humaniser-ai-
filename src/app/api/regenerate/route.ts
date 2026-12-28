import { NextResponse } from "next/server";
import { z } from "zod";
import { extractByokOptions } from "@/lib/llm/byok";
import { createGeminiClient } from "@/lib/llm/gemini";
import { regenerateSingleBlock } from "@/lib/pipeline/orchestrator";
import { checkRateLimit, getClientIp, sanitizeErrorMessage } from "@/lib/security";
import type { ProcessedBlock } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const RegenerateSchema = z.object({
  block: z.object({
    id: z.string().min(1).max(64),
    type: z.enum(["heading", "paragraph", "list_item", "table", "code"]),
    text: z.string().max(20_000),
    level: z.number().int().min(1).max(6).optional(),
    ordered: z.boolean().optional(),
    listIndex: z.number().int().min(0).max(10_000).optional(),
    listDepth: z.number().int().min(0).max(4).optional(),
    rows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
    hasHeaderRow: z.boolean().optional(),
    language: z.string().max(40).optional(),
    sectionIndex: z.number().int().min(0).max(5_000),
    rewritable: z.boolean(),
    originalText: z.string().max(20_000),
    originalRows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
    rewrittenText: z.string().max(20_000),
    rewrittenRows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
    status: z.enum(["pending", "ok", "retried", "flagged_original", "locked", "edited"]),
    attempts: z.number().int().min(0).max(20),
  }),
  tone: z.enum(["academic", "professional", "casual"]).default("academic"),
  mode: z.enum(["standard", "deep_pivot", "reconstruct"]).default("standard"),
  writingSample: z.string().max(4_000).optional(),
  previousContext: z.string().max(1_000).optional(),
});

export async function POST(req: Request) {
  const rl = checkRateLimit({
    ip: getClientIp(req),
    bucket: "regenerate",
    maxRequests: 25,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait before regenerating again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let parsed: z.infer<typeof RegenerateSchema>;
  try {
    const raw = await req.json();
    parsed = RegenerateSchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Invalid request payload.") },
      { status: 400 },
    );
  }

  const byok = extractByokOptions(req);
  if (byok.validationError) {
    return NextResponse.json({ error: byok.validationError }, { status: 400 });
  }

  try {
    const client = createGeminiClient({
      ...(byok.apiKeys ? { apiKeys: byok.apiKeys } : {}),
      ...(byok.crossFamilyProvider !== undefined
        ? { crossFamilyProvider: byok.crossFamilyProvider }
        : {}),
      ...(byok.preferCrossFamilyAlways ? { preferCrossFamilyAlways: true } : {}),
    });
    const updated = await regenerateSingleBlock({
      block: parsed.block as ProcessedBlock,
      tone: parsed.tone,
      mode: parsed.mode,
      writingSample: parsed.writingSample,
      previousContext: parsed.previousContext,
      client,
    });
    return NextResponse.json(
      { block: updated },
      { headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Failed to regenerate paragraph.") },
      { status: 500 },
    );
  }
}
