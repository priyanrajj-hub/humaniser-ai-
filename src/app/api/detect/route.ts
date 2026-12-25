import { NextResponse } from "next/server";
import { z } from "zod";
import { runDetectorCheck } from "@/lib/detectors";

export const runtime = "nodejs";

const DetectSchema = z.object({
  provider: z.enum(["gptzero", "sapling"]),
  text: z.string().max(200000),
});

export async function POST(req: Request) {
  try {
    const raw = await req.json();
    const parsed = DetectSchema.parse(raw);
    const result = await runDetectorCheck(parsed.provider, parsed.text);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Invalid detector request.",
      },
      { status: 400 },
    );
  }
}
