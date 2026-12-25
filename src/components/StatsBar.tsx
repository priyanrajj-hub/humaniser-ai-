"use client";

import type { StyleMetrics } from "@/lib/types";

interface StatsBarProps {
  before: StyleMetrics;
  after: StyleMetrics;
  flaggedCount: number;
  lockedPlaceholders: number;
}

interface StatCellProps {
  label: string;
  beforeVal: string;
  afterVal: string;
  hint: string;
}

function StatCell({ label, beforeVal, afterVal, hint }: StatCellProps) {
  const unchanged = beforeVal === afterVal;
  return (
    <div className="rounded-md border border-line bg-paper px-3.5 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-ink-subtle">
        {label}
      </p>
      <div className="mt-1 flex items-baseline gap-2 font-mono text-sm">
        {unchanged ? (
          <span className="font-semibold text-ink">{afterVal}</span>
        ) : (
          <>
            <span className="text-ink-subtle line-through">{beforeVal}</span>
            <span className="text-ink-subtle">→</span>
            <span className="font-semibold text-ink">{afterVal}</span>
          </>
        )}
      </div>
      <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>
    </div>
  );
}

export function StatsBar({
  before,
  after,
  flaggedCount,
  lockedPlaceholders,
}: StatsBarProps) {
  const beforeCliches = before.clicheHits.reduce((s, c) => s + c.count, 0);
  const afterCliches = after.clicheHits.reduce((s, c) => s + c.count, 0);

  return (
    <div className="rounded-lg border border-line bg-surface p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-serif text-lg font-medium text-ink">
          Readability &amp; sentence variety
        </h3>
        <p className="text-xs text-ink-muted">
          Deterministic text metrics only (not an AI-detector score). {lockedPlaceholders} protected items locked · {flaggedCount} block{flaggedCount === 1 ? "" : "s"} flagged.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCell
          label="Burstiness (CV)"
          beforeVal={before.burstinessCV.toFixed(2)}
          afterVal={after.burstinessCV.toFixed(2)}
          hint="Sentence-length spread (higher = more varied)"
        />
        <StatCell
          label="Avg sentence length"
          beforeVal={`${before.avgSentenceLength}w`}
          afterVal={`${after.avgSentenceLength}w`}
          hint={`Mix: ${after.shortSentencePct}% short · ${after.mediumSentencePct}% med · ${after.longSentencePct}% long`}
        />
        <StatCell
          label="Flesch-Kincaid grade"
          beforeVal={before.fleschKincaidGrade.toFixed(1)}
          afterVal={after.fleschKincaidGrade.toFixed(1)}
          hint={`Reading ease: ${after.fleschReadingEase.toFixed(1)}`}
        />
        <StatCell
          label="Opening variety"
          beforeVal={`${Math.round(before.openingVariety * 100)}%`}
          afterVal={`${Math.round(after.openingVariety * 100)}%`}
          hint={`Stock clichés: ${beforeCliches} → ${afterCliches} · TTR ${after.typeTokenRatio.toFixed(2)}`}
        />
      </div>
      {after.clicheHits.length > 0 && (
        <p className="mt-3 text-xs text-warn-ink">
          Remaining stock transitions/phrases:{" "}
          {after.clicheHits.map((c) => `${c.phrase} (${c.count})`).join(", ")}
        </p>
      )}
    </div>
  );
}
