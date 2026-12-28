import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";

const DETECTOR_MODELS = [
  {
    name: "Pangram",
    version: "pangram-4.1",
    benchPasses: "165 / 500 (33.0%)",
    cvAuc: "0.924",
    cvAcc: "84.4%",
    drivers: "bigram_overlap (-1.98), trigram_overlap (-1.16), emdash (-0.63), len_ratio (-0.43), long25% (-0.32)",
  },
  {
    name: "GPTZero",
    version: "5.0b (2026-11-04)",
    benchPasses: "210 / 500 (42.0%)",
    cvAuc: "0.897",
    cvAcc: "81.4%",
    drivers: "bigram_overlap (-1.43), trigram_overlap (-0.81), ttr (-0.70), avg_word_len (-0.44), avg_sent_len (-0.37)",
  },
  {
    name: "Originality.ai",
    version: "model-5.0",
    benchPasses: "122 / 500 (24.4%)",
    cvAuc: "0.897",
    cvAcc: "82.4%",
    drivers: "bigram_overlap (-1.93), avg_word_len (-0.74), trigram_overlap (-0.71), emdash (-0.52)",
  },
  {
    name: "ZeroGPT",
    version: "live Dec 2026",
    benchPasses: "19 / 500 (3.8%)",
    cvAuc: "0.852",
    cvAcc: "78.4%",
    drivers: "bigram_overlap (-1.80), curly_quotes (-1.07), trigram_overlap (-1.01), avg_word_len (-0.92), ttr (-0.43)",
  },
  {
    name: "Winston AI",
    version: "5.2",
    benchPasses: "484 / 500 (96.8%)",
    cvAuc: "0.783",
    cvAcc: "85.0%",
    drivers: "len_ratio (+1.60), trigram_overlap (-0.92), bigram_overlap (-0.73), avg_word_len (-0.61)",
  },
  {
    name: "Copyleaks",
    version: "v11.0",
    benchPasses: "463 / 500 (92.6%)",
    cvAuc: "0.744",
    cvAcc: "76.6%",
    drivers: "ttr (-0.74), trigram_overlap (-0.70), avg_word_len (-0.43), passive (+0.58)",
  },
];

const BENCH_LEADERS = [
  { tool: "ryne", copyleaks: "100.0%", gptzero: "96.0%", originality: "89.7%", pangram: "100.0%", winston: "100.0%", zerogpt: "30.9%" },
  { tool: "phrasly", copyleaks: "100.0%", gptzero: "99.4%", originality: "89.5%", pangram: "100.0%", winston: "100.0%", zerogpt: "24.1%" },
  { tool: "writehuman", copyleaks: "100.0%", gptzero: "88.2%", originality: "61.9%", pangram: "77.8%", winston: "100.0%", zerogpt: "3.3%" },
  { tool: "rephrasy", copyleaks: "100.0%", gptzero: "70.4%", originality: "42.9%", pangram: "81.4%", winston: "99.8%", zerogpt: "4.6%" },
  { tool: "supwriter", copyleaks: "93.3%", gptzero: "49.9%", originality: "52.0%", pangram: "56.7%", winston: "97.8%", zerogpt: "13.0%" },
  { tool: "stealthgpt", copyleaks: "90.0%", gptzero: "37.4%", originality: "36.2%", pangram: "79.3%", winston: "86.4%", zerogpt: "0.7%" },
  { tool: "clever-ai-humanizer", copyleaks: "100.0%", gptzero: "85.4%", originality: "15.4%", pangram: "24.6%", winston: "99.9%", zerogpt: "1.3%" },
  { tool: "undetectable", copyleaks: "96.7%", gptzero: "27.5%", originality: "16.2%", pangram: "4.5%", winston: "99.2%", zerogpt: "1.4%" },
  { tool: "grammarly", copyleaks: "71.8%", gptzero: "0.0%", originality: "7.2%", pangram: "0.0%", winston: "77.4%", zerogpt: "0.0%" },
];

