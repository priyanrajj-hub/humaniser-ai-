import { lockPlaceholders } from "@/lib/placeholders";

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

export function isDedicatedHumanizerModel(modelName: string): boolean {
  return /humanizer/i.test(modelName);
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
  for (const entry of locked.entries) {
    if (entry.kind === "quote" || entry.kind === "name") continue;
    const needle = entry.original.trim();
    if (!needle) continue;
    if (!rewritten.includes(needle)) {
      dropped.push(needle);
    }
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
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  rewrittenText: string;
  droppedLiterals: string[];
  attempts: number;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const origin = normalizeLocalOllamaUrl(params.baseUrl ?? DEFAULT_OLLAMA_URL);
  const dedicated = isDedicatedHumanizerModel(params.model);
  const maxAttempts = 2;
  let lastText = params.text;
  let lastDropped: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let rawOutput = "";

    if (dedicated) {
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
            min_p: 0,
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
    // Collapse accidental double periods ("N(N+1)/2..") without touching ellipses
    const cleaned = rawOutput.replace(/(?<!\.)\.\.(?!\.)/g, ".").trim();
    const dropped = findDroppedProtectedLiterals(params.text, cleaned);
    lastText = cleaned;
    lastDropped = dropped;

    if (dropped.length === 0) {
      return { rewrittenText: cleaned, droppedLiterals: [], attempts: attempt };
    }
  }

  return {
    rewrittenText: lastText,
    droppedLiterals: lastDropped,
    attempts: maxAttempts,
  };
}
