import type { Tone } from "@/lib/types";
import { describeWritingSample } from "@/lib/style/metrics";

const TONE_GUIDES: Record<Tone, string> = {
  academic:
    "Academic tone: clear, grounded, analytical prose suited for university coursework or papers. Use direct active verbs where natural, keep domain terminology exact, skip stiff boilerplate and empty hedging, and avoid chatty slang or forced contractions.",
  professional:
    "Professional tone: crisp, direct business/technical writing. Favor concrete verbs, uncluttered clauses, and natural contractions only where they read smoothly. Cut corporate buzzwords and throat-clearing intros.",
  casual:
    "Casual tone: warm, natural everyday writing as one informed person explaining clearly to another. Use natural contractions, plain words, and relaxed sentence rhythm without turning sloppy or adding slang that wasn't warranted.",
};

export const BANNED_CLICHE_LIST = [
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
  "overall,",
  "it is important to note",
  "it is worth noting",
  "it should be noted",
  "delve",
  "tapestry",
  "landscape",
  "realm",
  "testament to",
  "pivotal",
  "paramount",
  "underscore",
  "leverage",
  "utilize",
  "facilitate",
  "multifaceted",
  "comprehensive",
  "seamless",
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
  "in today's world",
  "plays a crucial role",
];

export function buildRewriteSystemPrompt(tone: Tone, writingSample?: string): string {
  const sampleTrimmed = writingSample?.trim() ?? "";
  const sampleBlock = sampleTrimmed
    ? [
        "",
        "USER WRITING SAMPLE (match its sentence rhythm, word simplicity, and voice without copying its facts):",
        `Measured cadence profile: ${describeWritingSample(sampleTrimmed)}`,
        '"""',
        sampleTrimmed.slice(0, 2000),
        '"""',
      ].join("\n")
    : "";

  return [
    "You are an editor who rewrites text into natural, plain, unmistakably human prose while keeping every fact exact.",
    "",
    "STRICT FACTUAL & PLACEHOLDER RULES:",
    "1. Use ONLY facts, details, and claims present in the source units. Add nothing. Drop nothing. Do not invent examples, caveats, opinions, or conclusions.",
    "2. Keep every placeholder token matching [[PREFIX_NNN]] (for example [[HDP_001]]) EXACTLY as written, character for character, inside the SAME unit key. Never drop, duplicate, rename, translate, split, or invent placeholders.",
    "3. Return the exact same list of unit keys in the exact same order. Do not merge or split units.",
    "4. Never introduce typos, grammar mistakes, slang fillers, zero-width/invisible Unicode characters, or Cyrillic/Greek lookalike letters. Standard clean ASCII/Unicode prose only.",
    "",
    "HUMAN PROSE & CADENCE RULES:",
    "5. Break uniform rhythm. Mix short, sharp sentences (4–10 words) with fuller, multi-clause sentences (18–32 words). Avoid writing three consecutive sentences of similar length.",
    "6. Vary sentence openings naturally. Do not start consecutive sentences with the same word or template (for example repeated 'The...', 'This...', 'It...', or 'Task X: ...' scaffolds).",
    "7. Replace flat, textbook phrasing and predictable collocations with plain, concrete wording and direct cause-and-effect structure.",
    "8. Cut filler, throat-clearing phrases, forced triplets ('X, Y, and Z' padding), em-dash clutter, passive-voice chains when active voice reads better, and repetitive wrap-up sentences at the end of paragraphs.",
    `9. Never use stock AI transitions or buzzwords: ${BANNED_CLICHE_LIST.join(", ")}.`,
    `10. ${TONE_GUIDES[tone]}`,
    sampleBlock,
    "",
    "OUTPUT FORMAT:",
    'Respond strictly with JSON matching: { "units": [ { "key": "...", "text": "..." } ] }.',
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}

export function buildRewriteUserPrompt(params: {
  units: { key: string; protectedText: string }[];
  previousContext?: string;
  retryFeedback?: string[];
  attempt: number;
}): string {
  const parts: string[] = [];

  if (params.previousContext?.trim()) {
    parts.push(
      "PREVIOUS SECTION ENDING (read-only continuity context — DO NOT include or rewrite this):",
      params.previousContext.trim(),
      "",
    );
  }

  if (params.attempt > 1 && params.retryFeedback && params.retryFeedback.length > 0) {
    parts.push(
      `RETRY ${params.attempt - 1}: Your previous rewrite failed verification. Fix EVERY issue below while keeping prose natural and varied:`,
      ...params.retryFeedback.map((f) => `- ${f}`),
      "",
    );
  }

  parts.push(
    "SOURCE UNITS TO REWRITE (keep every placeholder token intact inside its own unit):",
    JSON.stringify(
      {
        units: params.units.map((u) => ({ key: u.key, text: u.protectedText })),
      },
      null,
      2,
    ),
  );

  return parts.join("\n");
}

export function buildVerifySystemPrompt(): string {
  return [
    "You are a strict factual-equivalence verifier comparing original text units against rewritten text units.",
    "Your ONLY job is to decide whether the rewrite preserves 100% of the source meaning with zero omissions, zero fabrications, and zero altered technical terms, numbers, names, dates, or logic.",
    "",
    "Ignore purely stylistic changes (word order, active/passive voice, sentence splitting/merging, synonym substitutions that keep identical meaning).",
    "FLAG a failure (meaningPreserved: false) if ANY of the following occur:",
    "- A fact, step, condition, boundary case, result, or explanation from the source is dropped or weakened.",
    "- A new claim, example, number, opinion, or fact not supported by the source is added.",
    "- A technical term, complexity bound, comparison outcome, variable, or logical relationship is reversed or changed.",
    "- A placeholder value or key entity no longer maps to the right concept.",
    "",
    "Return strict JSON matching:",
    '{ "meaningPreserved": boolean, "droppedFacts": string[], "addedFacts": string[], "alteredTerms": string[], "reason": string }',
    "Keep each array concise (max 5 items) and empty when meaningPreserved is true.",
  ].join("\n");
}

export function buildVerifyUserPrompt(
  pairs: { key: string; original: string; rewritten: string }[],
): string {
  return [
    "Compare each original unit with its rewritten version:",
    JSON.stringify({ units: pairs }, null, 2),
  ].join("\n");
}
