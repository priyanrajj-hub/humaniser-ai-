"use client";

import { useState } from "react";
import { AlertTriangle, Check, Edit3, Lock, RotateCcw, X } from "lucide-react";
import { computeWordDiff } from "@/lib/diff";
import type { BlockStatus, ProcessedBlock } from "@/lib/types";

interface SideBySideDiffProps {
  blocks: ProcessedBlock[];
  showDiffHighlights: boolean;
  regeneratingBlockId: string | null;
  isPipelineRunning: boolean;
  onSaveEdit: (blockId: string, newText: string) => void;
  onRegenerateBlock: (blockId: string) => void;
  onRevertBlock: (blockId: string) => void;
}

const STATUS_BADGES: Record<
  BlockStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className: "border-line bg-surface-muted text-ink-subtle",
  },
  locked: {
    label: "Locked",
    className: "border-line bg-surface-muted text-ink-muted",
  },
  ok: {
    label: "Verified",
    className: "border-[#b8d8cb] bg-[#eaf5f0] text-[#174e3b]",
  },
  retried: {
    label: "Verified (retried)",
    className: "border-warn-border bg-warn-bg text-warn-ink",
  },
  flagged_original: {
    label: "Flagged · kept original",
    className: "border-bad-border bg-bad-bg text-bad-ink",
  },
  edited: {
    label: "Edited",
    className: "border-line-strong bg-surface-muted text-ink",
  },
};

function BlockTypeLabel({ block }: { block: ProcessedBlock }) {
  if (block.type === "heading") {
    return <span>H{block.level ?? 2}</span>;
  }
  if (block.type === "list_item") {
    return <span>{block.ordered ? "Ordered item" : "Bullet item"}</span>;
  }
  if (block.type === "table") {
    return <span>Table</span>;
  }
  if (block.type === "code") {
    return <span>Code{block.language ? ` · ${block.language}` : ""}</span>;
  }
  return <span>Paragraph</span>;
}

