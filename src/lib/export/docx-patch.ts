import JSZip from "jszip";
import type { ProcessedBlock } from "@/lib/types";

function normalizeText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function sanitizeXmlText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

function escapeXml(value: string): string {
  return sanitizeXmlText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Extracts visible text inside a <w:p> element while ignoring deleted/field-code text.
 */
function extractParagraphText(pXml: string): string {
  const parts: string[] = [];
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(pXml)) !== null) {
    if (typeof m[1] === "string") {
      parts.push(decodeXmlEntities(m[1]));
    } else {
      parts.push(" ");
    }
  }
  return normalizeText(parts.join(""));
}

/**
 * Replaces text runs inside a single <w:p> element while keeping <w:pPr>
 * (alignment, spacing, heading/list styles, borders, shading) and the first
 * text run's <w:rPr> (font, size, bold, italic, color).
 * Skips paragraphs containing drawings, embedded objects, hyperlinks, or Word fields
 * so images, signatures, code screenshots, links, and TOCs are never corrupted.
 */
function replaceParagraphRuns(pXml: string, nextText: string): string | null {
  if (
    /<w:(?:drawing|pict|object|fldChar|instrText|hyperlink|txbxContent)\b/.test(pXml)
  ) {
    return null;
  }

  const openMatch = pXml.match(/^<w:p(?:\s[^>]*)?>/);
  if (!openMatch || !pXml.endsWith("</w:p>")) return null;
  const openTag = openMatch[0];
  const inner = pXml.slice(openTag.length, -"</w:p>".length);

  const pPrMatch = inner.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
  const pPr = pPrMatch ? pPrMatch[0] : "";

  // Collect <w:t> runs with their <w:rPr> so mixed prefix+body formatting (e.g., bold
  // "Task 1: " followed by normal text) stays intact when the prefix is unchanged.
  const textRuns: { rPr: string; text: string }[] = [];
  const runRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  let rMatch: RegExpExecArray | null;
  while ((rMatch = runRe.exec(inner)) !== null) {
    if (!/<w:t\b/.test(rMatch[1])) continue;
    const styleMatch = rMatch[1].match(/<w:rPr\b[\s\S]*?<\/w:rPr>/);
    const rPr = styleMatch ? styleMatch[0] : "";
    const parts: string[] = [];
    const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(rMatch[1])) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    textRuns.push({ rPr, text: parts.join("") });
  }

  const firstRpr = textRuns[0]?.rPr ?? "";
  if (textRuns.length >= 2 && textRuns[0].text.length > 0 && textRuns[0].rPr !== textRuns[1].rPr) {
    const prefix = textRuns[0].text;
    const prefixTrim = prefix.trimEnd();
    if (nextText.startsWith(prefix)) {
      const rest = nextText.slice(prefix.length);
      const runs =
        `<w:r>${firstRpr}<w:t xml:space="preserve">${escapeXml(prefix)}</w:t></w:r>` +
        (rest
          ? `<w:r>${textRuns[1].rPr}<w:t xml:space="preserve">${escapeXml(rest)}</w:t></w:r>`
          : "");
      return `${openTag}${pPr}${runs}</w:p>`;
    }
    if (prefixTrim.length > 0 && nextText.startsWith(prefixTrim)) {
      const rest = nextText.slice(prefixTrim.length);
      const runs =
        `<w:r>${firstRpr}<w:t xml:space="preserve">${escapeXml(prefixTrim)}</w:t></w:r>` +
        (rest
          ? `<w:r>${textRuns[1].rPr}<w:t xml:space="preserve">${escapeXml(rest)}</w:t></w:r>`
          : "");
      return `${openTag}${pPr}${runs}</w:p>`;
    }
  }

  const newRun = `<w:r>${firstRpr}<w:t xml:space="preserve">${escapeXml(nextText)}</w:t></w:r>`;
  return `${openTag}${pPr}${newRun}</w:p>`;
}

/**
 * Finds top-level/table-cell <w:p> spans using a depth scanner so nested <w:p>
 * elements inside text boxes never produce broken slices.
 */
