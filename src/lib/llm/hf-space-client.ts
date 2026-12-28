import { normalizeSmartPunctuation, stripInjectedEmDashes } from "@/lib/placeholders";
import { checkTextHygiene } from "@/lib/style/hygiene";
import {
  detectMainScript,
  findDroppedProtectedLiterals,
  normalizeLocalRewriteFormatting,
  scoreLocalCandidate,
} from "./ollama-client";

export const HF_HUMANIZER_SPACE_ORIGIN = "https://jialinyyzz-humanizer.hf.space";

export class HfSpaceQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HfSpaceQuotaError";
  }
}

interface HfHumanizePayload {
  text?: string;
  copy_rate?: number;
  missing_numbers?: string[];
  added_numbers?: string[];
  truncated?: boolean;
  seconds?: number;
}

function parseGradioSse(raw: string): { result?: HfHumanizePayload; error?: string } {
  let currentEvent = "";
  let lastError = "";
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "null") continue;
    if (currentEvent === "error") {
      try {
        const parsed = JSON.parse(payload) as { error?: string; message?: string; title?: string };
        lastError =
          parsed.error ||
          parsed.message ||
          parsed.title ||
          "Hugging Face Space returned an error.";
      } catch {
        lastError = payload.slice(0, 240);
      }
      continue;
    }
    if (currentEvent === "complete" || currentEvent === "") {
      try {
        const parsed = JSON.parse(payload) as unknown;
        if (Array.isArray(parsed) && parsed[0] && typeof parsed[0] === "object") {
          const obj = parsed[0] as HfHumanizePayload;
          if (typeof obj.text === "string") {
            return { result: obj };
          }
        }
      } catch {
        // Ignore non-JSON heartbeat lines
      }
    }
  }
  return lastError ? { error: lastError } : { error: "Unexpected response from Hugging Face Space." };
}

function isQuotaError(msg: string, status?: number): boolean {
  if (status === 429) return true;
  return /zerogpu|quota exceeded|runs limit|rate limit|too many requests/i.test(msg);
}

/**
 * Calls the public jialinyyzz/humanizer 12B Hugging Face Space directly from the browser
 * (CORS-enabled for https://humanizedoc.vercel.app). Optional free Hugging Face token
 * increases free ZeroGPU quota and stays strictly in browser tab memory.
 */
