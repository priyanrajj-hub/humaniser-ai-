import Link from "next/link";
import { HumanizeWorkspace } from "@/components/HumanizeWorkspace";
import { SiteNav } from "@/components/SiteNav";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <SiteNav active="workspace" />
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
          <div className="flex flex-col items-end gap-1.5 font-mono text-[11px] uppercase tracking-wider text-ink-subtle">
            <span>Up to 500 MB · Zero storage · 6-Detector Critic</span>
            <span className="text-[10px] normal-case tracking-normal text-ink-muted">
              Free HF 12B (0% ZeroGPT), Local Ollama, or Cloud BYOK
            </span>
          </div>
        </div>
        <details className="mt-4 rounded-md border border-line bg-surface px-4 py-2.5 text-xs text-ink-muted">
          <summary className="cursor-pointer font-medium text-ink">
            How to get the best result on any document
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 leading-relaxed">
            <li>Upload a <code>.docx</code>, <code>.pdf</code>, <code>.txt</code>, or <code>.md</code> (up to 500 MB; 100 MB+ text streamed in 4 MB slices) — images, tables, signatures, numbers, and code stay locked and intact.</li>
            <li>For near-0% AI scores with zero setup on short drafts, use <strong>Free HF 12B</strong> (public <code>jialinyyzz/humanizer</code> Space; add a free <code>hf_...</code> token for more ZeroGPU runs). For unlimited private 10–100+ page PDFs/DOCX, use <strong>Local Ollama</strong> (<code>humanizer-12b</code>, <code>Smaug-Humanizer</code>, or <code>ai-text-humanizer:4b</code>) with <strong>Best-of-K = 3</strong>. For fast cloud fallback, use <strong>Cloud API</strong> (free Groq/OpenRouter/Cerebras keys run first across all modes).</li>
            <li>Check the <strong>Free style audit</strong> rewrite-depth bands (target bigram overlap ≤ 25%, avg 16–22w, 0 em-dashes/curly quotes), edit inline if needed, copy to ZeroGPT directly, and export as <code>.docx</code>, <code>.txt</code>, or <strong>Save as PDF</strong>.</li>
          </ol>
        </details>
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
