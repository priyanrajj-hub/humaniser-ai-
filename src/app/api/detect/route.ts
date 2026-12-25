import { NextResponse } from "next/server";
import { z } from "zod";
import { runDetectorCheck } from "@/lib/detectors";
import { checkRateLimit, getClientIp, sanitizeErrorMessage } from "@/lib/security";

export const runtime = "nodejs";

const DetectSchema = z.object({
  provider: z.enum(["gptzero", "sapling"]),
  text: z.string().max(100_000),
});

export async function POST(req: Request) {
  const rl = checkRateLimit({
    ip: getClientIp(req),
    bucket: "detect",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait before checking again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  try {
    const raw = await req.json();
    const parsed = DetectSchema.parse(raw);
    const result = await runDetectorCheck(parsed.provider, parsed.text);
    return NextResponse.json(result, {
      headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Invalid detector request.") },
      { status: 400 },
    );
  }
}
