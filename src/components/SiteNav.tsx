import Link from "next/link";

export function SiteNav({ active }: { active: "workspace" | "benchmarks" | "privacy" }) {
  const linkCls = (isActive: boolean) =>
    `rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
      isActive
        ? "bg-accent-soft text-accent"
        : "text-ink-muted hover:bg-surface-muted hover:text-ink"
    }`;

  return (
    <nav
      aria-label="Primary"
      className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3"
    >
      <Link
        href="/"
        className="font-serif text-lg font-medium tracking-tight text-ink"
      >
        HumanizeDoc
      </Link>
      <div className="flex items-center gap-1">
        <Link href="/" className={linkCls(active === "workspace")}>
          Workspace
        </Link>
        <Link href="/benchmarks" className={linkCls(active === "benchmarks")}>
          Benchmarks
        </Link>
        <Link href="/privacy" className={linkCls(active === "privacy")}>
          Privacy
        </Link>
      </div>
    </nav>
  );
}
