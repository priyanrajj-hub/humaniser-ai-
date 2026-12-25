"use client";

import { MAX_FILE_BYTES, type ParsedDocument } from "@/lib/types";
import { validateFileMagicBytes } from "@/lib/security";
import { countDocumentWords } from "./serialize";
import { parsePlainText } from "./text-parser";
import { DOCX_STYLE_MAP, parseDocxHtml } from "./docx-parser";

function detectClientFormat(filename: string, mimeType?: string): "docx" | "pdf" | "txt" | "md" {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "docx") return "docx";
  if (ext === "pdf") return "pdf";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "txt") return "txt";

  if (mimeType) {
    if (mimeType.includes("wordprocessingml.document")) return "docx";
    if (mimeType === "application/pdf") return "pdf";
    if (mimeType === "text/markdown") return "md";
    if (mimeType === "text/plain") return "txt";
  }

  throw new Error(
    `Unsupported file type for "${filename}". Allowed formats: .docx, .pdf, .txt, .md.`,
  );
}

/**
 * Parses uploaded files directly in the browser so files up to 100 MB never hit
 * Vercel's 4.5 MB serverless request payload cap, and raw files/images never leave
 * the user's device.
 */
export async function parseFileInBrowser(file: File): Promise<ParsedDocument> {
  if (file.size === 0) {
    throw new Error("The uploaded file is empty.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("File exceeds the 100 MB upload limit.");
  }

  const format = detectClientFormat(file.name, file.type);
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  validateFileMagicBytes(bytes, format);

  let warnings: string[] = [];
  let pageCount: number | undefined;
  let blocks;

  if (format === "docx") {
    const mammothMod = await import("mammoth");
    const mammoth =
      "convertToHtml" in mammothMod
        ? mammothMod
        : (mammothMod as unknown as { default: typeof mammothMod }).default;
    const result = await mammoth.convertToHtml(
      { arrayBuffer },
      { styleMap: DOCX_STYLE_MAP },
    );
    const parsed = parseDocxHtml(result.value, result.messages);
    blocks = parsed.blocks;
    warnings = parsed.warnings;
  } else if (format === "pdf") {
    const { parsePdfBuffer } = await import("./pdf-parser");
    const parsed = await parsePdfBuffer(bytes);
    blocks = parsed.blocks;
    pageCount = parsed.pageCount;
    warnings = parsed.warnings;
  } else {
    const text = new TextDecoder("utf-8").decode(bytes);
    blocks = parsePlainText(text, format === "md");
  }

  const wordCount = countDocumentWords(blocks);
  const charCount = blocks.reduce((sum, b) => sum + b.text.length, 0);

  return {
    filename: file.name,
    format,
    blocks,
    wordCount,
    charCount,
    pageCount,
    warnings,
  };
}
