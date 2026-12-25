"use client";

interface ProgressBarProps {
  completed: number;
  total: number;
  lockedPlaceholders: number;
  activeMessage: string;
  retries: number;
  flagged: number;
  isRunning: boolean;
  isPaused?: boolean;
  onTogglePause?: () => void;
  onStop?: () => void;
}

export function ProgressBar({
  completed,
  total,
  lockedPlaceholders,
  activeMessage,
  retries,
  flagged,
  isRunning,
  isPaused,
  onTogglePause,
  onStop,
}: ProgressBarProps) {
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-medium text-ink">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              isRunning && !isPaused
                ? "animate-pulse bg-accent"
                : isPaused || flagged > 0
                  ? "bg-warn-ink"
                  : "bg-accent"
            }`}
          />
          <span>{activeMessage}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-mono text-ink-muted">
            {completed}/{total} chunks ({pct}%) · {lockedPlaceholders} locked items
            {retries > 0 ? ` · ${retries} retried` : ""}
            {flagged > 0 ? ` · ${flagged} kept original` : ""}
          </div>
          {isRunning && onTogglePause && (
            <button
              type="button"
              onClick={onTogglePause}
              className="rounded border border-line-strong bg-paper px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-surface-muted"
            >
              {isPaused ? "Resume" : "Pause"}
            </button>
          )}
          {isRunning && onStop && (
            <button
              type="button"
              onClick={onStop}
              className="rounded border border-bad-border bg-bad-bg px-2 py-0.5 text-[11px] font-medium text-bad-ink hover:opacity-90"
            >
              Stop
            </button>
          )}
        </div>
      </div>
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
        <div
          className="h-full bg-accent transition-all duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
