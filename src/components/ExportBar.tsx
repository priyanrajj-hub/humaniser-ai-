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

export function ExportBar({ blocks, filename, originalDocxBytes }: ExportBarProps) {
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState<"docx" | "txt" | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const baseName = safeBaseName(filename);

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
        disabled={exporting !== null || blocks.length === 0}
        onClick={() => handleDownload("docx")}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {exporting === "docx" ? "Building .docx..." : "Download .docx"}
      </button>
      {originalDocxBytes && (
        <span className="text-[11px] text-ink-subtle">
          In-place .docx patch (preserves images &amp; layout)
        </span>
      )}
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
