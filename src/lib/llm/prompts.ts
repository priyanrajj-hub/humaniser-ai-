import type { Tone } from "@/lib/types";
import { describeWritingSample } from "@/lib/style/metrics";

const TONE_GUIDES: Record<Tone, string> = {
  academic:
    "Academic tone (written by a real student or researcher, NOT a textbook generator): plain, clear, direct explanations using everyday verbs (check, find, drop, keep, compare, shift, store) rather than stiff corporate/AI verbs (execute, retrieve, evaluate, analyze, consume, incur, excel, demand). Avoid slang and stay accurate, while still sounding like one human explaining how the code works.",
  professional:
    "Professional tone: crisp, direct business/technical writing. Use concrete verbs, uncluttered clauses, and natural contractions only where they read smoothly. Cut corporate buzzwords and throat-clearing intros.",
  casual:
    "Casual tone: warm, natural everyday writing as one informed person explaining clearly to another. Use natural contractions, plain words, and relaxed sentence rhythm without turning sloppy.",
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
  "excels",
  "retrieve",
  "retrieval",
  "executes",
  "utilizing",
  "yields",
  "incurs",
  "incurring",
  "proving",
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
    "You are rewriting prose so it reads like a real, thoughtful person wrote it from scratch—never like a summary template or LLM output.",
    "",
    "STRICT FACTUAL, VARIABLE & PLACEHOLDER RULES:",
    "1. Use ONLY facts, details, and claims present in the source units. Add nothing. Drop nothing.",
    "2. Preserve every technical term and variable name verbatim (for example keep 'low' and 'high' if the source names 'low' and 'high'—never swap 'high' for 'middle' or change variable names).",
    "3. Keep every placeholder token matching [[PREFIX_NNN]] (for example [[HDP_001]]) EXACTLY verbatim, once each, inside the SAME unit key. Never drop, duplicate, rename, split, or invent placeholders.",
    "4. Return the exact same list of unit keys in the exact same order. Never merge or split units.",
    "5. Never introduce typos, grammar mistakes, zero-width/invisible Unicode characters, or Cyrillic/Greek lookalike letters. Write clean standard prose.",
    "",
    "ANTI-AI-PATTERN & RHYTHM RULES:",
    "6. Force strong sentence-length variety (high burstiness). Inside a multi-sentence unit or across consecutive units, mix crisp short sentences (4–9 words) with genuinely longer, multi-clause sentences (22–34 words) joined naturally with words like 'because', 'when', 'while', 'so', or 'which'. Never turn everything into uniform 10–14 word sentences.",
    "7. Break repeated templates and openings. Never start 2+ sentences in a row with 'The', 'This', 'It', 'For', or a stiff header rewrite like 'Task X analyzes ...'. When a unit begins with a label like 'Task 3 (comparisons):', weave the point straight into a natural sentence (or keep the short label intact once, then vary how the following sentences open).",
    "8. Ban dangling participle tails at the ends of sentences (do NOT write ', making this...', ', placing...', ', incurring...', ', proving...', ', returning...', ', yielding...', ', ensuring...', ', allowing...'). Write direct finite clauses instead ('so X happens', 'and that costs...').",
    "9. Prefer plain concrete verbs over stiff nominalizations ('finding a patient ID' instead of 'patient record retrieval'; 'runs both searches' instead of 'executes both algorithms'; 'takes O(n) time' instead of 'incurring O(n)').",
    "10. Cut filler, forced triplets ('X, Y, and Z' padding), em-dash clutter, passive-voice chains when active voice reads clearer, and repetitive wrap-up sentences.",
    `11. HARD BAN on AI-favored transitions and buzzwords (replace with plain words, e.g. utilize→use, comprehensive→full/thorough, robust→solid/reliable, additionally/furthermore/moreover→drop or "also"): ${BANNED_CLICHE_LIST.join(", ")}.`,
    `12. ${TONE_GUIDES[tone]}`,
    "",
    "STYLE CONTRAST (match the natural rhythm on the right, never the stiff phrasing on the left):",
    "- Stiff/AI: 'Task 3 evaluates comparison counts. For 1025, linear required 1 check and binary required 3. For 1105, linear took 4 while binary took 1. Linear search outperforms binary only near the front.'",
    "- Natural/Human: 'Looking at the comparison counts shows how quickly the gap shifts. Linear search beat binary search on 1025 (1 check vs. 3) because that ID sits at the start, yet it fell behind on 1105 (4 vs. 1), 1300 (8 vs. 4), and the missing ID 1111 (8 vs. 3). Unless the record is near the front, linear search does extra work.'",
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
    "Your ONLY job is to decide whether the rewrite preserves 100% of the source meaning with zero omissions, zero fabrications, and zero altered technical terms, variable names, numbers, names, dates, or logic.",
    "",
    "Ignore purely stylistic changes (word order, active/passive voice, sentence splitting/merging, natural synonym substitutions that keep identical meaning).",
    "FLAG a failure (meaningPreserved: false) if ANY of the following occur:",
    "- A fact, step, condition, boundary case, result, or explanation from the source is dropped or weakened.",
    "- A new claim, example, number, opinion, or fact not supported by the source is added.",
    "- A technical term, variable name (e.g., swapping 'high' for 'middle' or 'low' for 'start'), complexity bound, comparison outcome, or logical relationship is altered or reversed.",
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
