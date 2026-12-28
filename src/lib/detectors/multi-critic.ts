/**
 * Offline multi-detector critic calibrated via L2-regularized logistic regression
 * on HumanizerBench Dec 2026 (n = 500 paired AI->rewritten texts x 6 detectors = 3,000 verdicts).
 *
 * Explicitly an OFFLINE HEURISTIC ESTIMATE for guiding Best-of-K selection and
 * targeted retries — never presented as a live commercial API verdict.
 */

export type CalibratedDetectorId =
  | "zerogpt"
  | "gptzero"
  | "originality"
  | "pangram"
  | "winston"
  | "copyleaks";

export interface DetectorCriticEntry {
  id: CalibratedDetectorId;
  label: string;
  modelVersion: string;
  passProbability: number; // 0..100 predicted chance of passing (raw_score >= 0.5)
  cvAuc: number;
  cvAcc: number;
  passesInBench: string;
}

export interface MultiDetectorCriticReport {
  sampled: boolean;
  detectors: DetectorCriticEntry[];
  compositePassScore: number; // 0..100 weighted toward stricter detectors
  features: {
    bigramOverlapPct: number;
    trigramOverlapPct: number;
    avgSentenceWords: number;
    sentenceCV: number;
    short8Pct: number;
    long25Pct: number;
    ttr: number;
    avgWordLen: number;
    clichePer100w: number;
    curlyCount: number;
    emDashCount: number;
    colonCount: number;
    lenRatio: number;
  };
  fixes: string[];
}

interface ModelSpec {
  label: string;
  modelVersion: string;
  passes: number;
  n: number;
  cvAuc: number;
  cvAcc: number;
  means: number[];
  stds: number[];
  weights: number[];
  bias: number;
  compositeWeight: number;
}

const MAX_CRITIC_CHARS = 180_000;

const SHARED_MEANS = [
  0.18833, 0.09804, 20.5546, 0.48974, 0.14288, 0.32103, 0.57118, 5.01182,
  0.23722, 0.52376, 0.11477, 0.238, 0.16132, 0.03423, 0.57395, 0.80089, 1.15676,
];

const SHARED_STDS = [
  0.12737, 0.10185, 6.33828, 0.15868, 0.14896, 0.20914, 0.05585, 0.40698,
  0.34016, 0.65338, 0.10413, 0.49706, 0.31715, 0.12588, 1.01329, 0.13455, 0.18399,
];

const MODELS: Record<CalibratedDetectorId, ModelSpec> = {
  zerogpt: {
    label: "ZeroGPT",
    modelVersion: "live Dec 2026",
    passes: 19,
    n: 500,
    cvAuc: 0.852,
    cvAcc: 0.784,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -1.80309, -1.01078, 0.30458, 0.01212, -0.22655, 0.02257, -0.42672,
      -0.91658, -0.1368, -0.26679, -0.12197, 0.28291, 0.04018, -0.36456,
      -1.06528, 0.14696, -0.35025,
    ],
    bias: -2.73498,
    compositeWeight: 0.3,
  },
  gptzero: {
    label: "GPTZero",
    modelVersion: "5.0b (2026-11-04)",
    passes: 210,
    n: 500,
    cvAuc: 0.897,
    cvAcc: 0.814,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -1.43249, -0.80638, -0.37437, 0.19436, 0.26562, -0.27766, -0.70298,
      -0.43618, 0.1029, 0.06622, 0.14393, -0.27437, -0.16548, -0.07678,
      -0.02474, 0.29943, -0.13693,
    ],
    bias: -0.4708,
    compositeWeight: 0.25,
  },
  originality: {
    label: "Originality.ai",
    modelVersion: "model-5.0",
    passes: 122,
    n: 500,
    cvAuc: 0.897,
    cvAcc: 0.824,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -1.92655, -0.70774, 0.12712, 0.2529, 0.13827, -0.03621, 0.21009,
      -0.73671, -0.00828, -0.07485, 0.11791, -0.01097, -0.24004, -0.51562,
      0.32589, -0.32433, -0.21743,
    ],
    bias: -1.34424,
    compositeWeight: 0.2,
  },
  pangram: {
    label: "Pangram",
    modelVersion: "pangram-4.1",
    passes: 165,
    n: 500,
    cvAuc: 0.924,
    cvAcc: 0.844,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -1.97919, -1.15908, 0.25454, 0.31455, -0.19147, -0.31723, -0.15871,
      -0.24516, -0.25078, 0.28829, -0.13004, 0.0888, -0.28784, -0.62763,
      0.11694, -0.08759, -0.42684,
    ],
    bias: -1.29184,
    compositeWeight: 0.15,
  },
  winston: {
    label: "Winston AI",
    modelVersion: "5.2",
    passes: 484,
    n: 500,
    cvAuc: 0.783,
    cvAcc: 0.85,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -0.728, -0.92381, 0.30509, 0.17363, -0.03147, 0.27345, 0.05136,
      -0.60926, 0.51314, 0.25357, -0.17591, -0.29835, 0.11794, 0.03286,
      0.50465, -0.27131, 1.59591,
    ],
    bias: 1.94865,
    compositeWeight: 0.05,
  },
  copyleaks: {
    label: "Copyleaks",
    modelVersion: "v11.0",
    passes: 463,
    n: 500,
    cvAuc: 0.744,
    cvAcc: 0.766,
    means: SHARED_MEANS,
    stds: SHARED_STDS,
    weights: [
      -0.25905, -0.69961, -0.34087, 0.01985, -0.0369, -0.24889, -0.74323,
      -0.42682, 0.24338, 0.18376, 0.58087, -0.33982, 0.06111, -0.1737,
      0.50715, 0.33953, -0.15118,
    ],
    bias: 1.11015,
    compositeWeight: 0.05,
  },
};

