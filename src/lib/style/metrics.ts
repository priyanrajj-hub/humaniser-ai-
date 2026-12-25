import type { StyleMetrics } from "@/lib/types";

const AI_CLICHES = [
  "furthermore",
  "moreover",
  "additionally",
  "consequently",
  "subsequently",
  "subsequent",
  "nonetheless",
  "nevertheless",
  "therefore",
  "alternatively",
  "thus",
  "hence",
  "in addition",
  "resulting in",
  "in conclusion",
  "in summary",
  "to summarize",
  "to conclude",
  "in today's world",
  "ever-evolving",
  "it is important to note",
  "it is worth noting",
  "it should be noted",
  "it is crucial to",
  "it is essential to",
  "plays a crucial role",
  "plays a vital role",
  "plays a pivotal role",
  "delve",
  "delves",
  "delving",
  "tapestry",
  "landscape",
  "testament to",
  "pivotal",
  "paramount",
  "underscore",
  "underscores",
  "underscoring",
  "leverage",
  "leverages",
  "leveraging",
  "utilize",
  "utilizes",
  "utilizing",
  "facilitate",
  "facilitates",
  "multifaceted",
  "comprehensive",
  "seamless",
  "seamlessly",
  "robust",
  "cutting-edge",
  "game-changer",
  "revolutionize",
  "foster",
  "nuanced",
  "intricate",
  "cornerstone",
  "synergy",
  "holistic",
  "navigate the complexities",
  "yields",
  "incurs",
  "incurring",
  "executes",
  "excels",
  "outperforms",
  "regarding",
  "confirmed absent",
];

const ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "mx",
  "dr",
  "prof",
  "sr",
  "jr",
  "vs",
  "etc",
  "e.g",
  "i.e",
  "fig",
  "eq",
  "no",
  "al",
]);

const PASSIVE_RE =
  /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|shown|found|given|taken|seen|made|done|kept|written|built|sent|held|known|chosen|broken|drawn|driven|read|run|put|set|stored|sorted|moved|passed|used|called|marked|checked|printed)\b/gi;

const TRIPLET_RE =
  /\b([A-Za-z][A-Za-z'-]+(?:\s+[A-Za-z'-]+)?),\s+([A-Za-z][A-Za-z'-]+(?:\s+[A-Za-z'-]+)?),\s+and\s+([A-Za-z][A-Za-z'-]+(?:\s+[A-Za-z'-]+)?)\b/g;

function stripPlaceholderTokens(text: string): string {
  return text.replace(/\[\[[A-Z]+_\d+\]\]/g, "TOKEN");
}

