import { NextResponse } from "next/server";
import { z } from "zod";
import { extractByokOptions } from "@/lib/llm/byok";
import { createGeminiClient } from "@/lib/llm/gemini";
import { runChunkWithRetries } from "@/lib/pipeline/orchestrator";
import { checkRateLimit, getClientIp, sanitizeErrorMessage } from "@/lib/security";
import type { RewriteUnit } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const UnitSchema = z.object({
  key: z.string().min(1).max(100),
  blockId: z.string().min(1).max(64),
  rowIndex: z.number().int().min(0).max(500).optional(),
  colIndex: z.number().int().min(0).max(60).optional(),
  text: z.string().min(1).max(20_000),
});

const ChunkRequestSchema = z.object({
  units: z.array(UnitSchema).min(1).max(120),
  tone: z.enum(["academic", "professional", "casual"]).default("academic"),
  mode: z.enum(["standard", "deep_pivot", "reconstruct"]).default("standard"),
  writingSample: z.string().max(4_000).optional(),
  previousContext: z.string().max(1_000).optional(),
});

export async function POST(req: Request) {
  const rl = checkRateLimit({
    ip: getClientIp(req),
    bucket: "humanize-chunk",
    maxRequests: 60,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait briefly and retry." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: z.infer<typeof ChunkRequestSchema>;
  try {
    const raw = await req.json();
    body = ChunkRequestSchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Invalid chunk request payload.") },
      { status: 400 },
    );
  }

  const totalChars = body.units.reduce((s, u) => s + u.text.length, 0);
  if (totalChars > 40_000) {
    return NextResponse.json(
      { error: "Chunk text exceeds safe single-request limit (40,000 characters)." },
      { status: 413 },
    );
  }

  const byok = extractByokOptions(req);
  if (byok.validationError) {
    return NextResponse.json({ error: byok.validationError }, { status: 400 });
  }

  let client;
  try {
    client = createGeminiClient({
      ...(byok.apiKeys ? { apiKeys: byok.apiKeys } : {}),
      ...(byok.crossFamilyProvider !== undefined
        ? { crossFamilyProvider: byok.crossFamilyProvider }
        : {}),
      ...(byok.preferCrossFamilyAlways ? { preferCrossFamilyAlways: true } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Gemini API is not configured.") },
      { status: 500 },
    );
  }

  try {
    const outcome = await runChunkWithRetries({
      client,
      units: body.units as RewriteUnit[],
      tone: body.tone,
      mode: body.mode,
      writingSample: body.writingSample,
      previousContext: body.previousContext,
    });

    const restoredByKey: Record<string, string> = {};
    for (const [k, v] of outcome.restoredByKey.entries()) {
      restoredByKey[k] = v;
    }

    return NextResponse.json(
      {
        status: outcome.status,
        attempts: outcome.attempts,
        restoredByKey,
        lockedCount: outcome.lockedCount,
        verification: outcome.verification,
        styleWarnings: outcome.styleWarnings,
        flagReason: outcome.flagReason,
      },
      { headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Chunk rewrite failed.") },
      { status: 500 },
    );
  }
}