function TableGrid({
  rows,
  hasHeaderRow,
}: {
  rows: string[][];
  hasHeaderRow?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <tbody>
          {rows.map((row, rIdx) => {
            const isHeader = Boolean(hasHeaderRow && rIdx === 0);
            return (
              <tr key={rIdx} className={isHeader ? "bg-surface-muted font-medium" : ""}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="border border-line px-2.5 py-1.5 align-top text-ink [overflow-wrap:anywhere]"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function SideBySideDiff({
  blocks,
  showDiffHighlights,
  regeneratingBlockId,
  isPipelineRunning,
  onSaveEdit,
  onRegenerateBlock,
  onRevertBlock,
}: SideBySideDiffProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [page, setPage] = useState(0);

  // Paginate large documents so 100 MB / multi-million-word files never freeze the DOM.
  const PAGE_SIZE = 40;
  const totalPages = Math.max(1, Math.ceil(blocks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageStart = safePage * PAGE_SIZE;
  const visibleBlocks = blocks.slice(pageStart, pageStart + PAGE_SIZE);

  const startEdit = (block: ProcessedBlock) => {
    setEditingId(block.id);
    setDraftText(block.rewrittenText);
  };

  const commitEdit = (blockId: string) => {
    if (draftText.trim()) {
      onSaveEdit(blockId, draftText.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      {/* Column Header */}
      <div className="hidden grid-cols-2 border-b border-line bg-surface-muted text-xs font-medium uppercase tracking-wide text-ink-muted md:grid">
        <div className="border-r border-line px-4 py-2.5">Original</div>
        <div className="px-4 py-2.5">Rewrite</div>
      </div>

      <div className="divide-y divide-line">
        {visibleBlocks.map((block) => {
          const badge = STATUS_BADGES[block.status];
          const isEditing = editingId === block.id;
          const isRegenerating = regeneratingBlockId === block.id;
          const canEditOrRegen =
            block.rewritable && block.type !== "table" && !isPipelineRunning;
          const hasChanges = block.originalText !== block.rewrittenText;

          const segments =
            showDiffHighlights &&
            block.type !== "table" &&
            block.type !== "code" &&
            hasChanges
              ? computeWordDiff(block.originalText, block.rewrittenText)
              : null;

          return (
            <div key={block.id} className="group">
              {/* Row meta bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 bg-paper/60 px-4 py-1.5 text-[11px]">
                <div className="flex items-center gap-2 text-ink-subtle">
                  <span className="font-mono uppercase tracking-wider">
                    <BlockTypeLabel block={block} />
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium ${badge.className}`}
                  >
                    {block.status === "locked" && <Lock className="h-2.5 w-2.5" />}
                    {block.status === "flagged_original" && (
                      <AlertTriangle className="h-2.5 w-2.5" />
                    )}
                    {badge.label}
                  </span>
                  {block.attempts > 1 && (
                    <span className="text-ink-subtle">
                      {block.attempts} attempts
                    </span>
                  )}
                </div>

                {canEditOrRegen && !isEditing && (
                  <div className="flex items-center gap-1">
                    {hasChanges && (
                      <button
                        type="button"
                        onClick={() => onRevertBlock(block.id)}
                        disabled={isRegenerating}
                        title="Revert to original text"
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-40"
                      >
                        Revert
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEdit(block)}
                      disabled={isRegenerating}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-40"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onRegenerateBlock(block.id)}
                      disabled={isRegenerating}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-accent transition-colors hover:bg-accent-soft disabled:opacity-40"
                    >
                      <RotateCcw
                        className={`h-3 w-3 ${isRegenerating ? "animate-spin" : ""}`}
                      />
                      {isRegenerating ? "Regenerating..." : "Regenerate"}
                    </button>
                  </div>
                )}
              </div>

              {/* Content Columns */}
              <div className="grid grid-cols-1 md:grid-cols-2">
                {/* Original */}
                <div className="min-w-0 border-b border-line px-4 py-3 text-sm leading-relaxed text-ink-muted [overflow-wrap:anywhere] md:border-b-0 md:border-r">
                  {block.type === "table" && block.originalRows ? (
                    <TableGrid
                      rows={block.originalRows}
                      hasHeaderRow={block.hasHeaderRow}
                    />
                  ) : block.type === "code" ? (
                    <pre className="overflow-x-auto rounded border border-line bg-paper p-3 font-mono text-xs text-ink">
                      {block.originalText}
                    </pre>
                  ) : block.type === "heading" ? (
                    <p
                      className={`font-serif font-medium text-ink ${
                        (block.level ?? 2) === 1
                          ? "text-xl"
                          : (block.level ?? 2) === 2
                            ? "text-lg"
                            : "text-base"
                      }`}
                    >
                      {block.originalText}
                    </p>
                  ) : segments ? (
                    <p className={block.type === "list_item" ? "pl-3" : ""}>
                      {block.type === "list_item" && (
                        <span className="mr-1.5 font-mono text-xs text-ink-subtle">
                          {block.ordered ? `${block.listIndex ?? 1}.` : "•"}
                        </span>
                      )}
                      {segments.map((seg, idx) =>
                        seg.added ? null : seg.removed ? (
                          <span
                            key={idx}
                            className="rounded-xs bg-diff-del px-0.5 text-diff-del-ink line-through decoration-diff-del-ink/50"
                          >
                            {seg.value}
                          </span>
                        ) : (
                          <span key={idx}>{seg.value}</span>
                        ),
                      )}
                    </p>
                  ) : (
                    <p className={block.type === "list_item" ? "pl-3" : ""}>
                      {block.type === "list_item" && (
                        <span className="mr-1.5 font-mono text-xs text-ink-subtle">
                          {block.ordered ? `${block.listIndex ?? 1}.` : "•"}
                        </span>
                      )}
                      {block.originalText}
                    </p>
                  )}
                </div>

                {/* Rewrite */}
                <div className="min-w-0 px-4 py-3 text-sm leading-relaxed text-ink [overflow-wrap:anywhere]">
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        id={`edit-block-${block.id}`}
                        name={`edit-block-${block.id}`}
                        value={draftText}
                        onChange={(e) => setDraftText(e.target.value)}
                        rows={Math.max(3, Math.ceil(draftText.length / 70))}
                        className="w-full rounded-md border border-accent bg-paper px-3 py-2 text-sm leading-relaxed text-ink focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink"
                        >
                          <X className="h-3 w-3" />
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => commitEdit(block.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover"
                        >
                          <Check className="h-3 w-3" />
                          Save
                        </button>
                      </div>
                    </div>
                  ) : block.type === "table" && block.rewrittenRows ? (
                    <TableGrid
                      rows={block.rewrittenRows}
                      hasHeaderRow={block.hasHeaderRow}
                    />
                  ) : block.type === "code" ? (
                    <pre className="overflow-x-auto rounded border border-line bg-paper p-3 font-mono text-xs text-ink">
                      {block.rewrittenText}
                    </pre>
                  ) : block.type === "heading" ? (
                    <p
                      className={`font-serif font-medium text-ink ${
                        (block.level ?? 2) === 1
                          ? "text-xl"
                          : (block.level ?? 2) === 2
                            ? "text-lg"
                            : "text-base"
                      }`}
                    >
                      {block.rewrittenText}
                    </p>
                  ) : segments ? (
                    <p className={block.type === "list_item" ? "pl-3" : ""}>
                      {block.type === "list_item" && (
                        <span className="mr-1.5 font-mono text-xs text-ink-subtle">
                          {block.ordered ? `${block.listIndex ?? 1}.` : "•"}
                        </span>
                      )}
                      {segments.map((seg, idx) =>
                        seg.removed ? null : seg.added ? (
                          <span
                            key={idx}
                            className="rounded-xs bg-diff-add px-0.5 text-diff-add-ink"
                          >
                            {seg.value}
                          </span>
                        ) : (
                          <span key={idx}>{seg.value}</span>
                        ),
                      )}
                    </p>
                  ) : (
                    <p className={block.type === "list_item" ? "pl-3" : ""}>
                      {block.type === "list_item" && (
                        <span className="mr-1.5 font-mono text-xs text-ink-subtle">
                          {block.ordered ? `${block.listIndex ?? 1}.` : "•"}
                        </span>
                      )}
                      {block.rewrittenText}
                    </p>
                  )}

                  {block.flagReason && (
                    <div className="mt-2 rounded border border-bad-border bg-bad-bg px-2.5 py-1.5 text-xs text-bad-ink">
                      {block.flagReason}
                    </div>
                  )}

                  {!block.flagReason &&
                    block.verification?.styleWarnings &&
                    block.verification.styleWarnings.length > 0 && (
                      <p className="mt-2 text-xs text-warn-ink">
                        Style note: {block.verification.styleWarnings.join(" ")}
                      </p>
                    )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted px-4 py-2.5 text-xs text-ink-muted">
          <span>
            Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, blocks.length)} of{" "}
            {blocks.length.toLocaleString()} blocks (page {safePage + 1}/{totalPages})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded border border-line-strong bg-surface px-2.5 py-1 font-medium text-ink disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="rounded border border-line-strong bg-surface px-2.5 py-1 font-medium text-ink disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