export function splitSentences(rawText: string): string[] {
  const cleaned = stripPlaceholderTokens(rawText)
    .replace(/\r\n/g, "\n")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    // Skip ellipsis continuation or decimals or dot-separated IDs
    const prev = i > 0 ? cleaned[i - 1] : "";
    const next = i + 1 < cleaned.length ? cleaned[i + 1] : "";
    if (ch === "." && /\d/.test(prev) && /\d/.test(next)) continue;
    if (ch === "." && /[A-Za-z]/.test(prev) && /[A-Za-z0-9]/.test(next)) continue;
    if (next && !/\s|["'”’)\]]/.test(next)) continue;

    if (ch === ".") {
      const before = cleaned.slice(start, i);
      const lastWordMatch = before.match(/([A-Za-z.]+)$/);
      const lastWord = (lastWordMatch?.[1] ?? "").toLowerCase().replace(/\.$/, "");
      if (ABBREVIATIONS.has(lastWord) || (lastWord.length === 1 && /[A-Z]/.test(cleaned[i - 1] ?? ""))) {
        continue;
      }
    }

    const slice = cleaned.slice(start, i + 1).trim();
    if (slice.length > 0 && /[A-Za-z0-9]/.test(slice)) {
      sentences.push(slice);
    }
    start = i + 1;
    while (start < cleaned.length && /\s/.test(cleaned[start])) start += 1;
    i = start - 1;
  }

  const tail = cleaned.slice(start).trim();
  if (tail && /[A-Za-z0-9]/.test(tail)) {
    sentences.push(tail);
  }
  return sentences;
}

export function extractWords(text: string): string[] {
  const matches = stripPlaceholderTokens(text).match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  return matches ?? [];
}

export function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  let w = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
  w = w.replace(/^y/, "");
  const groups = w.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function computeStyleMetrics(text: string): StyleMetrics {
  const sentences = splitSentences(text);
  const words = extractWords(text);
  const wordCount = words.length;
  const sentenceCount = sentences.length;

  if (wordCount === 0 || sentenceCount === 0) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      avgSentenceLength: 0,
      sentenceLengthStdDev: 0,
      burstinessCV: 0,
      shortSentencePct: 0,
      mediumSentencePct: 0,
      longSentencePct: 0,
      openingVariety: 0,
      repeatedOpenings: [],
      typeTokenRatio: 0,
      fleschReadingEase: 0,
      fleschKincaidGrade: 0,
      passiveVoicePct: 0,
      clicheHits: [],
      tripletHits: [],
    };
  }

  const lengths = sentences.map((s) => Math.max(1, extractWords(s).length));
  const mean = lengths.reduce((sum, n) => sum + n, 0) / sentenceCount;
  const variance =
    lengths.reduce((sum, n) => sum + (n - mean) ** 2, 0) / sentenceCount;
  const stdDev = Math.sqrt(variance);
  const burstinessCV = mean > 0 ? stdDev / mean : 0;

  let shortCount = 0;
  let mediumCount = 0;
  let longCount = 0;
  const openingCounts = new Map<string, number>();

  for (let i = 0; i < sentences.length; i++) {
    const len = lengths[i];
    if (len <= 10) shortCount += 1;
    else if (len <= 22) mediumCount += 1;
    else longCount += 1;

    const sw = extractWords(sentences[i]);
    if (sw.length > 0) {
      const first = sw[0].toLowerCase();
      openingCounts.set(first, (openingCounts.get(first) ?? 0) + 1);
    }
  }

  const repeatedOpenings = [...openingCounts.entries()]
    .filter(([, count]) => count >= 2)
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const openingVariety = openingCounts.size / sentenceCount;

  const lowerWords = words.map((w) => w.toLowerCase());
  const typeTokenRatio = new Set(lowerWords).size / wordCount;

  const totalSyllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  const wordsPerSentence = wordCount / sentenceCount;
  const syllablesPerWord = totalSyllables / wordCount;

  const fleschReadingEase =
    206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const fleschKincaidGrade =
    0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;

  const passiveMatches = text.match(PASSIVE_RE) ?? [];
  const passiveVoicePct = Math.min(100, (passiveMatches.length / sentenceCount) * 100);

  const clicheHits: { phrase: string; count: number }[] = [];
  for (const phrase of AI_CLICHES) {
    const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi");
    const matches = text.match(re);
    if (matches && matches.length > 0) {
      clicheHits.push({ phrase, count: matches.length });
    }
  }
  clicheHits.sort((a, b) => b.count - a.count);

  const tripletMatches: string[] = [];
  let tMatch: RegExpExecArray | null;
  const tRe = new RegExp(TRIPLET_RE.source, "g");
  while ((tMatch = tRe.exec(text)) !== null) {
    tripletMatches.push(tMatch[0]);
  }

  return {
    wordCount,
    sentenceCount,
    avgSentenceLength: round(mean, 1),
    sentenceLengthStdDev: round(stdDev, 1),
    burstinessCV: round(burstinessCV, 2),
    shortSentencePct: round((shortCount / sentenceCount) * 100, 1),
    mediumSentencePct: round((mediumCount / sentenceCount) * 100, 1),
    longSentencePct: round((longCount / sentenceCount) * 100, 1),
    openingVariety: round(openingVariety, 2),
    repeatedOpenings,
    typeTokenRatio: round(typeTokenRatio, 2),
    fleschReadingEase: round(Math.max(-20, Math.min(120, fleschReadingEase)), 1),
    fleschKincaidGrade: round(Math.max(0, fleschKincaidGrade), 1),
    passiveVoicePct: round(passiveVoicePct, 1),
    clicheHits,
    tripletHits: tripletMatches.slice(0, 8),
  };
}