function patchDocumentXml(
  xml: string,
  replacements: Map<string, string[]>,
): { xml: string; patchedCount: number; skippedCount: number } {
  const tagRe = /<\/?w:p(?=[\s>\/])/g;
  let depth = 0;
  let startIdx = -1;
  let out = "";
  let cursor = 0;
  let patchedCount = 0;
  let skippedCount = 0;

  // Keep track of whether each <w:p> is self-closing (<w:p .../>)
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(xml)) !== null) {
    const idx = m.index;
    const isClosing = xml[idx + 1] === "/";
    if (!isClosing) {
      const gtIdx = xml.indexOf(">", idx);
      if (gtIdx === -1) break;
      const isSelfClosing = xml[gtIdx - 1] === "/";
      if (isSelfClosing) continue;
      if (depth === 0) {
        startIdx = idx;
      }
      depth += 1;
      tagRe.lastIndex = gtIdx + 1;
    } else {
      const gtIdx = xml.indexOf(">", idx);
      if (gtIdx === -1) break;
      depth = Math.max(0, depth - 1);
      if (depth === 0 && startIdx !== -1) {
        const endIdx = gtIdx + 1;
        const pXml = xml.slice(startIdx, endIdx);

        // If this <w:p> contains a nested <w:p> (e.g. inside a textbox), leave container intact
        const hasNestedP = /<w:p[\s>]/.test(pXml.slice(1));
        if (!hasNestedP) {
          const pText = extractParagraphText(pXml);
          const queue = pText ? replacements.get(pText) : undefined;
          if (queue && queue.length > 0) {
            const candidate = queue[0];
            const patched = replaceParagraphRuns(pXml, candidate);
            if (patched) {
              queue.shift();
              out += xml.slice(cursor, startIdx) + patched;
              cursor = endIdx;
              patchedCount += 1;
            } else {
              skippedCount += 1;
            }
          }
        }
        startIdx = -1;
      }
      tagRe.lastIndex = gtIdx + 1;
    }
  }

  out += xml.slice(cursor);
  return { xml: out, patchedCount, skippedCount };
}

function buildReplacementQueues(blocks: ProcessedBlock[]): Map<string, string[]> {
  const queues = new Map<string, string[]>();
  const push = (orig: string, next: string) => {
    const o = normalizeText(orig);
    const n = normalizeText(next);
    if (!o || o === n) return;
    const q = queues.get(o) ?? [];
    q.push(next.trim());
    queues.set(o, q);
  };

  for (const b of blocks) {
    if (b.type === "table") {
      if (b.originalRows && b.rewrittenRows) {
        for (let r = 0; r < b.originalRows.length; r++) {
          const oRow = b.originalRows[r];
          const nRow = b.rewrittenRows[r];
          if (!nRow) continue;
          for (let c = 0; c < oRow.length; c++) {
            if (typeof nRow[c] === "string") push(oRow[c], nRow[c]);
          }
        }
      }
      continue;
    }
    push(b.originalText, b.rewrittenText);
  }

  return queues;
}

/**
 * Patches an uploaded .docx archive in place, preserving all embedded media images,
 * logos, signatures, code screenshots, fonts, tables, margins, headers, footers,
 * and page breaks byte-for-byte.
 */
export async function patchDocxInPlace(
  originalBytes: ArrayBuffer | Uint8Array | Buffer,
  blocks: ProcessedBlock[],
): Promise<{
  bytes: Uint8Array;
  patchedCount: number;
  skippedCount: number;
}> {
  const zip = await JSZip.loadAsync(originalBytes);
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("Original .docx archive is missing word/document.xml.");
  }

  const originalXml = await docFile.async("string");
  const replacements = buildReplacementQueues(blocks);
  const { xml: nextXml, patchedCount, skippedCount } = patchDocumentXml(
    originalXml,
    replacements,
  );

  zip.file("word/document.xml", nextXml);
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { bytes, patchedCount, skippedCount };
}

export async function patchDocxInPlaceBlob(
  originalBytes: ArrayBuffer | Uint8Array,
  blocks: ProcessedBlock[],
): Promise<{
  blob: Blob;
  patchedCount: number;
  skippedCount: number;
}> {
  const { bytes, patchedCount, skippedCount } = await patchDocxInPlace(
    originalBytes,
    blocks,
  );
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  return { blob, patchedCount, skippedCount };
}
