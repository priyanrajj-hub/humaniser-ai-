import { computeStyleMetrics, extractWords, splitSentences } from "./metrics";

export interface SentenceAuditItem {
  index: number;
  sentence: string;
  wordCount: number;
  reasons: string[];
  severity: "none" | "mild" | "strong";
}

export interface LocalStyleAudit {
  sentences: SentenceAuditItem[];
  flaggedCount: number;
  totalSentences: number;
  summaryNote: string;
}

const PASSIVE_RE =
  /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|shown|found|given|taken|seen|made|done|kept|written|built|sent|held|known|chosen|broken|drawn|driven|read|run|put|set|stored|sorted|moved|passed|used|called|marked|checked|printed)\b/i;

const TRIPLET_RE =
  /\b[A-Za-z][A-Za-z'-]+,\s+[A-Za-z][A-Za-z'-]+,\s+(?:and|or)\s+[A-Za-z][A-Za-z'-]+\b/i;

const CLICHE_LIST = [
  "furthermore",
  "moreover",
  "additionally",
  "consequently",
  "subsequently",
  "nonetheless",
  "nevertheless",
  "in conclusion",
  "in summary",
  "to summarize",
  "it is important to note",
  "it is worth noting",
  "it should be noted",
  "plays a crucial role",
  "plays a vital role",
  "plays a pivotal role",
  "delve",
  "tapestry",
  "landscape",
  "testament to",
  "pivotal",
  "paramount",
  "underscore",
  "underscores",
  "leverage",
  "leverages",
  "utilize",
  "utilizes",
  "facilitate",
  "facilitates",
  "multifaceted",
  "comprehensive",
  "seamless",
  "seamlessly",
  "robust",
  "cutting-edge",
  "revolutionize",
  "foster",
  "nuanced",
  "intricate",
  "cornerstone",
  "synergy",
  "holistic",
  "ever-evolving",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Free, zero-dependency, deterministic sentence-level style audit.
 * Flags structural signals associated with mechanical/template prose.
 * Explicitly NOT a neural AI probability score.
 */
export function runLocalStyleAudit(text: string): LocalStyleAudit {
  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return {
      sentences: [],
      flaggedCount: 0,
      totalSentences: 0,
      summaryNote: "No sentences found to inspect.",
    };
  }

  const wordCounts = sentences.map((s) => extractWords(s).length);
  const openers = sentences.map((s) => (extractWords(s)[0] ?? "").toLowerCase());
  const openerTotals = new Map<string, number>();
  for (const op of openers) {
    if (op) openerTotals.set(op, (openerTotals.get(op) ?? 0) + 1);
  }

  const metrics = computeStyleMetrics(text);

  const items: SentenceAuditItem[] = sentences.map((sentence, idx) => {
    const reasons: string[] = [];
    const wc = wordCounts[idx];

    // 1. Stock AI transitions / buzzwords
    const foundCliches: string[] = [];
    for (const phrase of CLICHE_LIST) {
      const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i");
      if (re.test(sentence)) foundCliches.push(phrase);
    }
    if (foundCliches.length > 0) {
      reasons.push(`AI-favored wording: ${foundCliches.slice(0, 3).join(", ")}`);
    }

    // 2. Repeated sentence opening (adjacent or >= 3 times across doc)
    const op = openers[idx];
    if (op && idx > 0 && openers[idx - 1] === op) {
      reasons.push(`Repeats previous opener ("${op}")`);
    } else if (op && (openerTotals.get(op) ?? 0) >= 3 && sentences.length >= 5) {
      reasons.push(`Opener "${op}" used ${openerTotals.get(op)} times`);
    }

    // 3. Uniform rhythm run: 3 consecutive sentences within +/- 3 words
    if (idx >= 2) {
      const a = wordCounts[idx - 2];
      const b = wordCounts[idx - 1];
      const c = wordCounts[idx];
      if (
        Math.abs(a - b) <= 3 &&
        Math.abs(b - c) <= 3 &&
        Math.abs(a - c) <= 4 &&
        c >= 8
      ) {
        reasons.push(`Uniform cadence run (${a}, ${b}, ${c} words)`);
      }
    }

    // 4. Passive voice phrasing
    if (PASSIVE_RE.test(sentence)) {
      reasons.push("Passive construction");
    }

    // 5. Forced triplet
    if (TRIPLET_RE.test(sentence)) {
      reasons.push("Three-item parallel list");
    }

    const severity: SentenceAuditItem["severity"] =
      foundCliches.length > 0 || reasons.length >= 2
        ? "strong"
        : reasons.length === 1
          ? "mild"
          : "none";

    return {
      index: idx,
      sentence,
      wordCount: wc,
      reasons,
      severity,
    };
  });

  const flaggedCount = items.filter((it) => it.severity !== "none").length;
  const summaryNote =
    `Checked ${sentences.length} sentences locally (burstiness CV ${metrics.burstinessCV.toFixed(2)}, opening variety ${Math.round(metrics.openingVariety * 100)}%). ` +
    `${flaggedCount} sentence${flaggedCount === 1 ? "" : "s"} carry style flags. This is a rule-based style audit, not a detector percentage.`;

  return {
    sentences: items,
    flaggedCount,
    totalSentences: sentences.length,
    summaryNote,
  };
}
