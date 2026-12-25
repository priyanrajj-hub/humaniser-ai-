import Link from "next/link";
import { HumanizeWorkspace } from "@/components/HumanizeWorkspace";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 border-b border-line pb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl font-medium tracking-tight text-ink sm:text-4xl">
              HumanizeDoc
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
              Rewrites documents into natural, varied prose without altering facts. Numbers, dates, names, quotes, citations, URLs, code, and equations are locked before rewriting and verified after.
            </p>
          </div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-ink-subtle">
            Zero storage · Verified diffs
          </div>
        </div>
      </header>

      <HumanizeWorkspace />

      <footer className="mt-12 border-t border-line pt-5 text-xs text-ink-subtle">
        <p>
          Documents are processed in memory and never stored in a database. External detector checks (GPTZero or Sapling) run only when you configure your own API key and are labelled as estimates.{" "}
          <Link href="/privacy" className="text-accent underline underline-offset-2">
            Privacy
          </Link>
        </p>
      </footer>
    </main>
  );
}
