import { lockPlaceholders, normalizeSmartPunctuation, stripInjectedEmDashes } from "@/lib/placeholders";
import { evaluateMultiDetectorCritic } from "@/lib/detectors/multi-critic";
import { computeBigramOverlap, computeStyleMetrics } from "@/lib/style/metrics";
import { checkTextHygiene } from "@/lib/style/hygiene";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

// Exact completion format trained by jialinyyzz/humanizer-GGUF (v2, gemma4 12B QAT).
// Do NOT alter wording, wrap in chat turns, or add stop strings — keep byte-for-byte faithful.
export const HUMANIZER_12B_INSTR =
  "Rewrite the text below so it reads like a person wrote it, not a language model.\n\n" +
  "Reorganize it as you see fit. Vary sentence length on purpose. Cut hedging,\n" +
  "throat-clearing, and any sentence that only announces what comes next.\n" +
  "Prefer the concrete word over the abstract one. It is fine to sound uneven.\n\n" +
  "Every fact, number, unit, date, name and quotation must survive unchanged.";

export const HUMANIZER_12B_SEP = "\n\n### Rewritten:\n\n";

// Exact instruction trained by abacusai/Smaug-Humanizer-Dial (Qwen3.5-9B + DIAL).
export const SMAUG_HUMANIZER_PROMPT =
  "Rewrite the AI-written text below so that it reads as if a person wrote it, in a person's own voice, wording and rhythm.\n\n" +
  "Keep every fact, number, name and quote. Keep the structure and the language of the text. Output only the rewritten text.\n\n" +
  "Text:\n";

// Exact system instruction from wiltodelta/raiw-text-rewriter (gemma4-e4b/12b-v11-2-dpo).
export const RAIW_HUMANIZER_SYSTEM =
  "Rewrite the user's passage into natural, authentic human prose in the same language. Preserve every concrete fact, number, date, percentage, proper noun, technical identifier, polarity, causal claim, and Markdown structure with 100% fidelity. Do not add new facts, omit existing facts, or include preamble.";

export type LocalHumanizerFamily = "humanizer_12b" | "smaug" | "raiw" | "general";

const SCRIPT_RANGES: Array<[string, Array<[number, number]>]> = [
  ["latin", [[0x41, 0x5a], [0x61, 0x7a], [0xc0, 0x24f]]],
  ["greek", [[0x370, 0x3ff]]],
  ["cyrillic", [[0x400, 0x52f]]],
  ["arabic", [[0x600, 0x6ff]]],
  ["hebrew", [[0x590, 0x5ff]]],
  ["devanagari", [[0x900, 0x97f]]],
  ["cjk", [[0x3040, 0x30ff], [0x3400, 0x9fff], [0xac00, 0xd7af]]],
];

export function detectMainScript(text: string): string | null {
  const counts = new Map<string, number>();
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    for (const [name, ranges] of SCRIPT_RANGES) {
      if (ranges.some(([lo, hi]) => code >= lo && code <= hi)) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
        break;
      }
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [name, count] of counts.entries()) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

export function detectHumanizerFamily(modelName: string): LocalHumanizerFamily {
  if (/smaug/i.test(modelName)) return "smaug";
  if (/raiw|ai-text-humanizer|remove-ai-watermarks/i.test(modelName)) return "raiw";
  if (/humanizer/i.test(modelName)) return "humanizer_12b";
  return "general";
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number;
  family?: string;
  parameterSize?: string;
}

/**
 * Allows only local loopback HTTP URLs (127.0.0.1 / localhost / [::1]) so the
 * browser-side Ollama connector cannot be pointed at arbitrary remote hosts.
 */
export function normalizeLocalOllamaUrl(raw: string): string {
  const trimmed = (raw || DEFAULT_OLLAMA_URL).trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid Ollama URL. Use http://127.0.0.1:11434.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Ollama URL must use http:// or https://.");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]") {
    throw new Error(
      "Local Ollama URL must point to 127.0.0.1, localhost, or [::1].",
    );
  }
  return parsed.origin;
}

export function buildHumanizer12bPrompt(draft: string): string {
  return `${HUMANIZER_12B_INSTR}\n\n${draft.trim()}${HUMANIZER_12B_SEP}`;
}