async function callHfHumanizerOnce(params: {
  draft: string;
  hfToken?: string;
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
}): Promise<HfHumanizePayload> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = params.hfToken?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let initRes = await params.fetchImpl(`${HF_HUMANIZER_SPACE_ORIGIN}/gradio_api/call/v2/humanize`, {
    method: "POST",
    headers,
    signal: params.signal,
    body: JSON.stringify({ draft: params.draft }),
  });

  if (initRes.status === 404 || initRes.status === 405) {
    initRes = await params.fetchImpl(`${HF_HUMANIZER_SPACE_ORIGIN}/gradio_api/call/humanize`, {
      method: "POST",
      headers,
      signal: params.signal,
      body: JSON.stringify({ data: [params.draft] }),
    });
  }

  if (!initRes.ok) {
    const body = await initRes.text().catch(() => "");
    if (isQuotaError(body, initRes.status)) {
      throw new HfSpaceQuotaError(
        "Public ZeroGPU free quota reached. Paste a free Hugging Face token (hf_...), switch to Local Ollama, or finish remaining chunks via Cloud API.",
      );
    }
    throw new Error(`HF Space HTTP ${initRes.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
  }

  const initJson = (await initRes.json()) as { event_id?: string };
  const eventId = initJson.event_id;
  if (!eventId) {
    throw new Error("HF Space did not return a job event ID.");
  }

  const sseHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const sseRes = await params.fetchImpl(
    `${HF_HUMANIZER_SPACE_ORIGIN}/gradio_api/call/humanize/${encodeURIComponent(eventId)}`,
    { method: "GET", headers: sseHeaders, signal: params.signal },
  );
  if (!sseRes.ok) {
    const body = await sseRes.text().catch(() => "");
    if (isQuotaError(body, sseRes.status)) {
      throw new HfSpaceQuotaError(
        "Public ZeroGPU free quota reached. Paste a free Hugging Face token (hf_...), switch to Local Ollama, or finish remaining chunks via Cloud API.",
      );
    }
    throw new Error(`HF Space stream HTTP ${sseRes.status}`);
  }

  const rawSse = await sseRes.text();
  const parsed = parseGradioSse(rawSse);
  if (parsed.error) {
    if (isQuotaError(parsed.error)) {
      throw new HfSpaceQuotaError(
        "Public ZeroGPU free quota reached. Paste a free Hugging Face token (hf_...), switch to Local Ollama, or finish remaining chunks via Cloud API.",
      );
    }
    throw new Error(parsed.error);
  }
  if (!parsed.result || !parsed.result.text?.trim()) {
    throw new Error("HF Space returned an empty rewrite.");
  }
  return parsed.result;
}

export async function rewriteBlockWithHfSpace(params: {
  text: string;
  hfToken?: string;
  maxAttempts?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  rewrittenText: string;
  droppedLiterals: string[];
  attempts: number;
  truncated: boolean;
  bigramOverlap?: number;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const srcScript = detectMainScript(params.text);
  const maxAttempts = Math.max(1, Math.min(2, params.maxAttempts ?? 1));

  let lastText = params.text;
  let lastDropped: string[] = [];
  let truncated = false;
  let bestFaithful: { text: string; overlap: number; score: number } | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const payload = await callHfHumanizerOnce({
      draft: params.text.trim(),
      hfToken: params.hfToken,
      signal: params.signal,
      fetchImpl,
    });
    truncated = Boolean(payload.truncated);

    const cleaned = normalizeLocalRewriteFormatting(
      normalizeSmartPunctuation(stripInjectedEmDashes(payload.text ?? "", params.text))
        .replace(/(?<!\.)\.\.(?!\.)/g, ".")
        .trim(),
      params.text,
    );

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

    if (dropped.length === 0 && !truncated) {
      const { score, overlap } = scoreLocalCandidate(params.text, cleaned);
      if (!bestFaithful || score < bestFaithful.score) {
        bestFaithful = { text: cleaned, overlap, score };
      }
      if (overlap <= 0.25 || attempt === maxAttempts) {
        return {
          rewrittenText: bestFaithful.text,
          droppedLiterals: [],
          attempts: attempt,
          truncated: false,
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
      truncated: false,
      bigramOverlap: bestFaithful.overlap,
    };
  }

  return {
    rewrittenText: lastText,
    droppedLiterals: lastDropped,
    attempts: maxAttempts,
    truncated,
  };
}

/**
 * Rewrites a chunk (~520 words max) through the public jialinyyzz/humanizer 12B Space
 * in one call for best cross-sentence rhythm and minimal ZeroGPU quota usage.
 * If paragraph count changes or output truncates, falls back to per-unit calls so
 * .docx/PDF alignment never shifts.
 */
export async function rewriteChunkWithHfSpace(params: {
  units: { key: string; text: string }[];
  hfToken?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  restoredByKey: Record<string, string>;
  droppedLiterals: string[];
  attempts: number;
  usedSectionMode: boolean;
  truncated: boolean;
}> {
  if (params.units.length >= 2) {
    const joined = params.units.map((u) => u.text.trim()).join("\n\n");
    const sectionRes = await rewriteBlockWithHfSpace({
      text: joined,
      hfToken: params.hfToken,
      maxAttempts: 1,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    const splitParts = sectionRes.rewrittenText
      .split(/\n{2,}/)
      .map((p) => p.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (
      !sectionRes.truncated &&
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
        truncated: false,
      };
    }
    if (sectionRes.truncated) {
      return {
        restoredByKey: {},
        droppedLiterals: sectionRes.droppedLiterals,
        attempts: sectionRes.attempts,
        usedSectionMode: false,
        truncated: true,
      };
    }
  }

  const restoredByKey: Record<string, string> = {};
  const droppedAll: string[] = [];
  let maxAttempts = 1;
  for (const u of params.units) {
    const r = await rewriteBlockWithHfSpace({
      text: u.text,
      hfToken: params.hfToken,
      maxAttempts: 1,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    maxAttempts = Math.max(maxAttempts, r.attempts);
    if (r.truncated) {
      return {
        restoredByKey,
        droppedLiterals: droppedAll,
        attempts: maxAttempts,
        usedSectionMode: false,
        truncated: true,
      };
    }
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
    truncated: false,
  };
}
