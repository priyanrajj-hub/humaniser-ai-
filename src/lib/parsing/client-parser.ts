"use client";

import { MAX_FILE_BYTES, type ParsedDocument } from "@/lib/types";
import { validateFileMagicBytes } from "@/lib/security";
import { countDocumentWords } from "./serialize";
import { parsePlainText, parsePlainTextFromLines } from "./text-parser";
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
 * Streams large .txt / .md files in 4 MB slices so 100 MB–500 MB uploads do not
 * spike memory with a single giant ArrayBuffer + decoded UTF-8 string copy.
 */
async function readLargeTextStream(file: File): Promise<string[]> {
  const CHUNK_BYTES = 4 * 1024 * 1024;
  const decoder = new TextDecoder("utf-8");
  const lines: string[] = [];
  let carry = "";
  let offset = 0;

  while (offset < file.size) {
    const slice = file.slice(offset, offset + CHUNK_BYTES);
    const buf = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (offset === 0) {
      validateFileMagicBytes(bytes, "txt");
    }
    const text = carry + decoder.decode(bytes, { stream: offset + CHUNK_BYTES < file.size });
    const parts = text.split(/\r?\n/);
    carry = parts.pop() ?? "";
    for (const ln of parts) lines.push(ln);
    offset += CHUNK_BYTES;
  }
  if (carry) lines.push(carry);
  return lines;
}

/**
 * Parses uploaded files directly in the browser so files up to 500 MB never hit
 * Vercel's 4.5 MB serverless request payload cap, and raw files/images never leave
 * the user's device. Pass existingBuffer for .docx to avoid reading the file twice.
 */
export async function parseFileInBrowser(
  file: File,
  existingBuffer?: ArrayBuffer | null,
): Promise<ParsedDocument> {
  if (file.size === 0) {
    throw new Error("The uploaded file is empty.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("File exceeds the 500 MB upload limit.");
  }

  const format = detectClientFormat(file.name, file.type);

  let warnings: string[] = [];
  let pageCount: number | undefined;
  let blocks;

  if (format === "txt" || format === "md") {
    if (file.size > 16 * 1024 * 1024) {
      const streamedLines = await readLargeTextStream(file);
      blocks = parsePlainTextFromLines(streamedLines, format === "md");
      warnings.push(
        `Large file (${(file.size / (1024 * 1024)).toFixed(1)} MB) parsed in 4 MB streaming slices (up to 500 MB supported).`,
      );
    } else {
      const bytes = new Uint8Array(existingBuffer ?? (await file.arrayBuffer()));
      validateFileMagicBytes(bytes, format);
      const text = new TextDecoder("utf-8").decode(bytes);
      blocks = parsePlainText(text, format === "md");
    }
  } else {
    const arrayBuffer = existingBuffer ?? (await file.arrayBuffer());
    const bytes = new Uint8Array(arrayBuffer);
    validateFileMagicBytes(bytes, format);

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
    } else {
      const { parsePdfBuffer } = await import("./pdf-parser");
      const parsed = await parsePdfBuffer(bytes);
      blocks = parsed.blocks;
      pageCount = parsed.pageCount;
      warnings = parsed.warnings;
    }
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