export function evaluateStyleWarnings(metrics: StyleMetrics): string[] {
  const warnings: string[] = [];
  if (metrics.clicheHits.length > 0) {
    const list = metrics.clicheHits
      .map((c) => `"${c.phrase}"`)
      .join(", ");
    warnings.push(`Stock transition or AI-favored wording found: ${list}.`);
  }
  if (metrics.sentenceCount >= 5 && metrics.burstinessCV < 0.35) {
    warnings.push(
      `Low sentence-length variety (CV ${metrics.burstinessCV}); mix shorter and longer sentences.`,
    );
  }
  const heavyRepeat = metrics.repeatedOpenings.find((o) => o.count >= 3);
  if (metrics.sentenceCount >= 5 && heavyRepeat) {
    warnings.push(
      `Sentence opening "${heavyRepeat.word}" repeats ${heavyRepeat.count} times.`,
    );
  }
  if (metrics.tripletHits.length >= 2) {
    warnings.push(`Multiple "X, Y, and Z" triplet patterns detected.`);
  }
  return warnings;
}

export function computeBigramOverlap(source: string, candidate: string): number {
  const srcWords = extractWords(source).map((w) => w.toLowerCase());
  const candWords = extractWords(candidate).map((w) => w.toLowerCase());
  if (srcWords.length < 4 || candWords.length < 4) return 0;

  const srcBigrams = new Set<string>();
  for (let i = 0; i < srcWords.length - 1; i++) {
    srcBigrams.add(`${srcWords[i]} ${srcWords[i + 1]}`);
  }
  const candBigrams = new Set<string>();
  for (let i = 0; i < candWords.length - 1; i++) {
    candBigrams.add(`${candWords[i]} ${candWords[i + 1]}`);
  }

  let shared = 0;
  for (const bg of candBigrams) {
    if (srcBigrams.has(bg)) shared += 1;
  }
  return round(shared / Math.max(1, srcBigrams.size), 2);
}

export function detectTemplateOpeners(text: string): string[] {
  const matches = text.match(
    /(?:^|\n)\s*(?:Task|Question|Step|Test)\s+\d+(?:\s+(?:and|&)\s+\d+)?\s+(?:covers|checks|looks\s+at|involves|weighs|deals\s+with|evaluates|analyzes|examines|explains|describes|handles|records)\b/gim,
  );
  return matches ? matches.map((m) => m.trim()) : [];
}

export function describeWritingSample(sample: string): string {
  const trimmed = sample.trim();
  if (!trimmed) return "";
  const metrics = computeStyleMetrics(trimmed);
  const contractions = (
    trimmed.match(/\b(?:don't|doesn't|didn't|can't|couldn't|won't|wouldn't|isn't|aren't|wasn't|weren't|it's|that's|there's|you're|we're|they're|i'm|i've|we've|haven't|hasn't|hadn't|shouldn't)\b/gi) ??
    []
  ).length;
  const contractionRate =
    metrics.wordCount > 0 ? round((contractions / metrics.wordCount) * 100, 1) : 0;

  return [
    `avg sentence length ~${metrics.avgSentenceLength} words`,
    `burstiness CV ~${metrics.burstinessCV}`,
    `mix ${metrics.shortSentencePct}% short / ${metrics.mediumSentencePct}% medium / ${metrics.longSentencePct}% long`,
    `contractions ~${contractionRate}% of words`,
  ].join("; ");
}
