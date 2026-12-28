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

const SOLVELY_CALIBRATION = [
  {
    sample: "solvely_ryne_6of6.txt",
    desc: "HumanizerBench ryne 6/6 winner (429w)",
    realZeroGpt: "0.0% AI (0/432w)",
    solvelyZeroGpt: "75% (pred 75)",
    solvelyHeadline: "69% (pred 69)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 62% (pred 62) · Real GPTZero 0.0008% · Orig 3%",
  },
  {
    sample: "solvely_everyday_human.txt",
    desc: "Casual bike-chain email (223w)",
    realZeroGpt: "100.0% AI (223/223w)",
    solvelyZeroGpt: "73% (pred 73)",
    solvelyHeadline: "69% (pred 69)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 63% (pred 63) · exact FNV-1a match",
  },
  {
    sample: "humanized_q1q3.txt",
    desc: "Local humanizer-12b (Q1–Q3, 913w)",
    realZeroGpt: "35.5% AI (mixed)",
    solvelyZeroGpt: "77% (pred 77)",
    solvelyHeadline: "71% (pred 71)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 74% (pred 74) · Grammarly 8% · QuillBot 10% · Scribbr 5%",
  },
  {
    sample: "solvely_hf12b_q1.txt",
    desc: "Full HF 12B jialinyyzz/humanizer (373w)",
    realZeroGpt: "0.0% AI (0/376w)",
    solvelyZeroGpt: "64% (pred 64)",
    solvelyHeadline: "72% (pred 72)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 70% (pred 70) · real ZeroGPT: Human Written",
  },
  {
    sample: "solvely_h12b_fresh_q1.txt",
    desc: "Fresh local humanizer-12b (289w)",
    realZeroGpt: "0.0% AI (0/289w)",
    solvelyZeroGpt: "65% (pred 65)",
    solvelyHeadline: "75% (pred 75)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 76% (pred 76) · real ZeroGPT: Human Written",
  },
  {
    sample: "solvely_6of6_winner.txt",
    desc: "HumanizerBench phrasly 6/6 winner (467w)",
    realZeroGpt: "0.0% AI (0/469w)",
    solvelyZeroGpt: "81% (pred 81)",
    solvelyHeadline: "76% (pred 76)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 79% (pred 79) · Real GPTZero 0% · Orig 7% · Pangram 0%",
  },
  {
    sample: "solvely_natural_student_q1.txt",
    desc: "Casual first-person rewrite (440w)",
    realZeroGpt: "100.0% AI (441/441w)",
    solvelyZeroGpt: "78% (pred 78)",
    solvelyHeadline: "77% (pred 77)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 80% (pred 80) · exact FNV-1a match",
  },
  {
    sample: "solvely_llama32_q1.txt",
    desc: "Fresh local llama3.2:3b notes (243w)",
    realZeroGpt: "100.0% AI (240/240w)",
    solvelyZeroGpt: "73% (pred 73)",
    solvelyHeadline: "80% (pred 80)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 84% (pred 84) · exact FNV-1a match",
  },
  {
    sample: "Gettysburg Address (1863)",
    desc: "Abraham Lincoln, pre-AI control (271w)",
    realZeroGpt: "0.0% AI (0/278w)",
    solvelyZeroGpt: "83% (pred 83)",
    solvelyHeadline: "84% (pred 84)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 93% (pred 93) · real ZeroGPT: Human Written",
  },
  {
    sample: "solvely_clean_prose_q1.txt",
    desc: "Fluent LLM rewrite (419w)",
    realZeroGpt: "— (rate-limited)",
    solvelyZeroGpt: "77% (pred 77)",
    solvelyHeadline: "86% (pred 86)",
    verdict: "High AI (upsell)",
    extra: "Turnitin 77% (pred 77) · exact FNV-1a match",
  },
];