export default function BenchmarksPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 text-ink sm:px-6">
      <SiteNav active="benchmarks" />

      <h1 className="font-serif text-3xl font-medium tracking-tight">
        Empirical AI Detector Reverse-Engineering &amp; Benchmarks
      </h1>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-muted">
        Measured directly from HumanizerBench Dec 2026 (500 paired AI → rewritten texts × 6 commercial detectors = 3,000 real verdicts) plus live ZeroGPT and GPTZero 5.0b tests of HumanizeDoc engines. No fabricated scores.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          1. Live HumanizeDoc Engine Results (Dec 2026)
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Engine / Run</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium">ZeroGPT Live</th>
                <th className="px-4 py-2.5 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              <tr>
                <td className="px-4 py-2.5 font-medium">Original prose</td>
                <td className="px-4 py-2.5">Q1–Q5 answers (1,569w)</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">100.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">1,569 / 1,569 words flagged</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Gemini-only (`Standard` / `Deep Pivot`)</td>
                <td className="px-4 py-2.5">Q1–Q5 answers</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">100.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">65.9% bigram overlap; SynthID-Text + low-perplexity style</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Free HF 12B (`jialinyyzz/humanizer`)</td>
                <td className="px-4 py-2.5">Q1 prose (376w)</td>
                <td className="px-4 py-2.5 font-mono text-accent">0.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">0 / 376 flagged, `copy_rate: 0.031`, 0 missing numbers, 26.5s</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Local Ollama (`humanizer-12b` IQ2_XS)</td>
                <td className="px-4 py-2.5">Q1–Q5 individually</td>
                <td className="px-4 py-2.5 font-mono text-accent">0.0% AI (each)</td>
                <td className="px-4 py-2.5 text-ink-muted">0 flagged per section; combined 17/1,445w (0% gauge)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Full 25-page `.docx` upload</td>
                <td className="px-4 py-2.5">15,000-char window</td>
                <td className="px-4 py-2.5 font-mono text-accent">86.3% → 31.9% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">&quot;Most Likely Human written&quot; (includes untouched cover/tables)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">GPTZero Model 5.0b</td>
                <td className="px-4 py-2.5">Cover-heavy 9,999-char PDF/DOCX</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">AI 100%</td>
                <td className="px-4 py-2.5 text-ink-muted">First 9,999 chars are mostly untouched cover, tables, and prompts</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          2. Calibrated 6-Detector Offline Critic (5-Fold Cross-Validation)
        </h2>
        <p className="text-xs leading-relaxed text-ink-muted">
          HumanizeDoc ships an L2-regularized logistic regression model trained on 17 surface/overlap features from the 3,000 real verdicts above. It runs 100% offline in the browser to rank Best-of-K candidates and explain what triggers flags. Notice <strong className="text-ink">bigram overlap</strong>, <strong className="text-ink">trigram overlap</strong>, <strong className="text-ink">plain short words</strong>, <strong className="text-ink">zero em-dashes</strong>, and <strong className="text-ink">ASCII punctuation</strong> dominate across detectors.
        </p>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Detector</th>
                <th className="px-4 py-2.5 font-medium">Version</th>
                <th className="px-4 py-2.5 font-medium">Bench Passes</th>
                <th className="px-4 py-2.5 font-medium">CV AUC</th>
                <th className="px-4 py-2.5 font-medium">CV Acc</th>
                <th className="px-4 py-2.5 font-medium">Top Standardized Drivers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {DETECTOR_MODELS.map((m) => (
                <tr key={m.name}>
                  <td className="px-4 py-2.5 font-medium">{m.name}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-ink-muted">{m.version}</td>
                  <td className="px-4 py-2.5 font-mono">{m.benchPasses}</td>
                  <td className="px-4 py-2.5 font-mono text-accent">{m.cvAuc}</td>
                  <td className="px-4 py-2.5 font-mono">{m.cvAcc}</td>
                  <td className="px-4 py-2.5 text-[11px] text-ink-muted">{m.drivers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          3. Commercial Tool Mean Scores — HumanizerBench Dec 2026
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Tool</th>
                <th className="px-4 py-2.5 font-medium">ZeroGPT</th>
                <th className="px-4 py-2.5 font-medium">Originality</th>
                <th className="px-4 py-2.5 font-medium">Pangram</th>
                <th className="px-4 py-2.5 font-medium">GPTZero</th>
                <th className="px-4 py-2.5 font-medium">Copyleaks</th>
                <th className="px-4 py-2.5 font-medium">Winston</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {BENCH_LEADERS.map((r) => (
                <tr key={r.tool}>
                  <td className="px-4 py-2.5 font-mono font-medium">{r.tool}</td>
                  <td className="px-4 py-2.5 font-mono">{r.zerogpt}</td>
                  <td className="px-4 py-2.5 font-mono">{r.originality}</td>
                  <td className="px-4 py-2.5 font-mono">{r.pangram}</td>
                  <td className="px-4 py-2.5 font-mono">{r.gptzero}</td>
                  <td className="px-4 py-2.5 font-mono">{r.copyleaks}</td>
                  <td className="px-4 py-2.5 font-mono">{r.winston}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-ink-subtle">
          Note: <code>morluto/rea</code> is a local binary/JS-bundle reverse-engineering toolkit; it cannot read closed server-side weights behind ZeroGPT, GPTZero, Originality.ai, or Pangram. No tool guarantees 0% across every detector.{" "}
          <Link href="/" className="text-accent underline underline-offset-2">
            Open Workspace →
          </Link>
        </p>
      </section>
    </main>
  );
}