const CRITIC_CLICHES = [
  "furthermore", "moreover", "additionally", "consequently", "subsequently",
  "nonetheless", "nevertheless", "therefore", "thus", "hence",
  "in conclusion", "in summary", "it is important to note", "it is worth noting",
  "delve", "tapestry", "landscape", "testament to", "pivotal", "paramount",
  "underscore", "leverage", "utilize", "facilitate", "multifaceted",
  "comprehensive", "seamless", "robust", "cutting-edge", "nuanced",
  "intricate", "cornerstone", "synergy", "holistic", "foster", "crucial",
  "vital", "not just", "not only",
];

const CONTRACTION_RE =
  /\b(?:don['\u2019]t|doesn['\u2019]t|didn['\u2019]t|can['\u2019]t|couldn['\u2019]t|won['\u2019]t|wouldn['\u2019]t|isn['\u2019]t|aren['\u2019]t|wasn['\u2019]t|weren['\u2019]t|it['\u2019]s|that['\u2019]s|there['\u2019]s|you['\u2019]re|we['\u2019]re|they['\u2019]re|i['\u2019]m|i['\u2019]ve|we['\u2019]ve|haven['\u2019]t|hasn['\u2019]t|hadn['\u2019]t|shouldn['\u2019]t)\b/gi;

const PASSIVE_RE =
  /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|shown|found|given|taken|seen|made|done|kept|written|built|sent|held|known|chosen|broken|drawn|driven)\b/gi;

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+(?:['\u2019-][a-z0-9]+)*/g) ?? [];
}

function sentencesOf(text: string): string[] {
  const s = text.replace(/\s+/g, " ").trim();
  if (!s) return [];
  const parts = s.split(/(?<=[.!?])\s+/).map((p) => p.trim()).filter((p) => wordsOf(p).length >= 1);
  return parts.length > 0 ? parts : [s];
}

function ngramSet(ws: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i <= ws.length - n; i++) {
    out.add(ws.slice(i, i + n).join(" "));
  }
  return out;
}

