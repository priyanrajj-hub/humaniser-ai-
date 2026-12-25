import type { Tone } from "@/lib/types";
import { describeWritingSample } from "@/lib/style/metrics";

const TONE_GUIDES: Record<Tone, string> = {
  academic:
    "Academic tone (grounded, plain student/lab-report voice): direct everyday verbs (use, need, keep, take, give, check, sort, shift, count, hit, beat), normal technical terms, zero formal textbook connectors ('Therefore,', 'Alternatively,', 'Thus,', 'Hence,', 'Subsequently,'), zero stiff words ('subsequent', 'additional', 'worthwhile', 'exceeded', 'remained'), zero em-dashes, and zero unnatural thesaurus swaps. Light contractions (it's, doesn't, that's) are fine when they read naturally.",
  professional:
    "Professional tone: crisp, direct business/technical writing. Concrete verbs, uncluttered clauses, natural contractions where they fit cleanly, zero corporate buzzwords or em-dashes.",
  casual:
    "Casual tone: plain, conversational everyday prose. Natural contractions, direct cause-and-effect, relaxed rhythm without forced slang.",
};

export const BANNED_CLICHE_LIST = [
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
  "utilizes",
  "utilizing",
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
  "yields",
  "incurs",
  "incurring",
  "proving",
  "resulting in",
  "outperforms",
  "regarding",
  "confirmed absent",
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
    "You are an experienced human editor cleaning up stiff or repetitive prose so it reads smoothly, naturally, and plainly.",
    "",
    "STRICT FACTUAL, VARIABLE & PLACEHOLDER RULES:",
    "1. Keep 100% of facts, conditions, logic, scope, and edge cases from the source. Add nothing. Drop nothing. Keep exact scope (e.g. an empty search range is NOT an empty list).",
    "2. Keep every technical term and variable name verbatim (e.g., keep 'low', 'high', 'mid', 'a[r]', 'a[w]', 'total', 'average', 'array', 'prefix sum'). Never swap standard technical words for awkward synonyms.",
    "3. Keep every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim, once each, inside the SAME unit key. Never drop, duplicate, rename, split, or invent placeholders.",
    "4. Return the exact same list of unit keys in the exact same order. Do not merge or split units.",
    "5. Never introduce typos, broken grammar, zero-width/invisible Unicode characters, or Cyrillic/Greek lookalike letters.",
    "",
    "NATURALNESS & ANTI-AWKWARDNESS RULES:",
    "6. Prefer plain active voice over awkward passive inversions. NEVER turn a normal sentence into robotic thesaurus-speak (for example, do NOT turn 'total sales' into 'combined weekly figure', 'average sales' into 'mean daily amount', 'reverse order' into 'backward interests the manager', or 'memory cost' into 'memory overhead of the swap process').",
    "7. When a unit is a short heading, label, instruction, or test-case fragment (e.g. 'Normal week with seven days', 'Write a C program to read N IDs'), keep it crisp and idiomatic—do NOT bloat or awkwardly reword it.",
    "8. Actually rework every multi-sentence paragraph — do NOT return source sentences mostly unchanged (avoid keeping >75% identical phrasing). Vary sentence length and openings naturally: pair short direct sentences (4–9 words) with fuller explanatory ones (18–28 words) connected by 'because', 'so', 'when', 'while', or 'if'. Never start 3+ sentences in a row with the same word ('The', 'This', 'For', 'Task') — reorder clauses or merge short neighboring comparisons. When a unit begins with a locked label placeholder (e.g. [[HDP_001]] replacing 'Task 5 (display):'), keep it at the very start followed directly by your rewritten prose.",
    "9. Break repetitive template lead-ins like 'Task 1 covers...', 'Task 2 checks...', 'Task 3 looks at...'. Weave the task reference naturally into the sentence when helpful.",
    "10. Avoid em-dashes (—), excessive colons (':') and semicolons (';'), overly choppy 4–5 word fragments, 'Not just X, but Y' / 'not only ... but also' antitheses, overblown claims, empty commentary, sales-pitch adjectives, phantom-expert phrases ('studies show'), chatbot language, and dangling participle tails (', making...', ', resulting in...', ', requiring...', ', incurring...', ', proving...', ', yielding...'), forced triplets, filler, and repetitive wrap-up sentences. Aim for natural cohesive 16–22 word average sentence length with varied phrasing.",
    `11. Replace banned AI-favored transitions and buzzwords with plain words (utilize→use, comprehensive→full/thorough, robust→reliable/solid, additionally/furthermore/moreover→drop or 'also'): ${BANNED_CLICHE_LIST.join(", ")}.`,
    `12. ${TONE_GUIDES[tone]}`,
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
      `RETRY ${params.attempt - 1}: Your previous rewrite failed checks. Fix EVERY issue below while keeping prose completely natural and plain (no awkward passive voice or thesaurus swaps):`,
      ...params.retryFeedback.map((f) => `- ${f}`),
      "",
    );
  }

  parts.push(
    "SOURCE UNITS TO REWRITE (keep every placeholder token verbatim inside its own unit):",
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

export function buildPivotToJapanesePrompt(): string {
  return [
    "Translate each source unit accurately into natural Japanese.",
    "STRICT RULES:",
    "1. Preserve every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim in ASCII, once each, inside the SAME unit key. Do NOT translate, modify, drop, or duplicate any placeholder.",
    "2. Keep technical identifiers, variable names (e.g. low, high, mid, a[r], a[w]), and exact meanings intact.",
    "3. Return the exact same list of unit keys in the exact same order.",
    '4. Respond strictly with JSON matching: { "units": [ { "key": "...", "text": "..." } ] }.',
  ].join("\n");
}

export function buildPivotToEnglishSystemPrompt(tone: Tone, writingSample?: string): string {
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
    "Translate each Japanese unit into plain, natural, human-sounding English while preserving every fact accurately.",
    "",
    "STRICT FACTUAL, VARIABLE & PLACEHOLDER RULES:",
    "1. Translate every fact, step, condition, scope, and edge case accurately (e.g., an empty search range or 'nothing left' is NOT an empty list). Add NO extra opinions, commentary, or fluff (never add filler remarks like 'It is a mess' or 'Done.'). Drop nothing.",
    "2. Keep every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim, once each, inside the SAME unit key. Never drop, duplicate, rename, or invent placeholders. If a unit begins with a locked label placeholder (like 'Task 5 (display):'), keep it at the very start followed directly by the prose.",
    "3. Keep variable names and standard technical terms exact (low, high, mid, array, prefix sum, linear search, binary search, total, average). Do NOT use LaTeX $...$ math delimiters unless a placeholder holds one.",
    "4. Return the exact same list of unit keys in the exact same order.",
    "5. Zero typos, zero broken grammar, zero hidden/invisible Unicode characters, zero lookalike letters.",
    "",
    "NATURAL ENGLISH RULES:",
    "6. Write as a clear, grounded person explaining the work out loud and lightly cleaning it up to submit. Use plain everyday verbs ('takes', 'needs', 'uses', 'keeps', 'gives', 'checks', 'beat', 'hit', 'costs') instead of stiff textbook verbs ('requires', 'must', 'maintains', 'exceeds', 'remains', 'utilizes'). No awkward passive inversions.",
    "7. Vary sentence lengths strongly: mix short direct remarks (4–8 words) with fuller connected sentences (18–30 words) using 'because', 'when', 'while', 'so', or 'if'. Never start 3+ sentences with the same opener ('For', 'The', 'Task') — reorder clauses or pair comparisons together.",
    "8. Do NOT use em-dashes (—), 'Not just X, but Y' / 'not only ... but also' antitheses, overblown claims, phantom experts ('studies show'), chatbot openers, or trailing ', -ing' participle clauses (', resulting in...', ', requiring...', ', making...', ', allowing...'). Split into two sentences or use 'so'/'and'/'which' instead.",
    "9. Keep any leading locked task label placeholder at the start instead of turning it into 'Displaying 5:' or 'Complexity 7:'. Break repetitive unlabelled 'Task N covers...' lead-ins by varying phrasing naturally.",
    `10. Avoid AI-favored transitions/buzzwords (including formal connectors like 'Therefore,', 'Alternatively,', 'Thus,', 'Hence,' and stiff adjectives like 'additional', 'subsequent', 'worthwhile'): ${BANNED_CLICHE_LIST.join(", ")}.`,
    `11. ${TONE_GUIDES[tone]}`,
    sampleBlock,
    "",
    "OUTPUT FORMAT:",
    'Respond strictly with JSON matching: { "units": [ { "key": "...", "text": "..." } ] }.',
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}

export function buildDeconstructFactsPrompt(): string {
  return [
    "Extract the atomic factual claims inside EACH source unit as short neutral note fragments (separated by '; '). Do NOT copy full English sentences.",
    "STRICT RULES:",
    "1. Preserve every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim in ASCII, once each, inside the SAME unit key. Never drop, duplicate, rename, or invent placeholders.",
    "2. Keep technical identifiers, variable names, edge cases, and logical relationships exact (e.g. empty search range != empty list).",
    "3. Return the exact same list of unit keys in the exact same order.",
    '4. Respond strictly with JSON matching: { "units": [ { "key": "...", "text": "..." } ] }.',
  ].join("\n");
}

export function buildReconstructFromFactsSystemPrompt(
  tone: Tone,
  writingSample?: string,
): string {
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
    "Write fresh, natural prose from scratch using ONLY the factual note fragments inside each unit. Never mimic textbook template skeletons.",
    "",
    "STRICT FACTUAL, VARIABLE & PLACEHOLDER RULES:",
    "1. Include EVERY fact, step, condition, edge case, and exact scope from the unit notes (e.g. empty search range != empty list). Add NO new facts, opinions, or fluff. Drop nothing.",
    "2. Keep every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim, once each, inside the SAME unit key. Never drop, duplicate, rename, or invent placeholders. If a unit begins with a locked label placeholder (like 'Task 5 (display):'), keep it at the very start followed directly by the prose.",
    "3. Keep variable names and standard technical terms exact. Do NOT wrap formulas in LaTeX $...$ delimiters unless a placeholder holds one.",
    "4. Return the exact same list of unit keys in the exact same order.",
    "5. Zero typos, zero broken grammar, zero hidden/invisible Unicode characters, zero lookalike letters.",
    "",
    "FRESH STRUCTURE & VOICE RULES:",
    "6. Reorder clauses and combine or split ideas naturally instead of outputting one rigid sentence per note fragment. Keep any leading locked task label placeholder (e.g. [[HDP_001]] for 'Task 5 (display):') right at the start of the unit. Drop mechanical unlabelled 'Task N covers...' lead-ins.",
    "7. Vary sentence lengths sharply: mix blunt short statements (4–8 words) with fuller connected sentences (18–30 words) using 'because', 'when', 'while', 'so', or 'if'.",
    "8. Do NOT use em-dashes (—), 'Not just X, but Y' antitheses, overblown claims, phantom experts ('studies show'), chatbot openers, or trailing ', -ing' participle clauses.",
    `9. Avoid AI-favored transitions/buzzwords: ${BANNED_CLICHE_LIST.join(", ")}.`,
    `10. ${TONE_GUIDES[tone]}`,
    sampleBlock,
    "",
    "OUTPUT FORMAT:",
    'Respond strictly with JSON matching: { "units": [ { "key": "...", "text": "..." } ] }.',
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}

export function buildVerifySystemPrompt(): string {
  return [
    "You are a strict factual-equivalence verifier comparing original text units against rewritten text units.",
    "Your ONLY job is to decide whether the rewrite preserves 100% of the source meaning with zero omissions, zero fabrications, and zero altered technical terms, variable names, numbers, names, dates, or logic.",
    "",
    "Ignore purely stylistic changes (word order, active/passive voice, sentence splitting/merging, natural clause reordering, moving task labels inside a sentence, synonym substitutions that keep identical meaning).",
    "FLAG a failure (meaningPreserved: false) if ANY of the following occur:",
    "- A fact, step, condition, boundary case, result, or explanation from the source is dropped or weakened.",
    "- A new claim, example, number, opinion, or fact not supported by the source is added.",
    "- A technical term, variable name (e.g., swapping 'high' for 'middle' or 'low' for 'start'), complexity bound, comparison outcome, action verb (e.g., 'reject' vs silently 'ignore'), modifier order (e.g., 'range totals' vs 'total range'), or logical relationship is altered or reversed.",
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
