import type { Tone } from "@/lib/types";
import { describeWritingSample } from "@/lib/style/metrics";

const TONE_GUIDES: Record<Tone, string> = {
  academic:
    "Academic tone (written by a real student in their own words, not a textbook or LLM): plain, direct, concrete verbs (check, spot, drop, keep, compare, shift, count, hit). Vary formality slightly the way a real student writes when explaining code they ran—never stiff nominalizations (no retrieve/retrieval, executes, incurs, evaluates, leverages, utilizes, weighs the trade-off, excels).",
  professional:
    "Professional tone: crisp, direct business/technical writing. Concrete verbs, uncluttered clauses, natural contractions where they fit cleanly, zero corporate buzzwords or throat-clearing intros.",
  casual:
    "Casual tone: warm, plain everyday speech put neatly on the page. Natural contractions, direct cause-and-effect, uneven human rhythm, zero slang padding.",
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
    "You are rewriting each source unit from scratch in a genuine human voice—NOT doing synonym swaps or light edits. If a draft shares most of the source phrasing or repeats the same sentence skeleton, it fails.",
    "",
    "STRICT FACTUAL, VARIABLE & PLACEHOLDER RULES:",
    "1. Keep 100% of facts, conditions, logic, and edge cases from the source. Add nothing. Drop nothing.",
    "2. Keep every technical term and variable name verbatim (e.g., keep 'low', 'high', 'mid', 'a[r]', 'a[w]'—never swap 'high' for 'middle').",
    "3. Keep every placeholder token matching [[PREFIX_NNN]] (e.g. [[HDP_001]]) EXACTLY verbatim, once each, inside the SAME unit key. Never drop, duplicate, rename, split, or invent placeholders.",
    "4. Return the exact same list of unit keys in the exact same order. Do not merge or split units.",
    "5. Never introduce typos, broken grammar, zero-width/invisible Unicode characters, or Cyrillic/Greek lookalike letters.",
    "",
    "STRUCTURAL REWRITE & ANTI-DETECTION RULES:",
    "6. Rebuild the sentence structure from the ground up: flip clause order (lead with the result, constraint, or edge case instead of the textbook setup), combine choppy lines into one flowing thought, or split a bloated line into a tight punchy claim followed by a concrete explanation.",
    "7. NEVER mirror the source word-for-word or copy long phrases (>4 consecutive non-placeholder words). Rewrite even short prose sentences cleanly.",
    "8. BAN template openers across consecutive units. Never write 'Task 1 covers...', 'Task 2 checks...', 'Task 3 looks at...', 'Task 4 analyzes...', 'Task 5 involves...', or 'Task 6 weighs...'. When a source starts with a label like 'Task 3 (comparisons):', weave the reference naturally into the sentence or vary how you phrase it each time (e.g., start with the finding and put '(Task 3)' near the end or inside the clause).",
    "9. Break uniform rhythm aggressively: mix blunt 4–8 word statements right next to longer 22–34 word explanatory sentences linked naturally with 'because', 'if', 'unless', 'since', 'though', or 'which'.",
    "10. Never end sentences with dangling participle tails (', making...', ', placing...', ', incurring...', ', proving...', ', yielding...', ', turning into...', ', meaning...', ', leaving us with...'). Use plain finite clauses instead.",
    "11. Avoid repeating the same opening word ('The', 'This', 'For', 'Task', 'When', 'It') in back-to-back sentences.",
    `12. HARD BAN on AI-favored transitions and buzzwords (replace with plain words: utilize→use, comprehensive→full/thorough, robust→solid/reliable, additionally/furthermore/moreover→drop or 'also'): ${BANNED_CLICHE_LIST.join(", ")}.`,
    "13. Cut forced triplets ('X, Y, and Z' padding), em-dash clutter, passive chains, and neat wrap-up sentences.",
    `14. ${TONE_GUIDES[tone]}`,
    "",
    "GOOD REWRITE EXAMPLES (notice how the skeleton itself changes, not just synonyms):",
    "- Source: 'Task 3 (comparisons): For 1025, linear took 1 check and binary took 3. For 1105, linear took 4 and binary took 1. For 1300, linear took 8 and binary took 4. For 1111, which is not there, linear took 8 and binary took 3. So linear wins only when the ID is near the front.'",
    "  Good: 'Linear search only pulled ahead on 1025 (1 check vs. 3) because it sat at the very front. Once I moved to 1105 (4 vs. 1), 1300 (8 vs. 4), and the missing ID 1111 (8 vs. 3), binary search needed fewer checks every single time (Task 3).'",
    "- Source: 'An e-commerce warehouse maintains product serial numbers ranging from 1 to N. During inventory verification, one product serial number is missing, while another serial number has been entered twice due to a data-entry error.'",
    "  Good: 'Serial numbers in the warehouse run from 1 up to N, so each slot should show up once. One typing slip leaves a gap and prints another number twice.'",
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
      `RETRY ${params.attempt - 1}: Your previous rewrite failed checks. Fix EVERY issue below while keeping 100% of facts, variable names, and placeholders exact:`,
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

export function buildVerifySystemPrompt(): string {
  return [
    "You are a strict factual-equivalence verifier comparing original text units against rewritten text units.",
    "Your ONLY job is to decide whether the rewrite preserves 100% of the source meaning with zero omissions, zero fabrications, and zero altered technical terms, variable names, numbers, names, dates, or logic.",
    "",
    "Ignore purely stylistic changes (word order, active/passive voice, sentence splitting/merging, natural clause reordering, moving task labels inside a sentence, synonym substitutions that keep identical meaning).",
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