export function stripThinkingTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function scoreLocalCandidate(original: string, candidate: string): {
  score: number;
  overlap: number;
  avgSentenceLength: number;
  tinyFragmentPct: number;
} {
  const overlap = computeBigramOverlap(original, candidate);
  const srcMetrics = computeStyleMetrics(original);
  const candMetrics = computeStyleMetrics(candidate);
  const critic = evaluateMultiDetectorCritic(original, candidate);
  const sents = candidate
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const tinyCount = sents.filter((s) => (s.match(/[a-zA-Z0-9]+/g) ?? []).length <= 4).length;
  const tinyFragmentPct = sents.length > 0 ? tinyCount / sents.length : 0;
  // Combine calibrated 6-detector AI risk (0..1, lower is better) with bigram overlap
  let score = 0.55 * (1 - critic.compositePassScore / 100) + 0.45 * overlap;
  // Penalize overly choppy fragments (e.g. 2-bit quant outputting ~8w avg sentences or 2-word stubs,
  // which hurts readability and GPTZero 5.0b) when the source itself reads in normal sentences.
  if (srcMetrics.sentenceCount >= 3 && srcMetrics.avgSentenceLength >= 12 && candMetrics.avgSentenceLength < 11) {
    score += 0.18;
  }
  if (candMetrics.sentenceCount >= 4 && candMetrics.shortSentencePct > 40) {
    score += 0.12;
  }
  if (sents.length >= 5 && tinyFragmentPct > 0.2) {
    score += 0.14;
  }
  // Penalize excessive colons or remaining AI-cliche transitions (GPTZero 5.0b signals).
  const colonRatio = candMetrics.wordCount > 0 ? ((candidate.match(/:/g) ?? []).length * 100) / candMetrics.wordCount : 0;
  if (colonRatio > 1.2) score += 0.05;
  score += Math.min(0.1, candMetrics.clicheHits.length * 0.025);
  return {
    score,
    overlap,
    avgSentenceLength: candMetrics.avgSentenceLength,
    tinyFragmentPct,
  };
}

export function isDedicatedHumanizerModel(modelName: string): boolean {
  return detectHumanizerFamily(modelName) !== "general";
}

/**
 * Restores canonical uppercase Big-O notation (e.g. o(n) -> O(n), o(log n) -> O(log n))
 * and fixes lowercase line/sentence starts emitted by aggressively quantized 2-bit models.
 */
export function normalizeLocalRewriteFormatting(text: string, source: string): string {
  let out = text.replace(/\bo\s*\(\s*(1|[nNkKmM]|log\s*[nN]|[nN]\s*log\s*[nN]|[nN]\s*\^\s*\d+|[nN]\s*\*\s*[nN]|V\s*\+\s*E)\s*\)/g, (_, inner: string) => {
    const srcHasUpper = /\bO\s*\(/.test(source);
    return `${srcHasUpper ? "O" : "o"}(${inner.replace(/\s+/g, " ").trim()})`;
  });
  out = out
    .replace(/(^|\n)(\d+[.)])([A-Za-z])/g, "$1$2 $3")
    .replace(/(^|\n)([a-z])(?=[a-zA-Z])/g, (_, pre: string, ch: string) => `${pre}${ch.toUpperCase()}`)
    .replace(/([.!?]\s+)([a-z])(?=[a-zA-Z])/g, (_, pre: string, ch: string) => `${pre}${ch.toUpperCase()}`);
  return out;
}

/**
 * Checks that every locked literal (numbers, equations/Big-O, arrays, dates, IDs,
 * URLs, emails, code) from the original text survived intact in the rewrite.
 */
export function findDroppedProtectedLiterals(
  original: string,
  rewritten: string,
): string[] {
  const locked = lockPlaceholders(original);
  const dropped: string[] = [];
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const compact = (s: string) => s.replace(/\s*([,=+\-*/(){}\[\]])\s*/g, "$1").toLowerCase();
  const rewNorm = norm(rewritten);
  const rewLower = rewNorm.toLowerCase();
  const rewCompact = compact(rewritten);
  for (const entry of locked.entries) {
    if (entry.kind === "quote" || entry.kind === "name") continue;
    const needle = norm(entry.original);
    if (!needle) continue;
    if (rewNorm.includes(needle)) continue;
    if (entry.kind === "equation") {
      if (rewLower.includes(needle.toLowerCase())) continue;
      if (rewCompact.includes(compact(needle))) continue;
    }
    dropped.push(needle);
  }
  return [...new Set(dropped)];
}

