import { MAX_FILE_BYTES, type ParsedDocument } from "@/lib/types";
import { validateFileMagicBytes } from "@/lib/security";
import { parseDocxBuffer } from "./docx-parser";
import { parsePdfBuffer } from "./pdf-parser";
import { countDocumentWords } from "./serialize";
import { parsePlainText } from "./text-parser";

function detectFormat(filename: string, mimeType?: string): "docx" | "pdf" | "txt" | "md" {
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

export async function parseDocument(
  buffer: Buffer,
  filename: string,
  mimeType?: string,
): Promise<ParsedDocument> {
  if (buffer.byteLength === 0) {
    throw new Error("The uploaded file is empty.");
  }
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error("File exceeds the 100 MB upload limit.");
  }

  const format = detectFormat(filename, mimeType);
  validateFileMagicBytes(buffer, format);
  let warnings: string[] = [];
  let pageCount: number | undefined;
  let blocks;

  if (format === "docx") {
    const res = await parseDocxBuffer(buffer);
    blocks = res.blocks;
    warnings = res.warnings;
  } else if (format === "pdf") {
    const res = await parsePdfBuffer(buffer);
    blocks = res.blocks;
    pageCount = res.pageCount;
    warnings = res.warnings;
  } else {
    const text = buffer.toString("utf8");
    blocks = parsePlainText(text, format === "md");
  }

  const wordCount = countDocumentWords(blocks);
  const charCount = blocks.reduce((sum, b) => sum + b.text.length, 0);

  return {
    filename,
    format,
    blocks,
    wordCount,
    charCount,
    pageCount,
    warnings,
  };
}
