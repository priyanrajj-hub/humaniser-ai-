import { NextResponse } from "next/server";
import { parseDocument } from "@/lib/parsing";
import { checkRateLimit, getClientIp, sanitizeErrorMessage } from "@/lib/security";
import { MAX_FILE_BYTES } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const rl = checkRateLimit({
    ip: getClientIp(req),
    bucket: "parse",
    maxRequests: 30,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many upload requests. Please wait before retrying." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number.parseInt(contentLengthHeader, 10);
    // Allow modest multipart envelope overhead above 100 MB (local/self-hosted API callers;
    // the browser UI parses files client-side to avoid Vercel's 4.5 MB serverless body limit).
    if (Number.isFinite(len) && len > MAX_FILE_BYTES + 256 * 1024) {
      return NextResponse.json(
        { error: "File exceeds the 100 MB upload limit." },
        { status: 413 },
      );
    }
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { error: "Missing file upload field." },
        { status: 400 },
      );
    }

    if (file.size === 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File exceeds the 100 MB upload limit." },
        { status: 413 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await parseDocument(buffer, file.name, file.type);
    return NextResponse.json(parsed, {
      headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Failed to parse document.") },
      { status: 400 },
    );
  }
}
