import { z } from "zod";
import { createGeminiClient } from "@/lib/llm/gemini";
import { runHumanizePipeline } from "@/lib/pipeline/orchestrator";
import { checkRateLimit, getClientIp, sanitizeErrorMessage } from "@/lib/security";
import type { DocBlock, PipelineProgressEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BLOCKS = 400;
const MAX_TOTAL_CHARS = 180_000;

const BlockSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(["heading", "paragraph", "list_item", "table", "code"]),
  text: z.string().max(40_000),
  level: z.number().int().min(1).max(6).optional(),
  ordered: z.boolean().optional(),
  listIndex: z.number().int().min(0).max(10_000).optional(),
  listDepth: z.number().int().min(0).max(4).optional(),
  rows: z.array(z.array(z.string().max(4_000)).max(40)).max(200).optional(),
  hasHeaderRow: z.boolean().optional(),
  language: z.string().max(40).optional(),
  sectionIndex: z.number().int().min(0).max(5_000),
  rewritable: z.boolean(),
});

const HumanizeRequestSchema = z.object({
  blocks: z.array(BlockSchema).min(1).max(MAX_BLOCKS),
  tone: z.enum(["academic", "professional", "casual"]).default("academic"),
  mode: z.enum(["standard", "deep_pivot", "reconstruct"]).default("standard"),
  writingSample: z.string().max(4_000).optional(),
});

export async function POST(req: Request) {
  const rl = checkRateLimit({
    ip: getClientIp(req),
    bucket: "humanize",
    maxRequests: 10,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return Response.json(
      { error: "Rate limit reached. Please wait a minute before starting another run." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: z.infer<typeof HumanizeRequestSchema>;
  try {
    const raw = await req.json();
    body = HumanizeRequestSchema.parse(raw);
  } catch (err) {
    return Response.json(
      { error: sanitizeErrorMessage(err, "Invalid request payload.") },
      { status: 400 },
    );
  }

  const totalChars = body.blocks.reduce((s, b) => s + b.text.length, 0);
  if (totalChars > MAX_TOTAL_CHARS) {
    return Response.json(
      { error: "Document text exceeds the safe processing cap (180,000 characters)." },
      { status: 413 },
    );
  }

  let client;
  try {
    client = createGeminiClient();
  } catch (err) {
    return Response.json(
      { error: sanitizeErrorMessage(err, "Gemini API is not configured.") },
      { status: 500 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: PipelineProgressEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        await runHumanizePipeline({
          blocks: body.blocks as DocBlock[],
          tone: body.tone,
          mode: body.mode,
          writingSample: body.writingSample,
          client,
          onEvent: send,
        });
      } catch (err) {
        send({
          type: "error",
          message: sanitizeErrorMessage(err, "Humanization failed."),
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
