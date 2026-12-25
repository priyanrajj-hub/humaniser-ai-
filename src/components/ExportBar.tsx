"use client";

import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import type { ProcessedBlock } from "@/lib/types";
import { exportBlocksToText } from "@/lib/export/text-export";

interface ExportBarProps {
  blocks: ProcessedBlock[];
  filename: string;
}

export function ExportBar({ blocks, filename }: ExportBarProps) {
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState<"docx" | "txt" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const baseName = filename.replace(/\.[^.]+$/, "") || "document";

  const handleCopy = async () => {
    setError(null);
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
    setExporting(format);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          filename: `${baseName}-humanized.${format}`,
          blocks,
        }),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "Export failed.");
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${baseName}-humanized.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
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
        disabled={exporting !== null}
        onClick={() => handleDownload("txt")}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {exporting === "txt" ? "Exporting..." : "Download .txt"}
      </button>
      <button
        type="button"
        disabled={exporting !== null}
        onClick={() => handleDownload("docx")}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {exporting === "docx" ? "Building .docx..." : "Download .docx"}
      </button>
      {error && <span className="text-xs text-bad-ink">{error}</span>}
    </div>
  );
}