function sigmoid(z: number): number {
  if (z > 35) return 1;
  if (z < -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function evaluateMultiDetectorCritic(
  originalText: string,
  rewrittenText: string,
): MultiDetectorCriticReport {
  const sampled =
    originalText.length > MAX_CRITIC_CHARS || rewrittenText.length > MAX_CRITIC_CHARS;
  const src = originalText.slice(0, MAX_CRITIC_CHARS);
  const out = rewrittenText.slice(0, MAX_CRITIC_CHARS);

  const sw = wordsOf(src);
  const ow = wordsOf(out);
  const nw = Math.max(1, ow.length);
  const sents = sentencesOf(out);
  const ns = Math.max(1, sents.length);
  const lens = sents.map((s) => Math.max(1, wordsOf(s).length));
  const mean = lens.reduce((a, b) => a + b, 0) / ns;
  const std = Math.sqrt(lens.reduce((a, x) => a + (x - mean) ** 2, 0) / ns);
  const cv = mean > 0 ? std / mean : 0;
  const short8 = lens.filter((x) => x <= 8).length / ns;
  const long25 = lens.filter((x) => x >= 25).length / ns;
  const ttr = new Set(ow).size / nw;
  const avgWordLen = ow.reduce((a, w) => a + w.length, 0) / nw;

  const sb2 = ngramSet(sw, 2);
  const ob2 = ngramSet(ow, 2);
  const sb3 = ngramSet(sw, 3);
  const ob3 = ngramSet(ow, 3);
  let shared2 = 0;
  for (const g of ob2) if (sb2.has(g)) shared2 += 1;
  let shared3 = 0;
  for (const g of ob3) if (sb3.has(g)) shared3 += 1;
  const bgOv = sb2.size > 0 ? shared2 / sb2.size : 0;
  const tgOv = sb3.size > 0 ? shared3 / sb3.size : 0;

  const outLow = out.toLowerCase();
  let cliches = 0;
  for (const c of CRITIC_CLICHES) {
    const m = outLow.match(new RegExp(`\\b${escapeRe(c)}\\b`, "g"));
    if (m) cliches += m.length;
  }
  const contr = (out.match(CONTRACTION_RE) ?? []).length;
  const passive = (out.match(PASSIVE_RE) ?? []).length;
  const colons = (out.match(/:/g) ?? []).length;
  const semis = (out.match(/;/g) ?? []).length;
  const emDashes = (out.match(/\u2014/g) ?? []).length;
  const curly = (out.match(/[\u2018\u2019\u201c\u201d]/g) ?? []).length;
  const openers = sents.map((s) => wordsOf(s)[0]).filter(Boolean);
  const openerVariety = openers.length > 0 ? new Set(openers).size / openers.length : 0;
  const lenRatio = Math.min(2, nw / Math.max(1, sw.length));

  const x = [
    bgOv,
    tgOv,
    mean,
    cv,
    short8,
    long25,
    ttr,
    avgWordLen,
    (cliches * 100) / nw,
    (contr * 100) / nw,
    passive / ns,
    (colons * 100) / nw,
    (semis * 100) / nw,
    (emDashes * 100) / nw,
    (curly * 100) / nw,
    openerVariety,
    lenRatio,
  ];

  const ids: CalibratedDetectorId[] = [
    "zerogpt",
    "gptzero",
    "originality",
    "pangram",
    "winston",
    "copyleaks",
  ];
  let weightedSum = 0;
  let weightTotal = 0;
  const detectors: DetectorCriticEntry[] = ids.map((id) => {
    const spec = MODELS[id];
    let z = spec.bias;
    for (let j = 0; j < x.length; j++) {
      z += spec.weights[j] * ((x[j] - spec.means[j]) / spec.stds[j]);
    }
    const passPct = Math.round(sigmoid(z) * 1000) / 10;
    weightedSum += passPct * spec.compositeWeight;
    weightTotal += spec.compositeWeight;
    return {
      id,
      label: spec.label,
      modelVersion: spec.modelVersion,
      passProbability: passPct,
      cvAuc: spec.cvAuc,
      cvAcc: spec.cvAcc,
      passesInBench: `${spec.passes}/${spec.n}`,
    };
  });

  const fixes: string[] = [];
  if (bgOv > 0.25) {
    fixes.push(
      `Bigram overlap is ${Math.round(bgOv * 100)}% (top driver across all 6 detectors — target <= 15%). Use Free HF 12B or Local Ollama (humanizer-12b / Smaug).`,
    );
  }
  if (tgOv > 0.12) {
    fixes.push(
      `Trigram overlap is ${Math.round(tgOv * 100)}% (target <= 5%). Reorder clauses and break copied phrase runs.`,
    );
  }
  if (curly > 0) {
    fixes.push(
      `Found ${curly} curly quote${curly === 1 ? "" : "s"}/apostrophe${curly === 1 ? "" : "s"} — replace with straight ASCII ' and " (strong ZeroGPT signal).`,
    );
  }
  if (emDashes > 0) {
    fixes.push(
      `Found ${emDashes} em-dash${emDashes === 1 ? "" : "es"} (—) — strong Pangram & Originality signal. Replace with commas or periods.`,
    );
  }
  if (avgWordLen > 5.2) {
    fixes.push(
      `Average word length is ${avgWordLen.toFixed(2)} chars — swap abstract/long words for plain shorter equivalents (target ~4.5–4.9).`,
    );
  }
  if (long25 > 0.35) {
    fixes.push(
      `${Math.round(long25 * 100)}% of sentences are >= 25 words — split dense sentences (GPTZero & Pangram penalty).`,
    );
  }
  if (cliches > 0) {
    fixes.push(`Found ${cliches} stock AI transition/buzzword hit${cliches === 1 ? "" : "s"} — replace with plain everyday wording.`);
  }
  if (colons > 0 && (colons * 100) / nw > 1.0) {
    fixes.push(`High colon density (${colons}) — rewrite label-heavy clauses into normal prose sentences.`);
  }
  if (lenRatio < 0.78) {
    fixes.push(`Output shrank to ${Math.round(lenRatio * 100)}% of source length — keep full detail (Winston penalty).`);
  }

  return {
    sampled,
    detectors,
    compositePassScore: Math.round((weightedSum / Math.max(0.01, weightTotal)) * 10) / 10,
    features: {
      bigramOverlapPct: Math.round(bgOv * 1000) / 10,
      trigramOverlapPct: Math.round(tgOv * 1000) / 10,
      avgSentenceWords: Math.round(mean * 10) / 10,
      sentenceCV: Math.round(cv * 100) / 100,
      short8Pct: Math.round(short8 * 1000) / 10,
      long25Pct: Math.round(long25 * 1000) / 10,
      ttr: Math.round(ttr * 100) / 100,
      avgWordLen: Math.round(avgWordLen * 100) / 100,
      clichePer100w: Math.round(((cliches * 100) / nw) * 100) / 100,
      curlyCount: curly,
      emDashCount: emDashes,
      colonCount: colons,
      lenRatio: Math.round(lenRatio * 100) / 100,
    },
    fixes,
  };
}
