import { z } from "zod";
import { createGeminiClient } from "@/lib/llm/gemini";
import { runHumanizePipeline } from "@/lib/pipeline/orchestrator";
import type { DocBlock, PipelineProgressEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const BlockSchema = z.object({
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
});

const HumanizeRequestSchema = z.object({
  blocks: z.array(BlockSchema).min(1),
  tone: z.enum(["academic", "professional", "casual"]).default("academic"),
  writingSample: z.string().max(4000).optional(),
});

export async function POST(req: Request) {
  let body: z.infer<typeof HumanizeRequestSchema>;
  try {
    const raw = await req.json();
    body = HumanizeRequestSchema.parse(raw);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid request payload." },
      { status: 400 },
    );
  }

  let client;
  try {
    client = createGeminiClient();
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Gemini API is not configured." },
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
          writingSample: body.writingSample,
          client,
          onEvent: send,
        });
      } catch (err) {
        send({
          type: "error",
          message: err instanceof Error ? err.message : "Humanization failed.",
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
      "X-Accel-Buffering": "no",
    },
  });
}