export async function listLocalOllamaModels(
  baseUrl = DEFAULT_OLLAMA_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<OllamaModelInfo[]> {
  const origin = normalizeLocalOllamaUrl(baseUrl);
  const res = await fetchImpl(`${origin}/api/tags`, { method: "GET" });
  if (!res.ok) {
    throw new Error(`Ollama returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      size?: number;
      details?: { family?: string; parameter_size?: string };
    }>;
  };
  return (data.models ?? [])
    .filter((m) => typeof m.name === "string" && m.name.length > 0)
    .map((m) => ({
      name: m.name as string,
      sizeBytes: typeof m.size === "number" ? m.size : 0,
      family: m.details?.family,
      parameterSize: m.details?.parameter_size,
    }));
}

export async function rewriteBlockWithOllama(params: {
  baseUrl?: string;
  model: string;
  text: string;
  tone?: "academic" | "professional" | "casual";
  writingSample?: string;
  candidates?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  rewrittenText: string;
  droppedLiterals: string[];
  attempts: number;
  bigramOverlap?: number;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const origin = normalizeLocalOllamaUrl(params.baseUrl ?? DEFAULT_OLLAMA_URL);
  const family = detectHumanizerFamily(params.model);
  const srcScript = detectMainScript(params.text);
  const desiredCandidates = Math.max(1, Math.min(4, Math.floor(params.candidates ?? 1)));
  // Always allow at least 2 tries on fact-drop/script-drift; collect up to desiredCandidates faithful outputs and keep the lowest bigram overlap.
  const maxAttempts = Math.max(2, desiredCandidates + 1);
  let lastText = params.text;
  let lastDropped: string[] = [];
  let bestFaithful: { text: string; overlap: number; score: number } | null = null;
  let faithfulCount = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let rawOutput = "";

    if (family === "humanizer_12b") {
      const prompt = buildHumanizer12bPrompt(params.text);
      const res = await fetchImpl(`${origin}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: params.signal,
        body: JSON.stringify({
          model: params.model,
          raw: true,
          stream: false,
          prompt,
          options: {
            temperature: 1.0,
            top_p: 0.95,
            top_k: 0,
            // Empirical ablation on IQ2_XS: min_p=0.03 cuts Cyrillic/broken-tail drift while keeping 0% AI on ZeroGPT;
            // keep repeat_penalty at 1.0 (1.05 collapsed perplexity shift back to 100% AI).
            min_p: 0.03,
            repeat_penalty: 1.0,
            num_ctx: 8192,
            num_predict: 2048,
          },
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama (${params.model}) HTTP ${res.status}.`);
      }
      const data = (await res.json()) as { response?: string };
      rawOutput = stripThinkingTags(data.response ?? "");
    } else if (family === "smaug") {
      const res = await fetchImpl(`${origin}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: params.signal,
        body: JSON.stringify({
          model: params.model,
          stream: false,
          think: false,
          options: {
            temperature: 1.0,
            top_p: 0.95,
            top_k: 64,
            num_ctx: 8192,
            num_predict: 2048,
          },
          messages: [
            { role: "user", content: `${SMAUG_HUMANIZER_PROMPT}${params.text.trim()}` },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama (${params.model}) HTTP ${res.status}.`);
      }
      const data = (await res.json()) as { message?: { content?: string } };
      rawOutput = stripThinkingTags(data.message?.content ?? "");
    } else if (family === "raiw") {
      const res = await fetchImpl(`${origin}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: params.signal,
        body: JSON.stringify({
          model: params.model,
          stream: false,
          think: false,
          options: {
            temperature: 1.0,
            top_p: 0.95,
            num_ctx: 4096,
            num_predict: 2048,
          },
          messages: [
            { role: "system", content: RAIW_HUMANIZER_SYSTEM },
            { role: "user", content: params.text.trim() },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama (${params.model}) HTTP ${res.status}.`);
      }
      const data = (await res.json()) as { message?: { content?: string } };
      rawOutput = stripThinkingTags(data.message?.content ?? "");
    } else {
      const toneLine =
        params.tone === "casual"
          ? "Conversational, natural everyday tone with contractions where natural."
          : params.tone === "professional"
            ? "Direct, plain professional tone without corporate buzzwords."
            : "Clear, grounded student/researcher voice—plain active verbs, no textbook filler.";
      const sampleLine = params.writingSample?.trim()
        ? `\nMatch the rhythm and simplicity of this sample (do not copy its facts):\n"""\n${params.writingSample.trim().slice(0, 1200)}\n"""\n`
        : "";
      const retryNote =
        attempt > 1 && lastDropped.length > 0
          ? `\nIMPORTANT: Your previous draft dropped these exact items—keep EVERY one verbatim: ${lastDropped.join(", ")}.`
          : "";
      const res = await fetchImpl(`${origin}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: params.signal,
        body: JSON.stringify({
          model: params.model,
          stream: false,
          think: false,
          options: {
            temperature: 0.8,
            top_p: 0.92,
            repeat_penalty: 1.08,
            num_ctx: 8192,
            num_predict: 2048,
          },
          messages: [
            {
              role: "system",
              content:
                `Rewrite the passage so it reads naturally like a real person wrote it. ${toneLine}${sampleLine}` +
                " Keep EVERY fact, number, unit, date, array literal, formula, variable name, and Big-O bound verbatim." +
                " Vary sentence length naturally. No em-dashes, no AI buzzwords (furthermore, moreover, additionally, therefore, utilize, comprehensive, robust, crucial, nuanced), no typos, no preamble or commentary." +
                retryNote,
            },
            { role: "user", content: params.text.trim() },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama (${params.model}) HTTP ${res.status}.`);
      }
      const data = (await res.json()) as { message?: { content?: string } };
      rawOutput = stripThinkingTags(data.message?.content ?? "");
    }

    if (!rawOutput) continue;
    // Normalize smart quotes/apostrophes, strip injected em-dashes, fix Big-O/sentence casing, collapse double periods.
    const cleaned = normalizeLocalRewriteFormatting(
      normalizeSmartPunctuation(stripInjectedEmDashes(rawOutput, params.text))
        .replace(/(?<!\.)\.\.(?!\.)/g, ".")
        .trim(),
      params.text,
    );

    // Resample if Smaug/model drifted to another script (e.g. English -> Russian) or injected hidden chars
    const nextScript = detectMainScript(cleaned);
    if (srcScript && nextScript && srcScript !== nextScript) {
      lastDropped = [`script drift (${srcScript} -> ${nextScript})`];
      continue;
    }
    const hygiene = checkTextHygiene(cleaned, params.text);
    if (!hygiene.ok) {
      lastDropped = hygiene.issues;
      continue;
    }

    const dropped = findDroppedProtectedLiterals(params.text, cleaned);
    lastText = cleaned;
    lastDropped = dropped;

    if (dropped.length === 0) {
      faithfulCount += 1;
      const { score, overlap, avgSentenceLength, tinyFragmentPct } = scoreLocalCandidate(params.text, cleaned);
      if (!bestFaithful || score < bestFaithful.score) {
        bestFaithful = { text: cleaned, overlap, score };
      }
      const cohesive = avgSentenceLength >= 10 && tinyFragmentPct <= 0.2;
      // Return early only once we collected enough faithful samples OR achieved a deep, cohesive rewrite.
      if (faithfulCount >= desiredCandidates || (cohesive && overlap <= 0.15 && score <= 0.18)) {
        return {
          rewrittenText: bestFaithful.text,
          droppedLiterals: [],
          attempts: attempt,
          bigramOverlap: bestFaithful.overlap,
        };
      }
    }
  }

  if (bestFaithful) {
    return {
      rewrittenText: bestFaithful.text,
      droppedLiterals: [],
      attempts: maxAttempts,
      bigramOverlap: bestFaithful.overlap,
    };
  }

  return {
    rewrittenText: lastText,
    droppedLiterals: lastDropped,
    attempts: maxAttempts,
  };
}

/**
 * Rewrites a multi-paragraph section together (matching humanizer-12b's best
 * cross-sentence rhythm) when possible, mapping back 1:1 to unit keys.
 * Falls back cleanly to per-unit calls whenever paragraph count changes so
 * .docx layout alignment is never shifted.
 */
export async function rewriteChunkWithOllama(params: {
  baseUrl?: string;
  model: string;
  units: { key: string; text: string }[];
  tone?: "academic" | "professional" | "casual";
  writingSample?: string;
  candidates?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  restoredByKey: Record<string, string>;
  droppedLiterals: string[];
  attempts: number;
  usedSectionMode: boolean;
}> {
  if (params.units.length >= 2 && isDedicatedHumanizerModel(params.model)) {
    const joined = params.units.map((u) => u.text.trim()).join("\n\n");
    const sectionRes = await rewriteBlockWithOllama({
      baseUrl: params.baseUrl,
      model: params.model,
      text: joined,
      tone: params.tone,
      writingSample: params.writingSample,
      candidates: params.candidates,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    const splitParts = sectionRes.rewrittenText
      .split(/\n{2,}/)
      .map((p) => p.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (
      sectionRes.droppedLiterals.length === 0 &&
      splitParts.length === params.units.length
    ) {
      const restoredByKey: Record<string, string> = {};
      for (let i = 0; i < params.units.length; i++) {
        restoredByKey[params.units[i].key] = splitParts[i];
      }
      return {
        restoredByKey,
        droppedLiterals: [],
        attempts: sectionRes.attempts,
        usedSectionMode: true,
      };
    }
  }

  const restoredByKey: Record<string, string> = {};
  const droppedAll: string[] = [];
  let maxAttempts = 1;
  for (const u of params.units) {
    const r = await rewriteBlockWithOllama({
      baseUrl: params.baseUrl,
      model: params.model,
      text: u.text,
      tone: params.tone,
      writingSample: params.writingSample,
      candidates: params.candidates,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    maxAttempts = Math.max(maxAttempts, r.attempts);
    if (r.droppedLiterals.length > 0) {
      restoredByKey[u.key] = u.text;
      droppedAll.push(...r.droppedLiterals);
    } else {
      restoredByKey[u.key] = r.rewrittenText;
    }
  }
  return {
    restoredByKey,
    droppedLiterals: [...new Set(droppedAll)],
    attempts: maxAttempts,
    usedSectionMode: false,
  };
}