export default function BenchmarksPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 text-ink sm:px-6">
      <SiteNav active="benchmarks" />

      <h1 className="font-serif text-3xl font-medium tracking-tight">
        Empirical AI Detector Reverse-Engineering &amp; Benchmarks
      </h1>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-muted">
        Measured directly from HumanizerBench Dec 2026 (500 paired AI → rewritten texts × 6 commercial detectors = 3,000 real verdicts) plus live ZeroGPT, GPTZero 5.0b, Grammarly, QuillBot, Scribbr, and Solvely tests. No fabricated scores.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          1. Live HumanizeDoc Engine Results (Dec 2026)
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Engine / Detector</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium">Live Score</th>
                <th className="px-4 py-2.5 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              <tr>
                <td className="px-4 py-2.5 font-medium">Original prose</td>
                <td className="px-4 py-2.5">Q1–Q5 answers (1,569w)</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">100.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">1,569 / 1,569 words flagged on ZeroGPT</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">
                  Gemini-only (<code className="font-mono text-[11px]">Standard</code> / <code className="font-mono text-[11px]">Deep Pivot</code>)
                </td>
                <td className="px-4 py-2.5">Q1–Q5 answers</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">100.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">65.9% bigram overlap; SynthID-Text + low-perplexity style</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">
                  Free HF 12B (<code className="font-mono text-[11px]">jialinyyzz/humanizer</code>)
                </td>
                <td className="px-4 py-2.5">Q1 prose (376w)</td>
                <td className="px-4 py-2.5 font-mono text-accent">0.0% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">
                  ZeroGPT 0 / 376 flagged, <code className="font-mono text-[11px]">copy_rate: 0.031</code>, 0 missing numbers, 26.5s
                </td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">
                  Local Ollama (<code className="font-mono text-[11px]">humanizer-12b</code> IQ2_XS)
                </td>
                <td className="px-4 py-2.5">Q1–Q5 individually</td>
                <td className="px-4 py-2.5 font-mono text-accent">0.0% AI (each)</td>
                <td className="px-4 py-2.5 text-ink-muted">0 flagged per section; combined Q1–Q5 17/1,445w (0% gauge)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">
                  Full 25-page <code className="font-mono text-[11px]">.docx</code> upload
                </td>
                <td className="px-4 py-2.5">15,000-char ZeroGPT window</td>
                <td className="px-4 py-2.5 font-mono text-accent">86.3% → 31.9% AI</td>
                <td className="px-4 py-2.5 text-ink-muted">&quot;Most Likely Human written&quot; (includes untouched cover/tables)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Grammarly AI Detector</td>
                <td className="px-4 py-2.5">humanizer-12b Q1–Q3 (942w)</td>
                <td className="px-4 py-2.5 font-mono text-accent">8% AI (92% clean)</td>
                <td className="px-4 py-2.5 text-ink-muted">Live browser scan, no AI text patterns found on 92%</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">QuillBot AI Detector v7.1.0</td>
                <td className="px-4 py-2.5">humanizer-12b Q1–Q3 (913w)</td>
                <td className="px-4 py-2.5 font-mono text-accent">10% AI (90% Human)</td>
                <td className="px-4 py-2.5 text-ink-muted">10% AI-generated · 0% AI-refined · 90% Human-written</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">Scribbr AI Detector</td>
                <td className="px-4 py-2.5">humanizer-12b Q1 (177w)</td>
                <td className="px-4 py-2.5 font-mono text-accent">5% AI (95% Human)</td>
                <td className="px-4 py-2.5 text-ink-muted">Free 200-word window · 0% AI-refined · 95% Human-written</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">GPTZero Model 5.0b</td>
                <td className="px-4 py-2.5">Cover-heavy 9,999-char upload</td>
                <td className="px-4 py-2.5 font-mono text-bad-ink">AI 100%</td>
                <td className="px-4 py-2.5 text-ink-muted">First 9,999 chars are mostly untouched cover, tables, and prompts</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="solvely" className="mt-8 scroll-mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          2. Solvely.ai Reverse-Engineering Proof (30/30 Exact Hash Matches)
        </h2>
        <p className="text-xs leading-relaxed text-ink-muted">
          In Solvely&apos;s public frontend bundles (<code className="font-mono text-[11px]">/solvely-web-pages-assets/Cq7j5fTQ.js</code> &amp; <code className="font-mono text-[11px]">CjmcTgzL.js</code>), anonymous visitors placed in <code className="font-mono text-[11px]">scoreMode: &quot;random&quot;</code> (<code className="font-mono text-[11px]">captureReason: &quot;client_random_no_api&quot;</code>, <code className="font-mono text-[11px]">engine: &quot;random_display&quot;</code>) do <strong className="text-ink">not</strong> receive a live AI detector score. Even experiment arms that call Solvely&apos;s backend fall back to <code className="font-mono text-[11px]">scoreMode: &quot;random&quot;</code> whenever the real detector returns <code className="font-mono text-[11px]">&quot;low&quot;</code>:
        </p>
        <pre className="overflow-x-auto rounded-lg border border-line bg-surface-muted p-3 font-mono text-[11px] leading-relaxed text-ink">
{`// Cq7j5fTQ.js — headline score (hard floor 65%, ceiling 87% or 95% in arm DTB)
score = 65 + (fnv1a(normalizeWhitespace(text)) % (range === 95 ? 31 : 23));

// Cq7j5fTQ.js — ZeroGPT / Turnitin / GPTZero / Originality "cross check" jitter
crossCheck(name) = clamp(0, 100, score + (fnv1a(name + "|" + norm) % 21 - 10));

// Cq7j5fTQ.js — sentence highlighting
isAiLike(i) = (i === 0) || (fnv1a(i + "|" + norm) % 100 < score);

// CjmcTgzL.js — post-humanizer displayed score (0%–5% for any output)
Yp(text) = { overall: fnv1a(text) % 6, zeroGpt: fnv1a(text) % 6, turnitin: (h >>> 16) % 6, gptzero: (h >>> 24) % 6 };`}
        </pre>
        <p className="text-xs leading-relaxed text-ink-muted">
          We tested <strong className="text-ink">10 distinct texts</strong> live on <code className="font-mono text-[11px]">solvely.ai/app/ai-detector</code> (including two 6/6 HumanizerBench winners, two <code className="font-mono text-[11px]">0.0% AI</code> ZeroGPT runs from HumanizeDoc, and Abraham Lincoln&apos;s 1863 Gettysburg Address). The formula matched <strong className="text-ink">30 out of 30 integers exactly</strong> (headline + ZeroGPT row + Turnitin row). Also note <code className="font-mono text-[11px]">gpt-zero*</code> links to <strong className="text-ink">gpt-zero.ai</strong>, not <code className="font-mono text-[11px]">gptzero.me</code>.
        </p>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Text Tested</th>
                <th className="px-4 py-2.5 font-medium">Real ZeroGPT API</th>
                <th className="px-4 py-2.5 font-medium">Solvely &quot;ZeroGPT&quot;</th>
                <th className="px-4 py-2.5 font-medium">Solvely Score</th>
                <th className="px-4 py-2.5 font-medium">Cross-Detector Reality</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {SOLVELY_CALIBRATION.map((r) => (
                <tr key={r.sample}>
                  <td className="px-4 py-2.5">
                    <span className="block font-mono font-medium">{r.sample}</span>
                    <span className="block text-[10px] text-ink-subtle">{r.desc}</span>
                  </td>
                  <td
                    className={`px-4 py-2.5 font-mono ${
                      r.realZeroGpt.startsWith("0.0%")
                        ? "text-accent"
                        : r.realZeroGpt.startsWith("100.0%")
                          ? "text-bad-ink"
                          : "text-ink-muted"
                    }`}
                  >
                    {r.realZeroGpt}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-bad-ink">{r.solvelyZeroGpt}</td>
                  <td className="px-4 py-2.5 font-mono text-bad-ink">
                    {r.solvelyHeadline}
                    <span className="block text-[10px] text-ink-subtle">{r.verdict}</span>
                  </td>
                  <td className="px-4 py-2.5 text-[11px] text-ink-muted">{r.extra}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-ink-muted">
          <strong className="text-ink">Takeaway:</strong> It is mathematically impossible for any human or AI text to score below <code className="font-mono text-[11px]">65%</code> under Solvely&apos;s <code className="font-mono text-[11px]">scoreMode: &quot;random&quot;</code> path, and even real <code className="font-mono text-[11px]">&quot;low&quot;</code> verdicts in arms <code className="font-mono text-[11px]">DTA</code>/<code className="font-mono text-[11px]">DTD</code> get replaced by the same <code className="font-mono text-[11px]">65%–87%</code> FNV-1a hash. HumanizeDoc therefore excludes Solvely from its offline critic and calibrates exclusively against real ZeroGPT, GPTZero 5.0b, Originality 5.0, Pangram 4.1, Winston 5.2, and Copyleaks 11.0 data.
        </p>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="font-serif text-xl font-medium">
          3. Calibrated 6-Detector Offline Critic (5-Fold Cross-Validation)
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
          4. Commercial Tool Mean Scores — HumanizerBench Dec 2026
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
