"use client";

import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import type { ProcessedBlock } from "@/lib/types";
import { exportBlocksToText } from "@/lib/export/text-export";

interface ExportBarProps {
  blocks: ProcessedBlock[];
  filename: string;
  originalDocxBytes?: ArrayBuffer | null;
}

function triggerBlobDownload(blob: Blob, downloadName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.style.display = "none";
  a.href = url;
  a.download = downloadName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  // Defer cleanup so Chromium/Edge finishes initiating the download stream before revoking the blob URL.
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 15_000);
}

function safeBaseName(filename: string): string {
  const stem = filename
    .replace(/\.[^.]+$/, "")
    .replace(/[\r\n"\\/:*?<>|]/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^[._]+/, "")
    .slice(0, 100);
  return stem || "document";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildPrintableHtml(blocks: ProcessedBlock[], title: string): string {
  const parts: string[] = [];
  let inList: "ul" | "ol" | null = null;
  const closeList = () => {
    if (inList) {
      parts.push(`</${inList}>`);
      inList = null;
    }
  };

  for (const b of blocks) {
    const text = b.rewrittenText ?? b.originalText ?? "";
    if (b.type === "list_item") {
      const tag = b.ordered ? "ol" : "ul";
      if (inList !== tag) {
        closeList();
        parts.push(`<${tag}>`);
        inList = tag;
      }
      parts.push(`<li>${escapeHtml(text)}</li>`);
      continue;
    }
    closeList();
    if (b.type === "heading") {
      const lvl = Math.min(6, Math.max(1, b.level ?? 2));
      parts.push(`<h${lvl}>${escapeHtml(text)}</h${lvl}>`);
    } else if (b.type === "code") {
      parts.push(`<pre><code>${escapeHtml(text)}</code></pre>`);
    } else if (b.type === "table") {
      const rows = b.rewrittenRows ?? b.originalRows ?? [];
      if (rows.length > 0) {
        const htmlRows = rows
          .map((r, rIdx) => {
            const cellTag = b.hasHeaderRow && rIdx === 0 ? "th" : "td";
            return `<tr>${r.map((c) => `<${cellTag}>${escapeHtml(c)}</${cellTag}>`).join("")}</tr>`;
          })
          .join("");
        parts.push(`<table>${htmlRows}</table>`);
      }
    } else if (text.trim()) {
      parts.push(`<p>${escapeHtml(text)}</p>`);
    }
  }
  closeList();

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { margin: 18mm; }
  body { font-family: Georgia, "Times New Roman", serif; color: #18181b; line-height: 1.55; max-width: 780px; margin: 0 auto; font-size: 11pt; }
  h1, h2, h3, h4, h5, h6 { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 1.2em 0 0.45em; line-height: 1.25; }
  p { margin: 0 0 0.8em; }
  ul, ol { margin: 0 0 0.8em; padding-left: 1.5em; }
  li { margin-bottom: 0.25em; }
  pre { background: #f4f4f5; border-left: 3px solid #d4d4d8; padding: 10px 12px; font-family: Consolas, monospace; font-size: 9pt; white-space: pre-wrap; word-break: break-word; }
  table { border-collapse: collapse; width: 100%; margin: 0.8em 0; font-size: 9.5pt; }
  th, td { border: 1px solid #d4d4d8; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f4; font-weight: 600; }
</style>
</head>
<body>${parts.join("\n")}</body>
</html>`;
}

export function ExportBar({ blocks, filename, originalDocxBytes }: ExportBarProps) {
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState<"docx" | "txt" | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const baseName = safeBaseName(filename);
  const isPdfSource = filename.toLowerCase().endsWith(".pdf");

  const handleSavePdf = () => {
    setError(null);
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (!win) {
      setError("Popup blocked. Allow popups briefly to open the Print / Save as PDF preview.");
      return;
    }
    win.document.open();
    win.document.write(buildPrintableHtml(blocks, `${baseName}-humanized`));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  };

  const handleCopy = async () => {
    setError(null);
    setSavedNotice(null);
    try {
      await navigator.clipboard.writeText(exportBlocksToText(blocks));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access was blocked by the browser.");
    }
  };

  const handleDownload = async (format: "docx" | "txt") => {
    setError(null);
    setSavedNotice(null);
    setExporting(format);
    const outName = `${baseName}-humanized.${format}`;

    try {
      if (format === "txt") {
        const content = exportBlocksToText(blocks);
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        triggerBlobDownload(blob, outName);
        setSavedNotice(`Saved ${outName}`);
      } else if (originalDocxBytes && originalDocxBytes.byteLength > 0) {
        // Patch the original .docx archive in place so all embedded images, logos,
        // signatures, code screenshots, fonts, tables, margins, and page breaks stay intact.
        const { patchDocxInPlaceBlob } = await import("@/lib/export/docx-patch");
        const { blob, patchedCount, skippedCount } = await patchDocxInPlaceBlob(originalDocxBytes, blocks);
        triggerBlobDownload(blob, outName);
        const skipNote = skippedCount > 0 ? `, ${skippedCount} complex paragraph${skippedCount === 1 ? "" : "s"} left intact` : "";
        setSavedNotice(`Saved ${outName} (${patchedCount} updated${skipNote}, layout & images preserved)`);
      } else {
        // Generate .docx directly in the browser (lazy-loaded): instant, works offline,
        // strips XML-illegal control characters, and bypasses Vercel's 4.5 MB payload cap.
        const { exportBlocksToDocxBlob } = await import("@/lib/export/docx-export");
        const blob = await exportBlocksToDocxBlob(blocks, baseName);
        triggerBlobDownload(blob, outName);
        setSavedNotice(`Saved ${outName}`);
      }
      setTimeout(() => setSavedNotice(null), 5000);
    } catch (err) {
      // Fallback to server route if browser docx generation hits an unexpected error
      try {
        const res = await fetch("/api/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ format, filename: outName, blocks }),
        });
        if (!res.ok) {
          const msg = await res.text().catch(() => "Export failed.");
          throw new Error(msg);
        }
        const blob = await res.blob();
        triggerBlobDownload(blob, outName);
        setSavedNotice(`Saved ${outName}`);
        setTimeout(() => setSavedNotice(null), 4000);
      } catch {
        setError(err instanceof Error ? err.message : "Export failed.");
      }
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy text"}
      </button>
      <button
        type="button"
        disabled={exporting !== null || blocks.length === 0}
        onClick={() => handleDownload("txt")}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {exporting === "txt" ? "Exporting..." : "Download .txt"}
      </button>
      <button
        type="button"
        disabled={blocks.length === 0}
        onClick={handleSavePdf}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        Save as PDF
      </button>
      <button
        type="button"
        disabled={exporting !== null || blocks.length === 0}
        onClick={() => handleDownload("docx")}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {exporting === "docx" ? "Building .docx..." : "Download .docx"}
      </button>
      {originalDocxBytes ? (
        <span className="text-[11px] text-ink-subtle">
          In-place .docx patch (preserves images &amp; layout)
        </span>
      ) : isPdfSource ? (
        <span className="text-[11px] text-ink-subtle">
          PDF source: rebuilt cleanly as .docx, .txt, or Print/Save as PDF
        </span>
      ) : null}
      {savedNotice && (
        <span aria-live="polite" className="text-xs font-medium text-accent">
          {savedNotice}
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-bad-ink">
          {error}
        </span>
      )}
    </div>
  );
}
