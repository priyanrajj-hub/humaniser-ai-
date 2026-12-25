import { NextResponse } from "next/server";
import { getDetectorStatus } from "@/lib/detectors";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(getDetectorStatus(), {
    headers: { "Cache-Control": "no-store" },
  });
}
