import { computeStyleMetrics, extractWords, splitSentences } from "./metrics";

export type AiPatternTag =
  | "Overblown Importance"
  | "Name Dropping"
  | "Empty Commentary"
  | "Sales-pitch Tone"
  | "Phantom Experts"
  | "Dressed-up Verbs"
  | "Not just X, but Y"
  | "Everything in Threes"
  | "Unnecessary Caveats"
  | "Chatbot Language"
  | "AI Vocab"
  | "Formulaic Transition"
  | "Trailing Participle"
  | "Em-dash Clause";

export interface SentenceAuditItem {
  index: number;
  sentence: string;
  wordCount: number;
  reasons: string[];
  tags: AiPatternTag[];
  contextElevated: boolean;
  severity: "none" | "mild" | "strong";
}

export interface LocalStyleAudit {
  sentences: SentenceAuditItem[];
  flaggedCount: number;
  totalSentences: number;
  patternCounts: { tag: string; count: number }[];
  summaryNote: string;
}

const PASSIVE_RE =
  /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|shown|found|given|taken|seen|made|done|kept|written|built|sent|held|known|chosen|broken|drawn|driven|read|run|put|set|stored|sorted|moved|passed|used|called|marked|checked|printed)\b/i;

const TRIPLET_RE =
  /\b[A-Za-z][A-Za-z'-]+,\s+[A-Za-z][A-Za-z'-]+,\s+(?:and|or)\s+[A-Za-z][A-Za-z'-]+\b/i;

const TRAILING_PARTICIPLE_RE =
  /,\s+(?:resulting in|requiring|making|ensuring|allowing|enabling|demonstrating|highlighting|underscoring|proving|yielding|incurring|indicating|reflecting|providing|giving|showcasing|fostering|emphasizing)\b/i;

export const AI_VOCAB_PHRASES = [
  "provide a valuable insight",
  "valuable insights",
  "left an indelible mark",
  "indelible mark",
  "a stark reminder",
  "a nuanced understanding",
  "significant role in shaping",
  "the complex interplay",
  "broad implication",
  "broader implications",
  "an unwavering commitment",
  "endure a legacy",
  "enduring legacy",
  "underscore the importance",
  "rich tapestry",
  "ever-evolving landscape",
  "navigate the complexities",
];

// Pattern taxonomy aligned with GPTZero's published 10 AI Patterns (adapted from
// Wikipedia's Signs of AI writing) and Solvely's sentence-level flag categories.
const PATTERN_RULES: { tag: AiPatternTag; re: RegExp; strong?: boolean }[] = [
  {
    tag: "Overblown Importance",
    strong: true,
    re: /\b(?:plays? a (?:crucial|vital|pivotal|key|transformative|significant) role|stands? as a testament|testament to|pivotal moment|cornerstone of|marks? a turning point|paramount importance|indelible mark|enduring legacy)\b/i,
  },
  {
    tag: "Name Dropping",
    re: /\b(?:widely recognized|internationally acclaimed|renowned|prominent figures|leading experts|industry leaders|esteemed)\b/i,
  },
  {
    tag: "Empty Commentary",
    strong: true,
    re: /\b(?:it is (?:important|crucial|essential) to note|it is worth noting|it should be noted|needless to say|in essence,|at its core,|ultimately,|in conclusion,|in summary,|to summarize,)(?=\s|$|[.,;:!?])/i,
  },
  {
    tag: "Sales-pitch Tone",
    strong: true,
    re: /\b(?:seamless(?:ly)?|cutting-edge|revolutionize|game-changer|groundbreaking|transformative|unwavering commitment|world-class|state-of-the-art|unlock the potential|elevate your)\b/i,
  },
  {
    tag: "Phantom Experts",
    re: /\b(?:experts? (?:agree|say|note|suggest)|studies show|research suggests|scholars argue|many argue|observers note|it is widely believed|critics point out)\b/i,
  },
  {
    tag: "Dressed-up Verbs",
    strong: true,
    re: /\b(?:utiliz(?:e|es|ed|ing)|facilitat(?:e|es|ed|ing)|leverag(?:e|es|ed|ing)|underscor(?:e|es|ed|ing)|delv(?:e|es|ed|ing)|foster(?:s|ed|ing)?|harness(?:es|ed|ing)?|showcas(?:e|es|ed|ing)|boasts?|serves? as|multifaceted|holistic|synergy|comprehensive|robust|nuanced|intricate|tapestry|landscape|ever-evolving)\b/i,
  },
  {
    tag: "Not just X, but Y",
    strong: true,
    re: /\b(?:not just\b[^.?!]{1,60}\bbut\b|not only\b[^.?!]{1,60}\bbut also\b|isn['’]t just\b[^.?!]{1,60}[;,]\s*it['’]s\b|not merely\b[^.?!]{1,60}\b(?:but|rather)\b|more than just\b[^.?!]{1,50},\s*it['’]?s?\b)/i,
  },
  {
    tag: "Unnecessary Caveats",
    re: /\b(?:while it is true that|one must remember|it is essential to consider|depending on various factors|it depends on the specific|it is worth remembering)\b/i,
  },
  {
    tag: "Chatbot Language",
    strong: true,
    re: /\b(?:certainly,|sure,|of course,|here(?:'s| is) a (?:breakdown|summary|list|quick)|hope this helps|feel free to|let(?:'s| us) (?:explore|dive|break down)|as an ai|in this response)(?=\s|$|[.,;:!?])/i,
  },
  {
    tag: "Formulaic Transition",
    re: /\b(?:furthermore|moreover|additionally|consequently|subsequently|subsequent|nonetheless|nevertheless|therefore|alternatively|thus|hence|in addition)\b/i,
  },
  {
    tag: "Trailing Participle",
    re: TRAILING_PARTICIPLE_RE,
  },
  {
    tag: "Em-dash Clause",
    re: /—/,
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const AI_VOCAB_RES = AI_VOCAB_PHRASES.map((phrase) => ({
  phrase,
  re: new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i"),
}));

/**
 * Finds GPTZero/Wikipedia AI Pattern tags present in arbitrary text.
 * Shared with the verification layer for deterministic retry nudges.
 */
export function detectAiPatterns(text: string): {
  tags: AiPatternTag[];
  vocabHits: string[];
} {
  const tags = new Set<AiPatternTag>();
  for (const rule of PATTERN_RULES) {
    if (rule.re.test(text)) tags.add(rule.tag);
  }
  if (TRIPLET_RE.test(text)) tags.add("Everything in Threes");

  const vocabHits: string[] = [];
  for (const v of AI_VOCAB_RES) {
    if (v.re.test(text)) vocabHits.push(v.phrase);
  }
  if (vocabHits.length > 0) tags.add("AI Vocab");

  return { tags: [...tags], vocabHits };
}

/**
 * Free, zero-dependency, deterministic sentence-level style heatmap.
 * Implements the 10-pattern taxonomy + top AI Vocab phrases plus neighbor-context
 * calibration (inspired by Solvely Sentence V1 / Calibration V2).
 * Explicitly NOT a neural AI probability score.
 */
export function runLocalStyleAudit(text: string): LocalStyleAudit {
  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return {
      sentences: [],
      flaggedCount: 0,
      totalSentences: 0,
      patternCounts: [],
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
  const tagTotals = new Map<string, number>();

  const draft: SentenceAuditItem[] = sentences.map((sentence, idx) => {
    const reasons: string[] = [];
    const tags: AiPatternTag[] = [];
    let hasStrongPattern = false;
    const wc = wordCounts[idx];

    for (const rule of PATTERN_RULES) {
      const globalRe = new RegExp(rule.re.source, `${rule.re.flags.replace(/g/g, "")}g`);
      const matches = [...sentence.matchAll(globalRe)]
        .map((m) => m[0].replace(/[.,;:]+$/, "").trim())
        .filter(Boolean);
      if (matches.length > 0) {
        const unique = [...new Set(matches)].slice(0, 4);
        tags.push(rule.tag);
        if (rule.strong) hasStrongPattern = true;
        reasons.push(
          rule.tag === "Em-dash Clause" || rule.tag === "Not just X, but Y"
            ? rule.tag
            : `${rule.tag} (${unique.join(", ").slice(0, 48)})`,
        );
      }
    }

    const foundVocab: string[] = [];
    for (const v of AI_VOCAB_RES) {
      if (v.re.test(sentence)) foundVocab.push(v.phrase);
    }
    if (foundVocab.length > 0) {
      tags.push("AI Vocab");
      hasStrongPattern = true;
      reasons.push(`AI vocab: ${foundVocab.slice(0, 3).join(", ")}`);
    }

    if (TRIPLET_RE.test(sentence)) {
      tags.push("Everything in Threes");
      reasons.push("Everything in Threes (X, Y, and Z)");
    }

    // Repeated sentence opening (adjacent or >= 3 times across doc)
    const op = openers[idx];
    if (op && idx > 0 && openers[idx - 1] === op) {
      reasons.push(`Repeats previous opener ("${op}")`);
    } else if (op && (openerTotals.get(op) ?? 0) >= 3 && sentences.length >= 5) {
      reasons.push(`Opener "${op}" used ${openerTotals.get(op)} times`);
    }

    // Uniform rhythm run: 3 consecutive sentences within +/- 3 words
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

    if (PASSIVE_RE.test(sentence)) {
      reasons.push("Passive construction");
    }

    for (const t of new Set(tags)) {
      tagTotals.set(t, (tagTotals.get(t) ?? 0) + 1);
    }

    const severity: SentenceAuditItem["severity"] =
      hasStrongPattern || reasons.length >= 2
        ? "strong"
        : reasons.length === 1
          ? "mild"
          : "none";

    return {
      index: idx,
      sentence,
      wordCount: wc,
      reasons,
      tags: [...new Set(tags)],
      contextElevated: false,
      severity,
    };
  });

  // Neighbor-context calibration: if a mild sentence sits directly between two
  // flagged sentences, mark contextElevated so reviewers inspect the whole passage.
  const items = draft.map((item, idx) => {
    const prevFlagged = idx > 0 && draft[idx - 1].severity !== "none";
    const nextFlagged = idx < draft.length - 1 && draft[idx + 1].severity !== "none";
    if (item.severity === "mild" && prevFlagged && nextFlagged) {
      return {
        ...item,
        contextElevated: true,
        severity: "strong" as const,
        reasons: [...item.reasons, "Context: sits between two flagged sentences"],
      };
    }
    return item;
  });

  const patternCounts = [...tagTotals.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count);

  const flaggedCount = items.filter((it) => it.severity !== "none").length;
  const summaryNote =
    `Checked ${sentences.length} sentences locally (burstiness CV ${metrics.burstinessCV.toFixed(2)}, opening variety ${Math.round(metrics.openingVariety * 100)}%). ` +
    `${flaggedCount} sentence${flaggedCount === 1 ? " carries" : "s carry"} AI-pattern/style flags. This is a rule-based style heatmap, not a detector percentage.`;

  return {
    sentences: items,
    flaggedCount,
    totalSentences: sentences.length,
    patternCounts,
    summaryNote,
  };
}
