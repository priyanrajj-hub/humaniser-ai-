import { isSafePublicHttpsUrl } from "@/lib/security";
import type { OpenAiCompatProvider } from "./gemini";

export interface ByokOptions {
  apiKeys?: string[];
  crossFamilyProvider?: OpenAiCompatProvider | null;
  preferCrossFamilyAlways?: boolean;
  validationError?: string;
}

/**
 * Extracts optional visitor-supplied BYOK credentials from ephemeral HTTPS
 * request headers. Never logged, never persisted, never echoed in errors.
 * Custom OpenAI-compatible URLs must pass public-HTTPS SSRF validation.
 */
export function extractByokOptions(req: Request): ByokOptions {
  const geminiKey = req.headers.get("x-humanize-gemini-key")?.trim();
  const compatKey = req.headers.get("x-humanize-compat-key")?.trim();
  const compatUrl = req.headers.get("x-humanize-compat-url")?.trim();
  const compatModel = req.headers.get("x-humanize-compat-model")?.trim();

  if (geminiKey && geminiKey.length > 300) {
    return { validationError: "Invalid Gemini API key header." };
  }
  if (compatKey && compatKey.length > 300) {
    return { validationError: "Invalid provider API key header." };
  }

  let crossFamilyProvider: OpenAiCompatProvider | undefined;
  if (compatUrl) {
    if (!isSafePublicHttpsUrl(compatUrl)) {
      return {
        validationError:
          "Custom endpoint URL must be a public https:// address (private/loopback hosts blocked).",
      };
    }
    if (!compatModel) {
      return { validationError: "Custom endpoint requires a model name." };
    }
    crossFamilyProvider = {
      name: "custom",
      baseUrl: compatUrl,
      apiKey: compatKey || "none",
      model: compatModel.slice(0, 120),
    };
  } else if (compatKey) {
    if (compatKey.startsWith("gsk_")) {
      crossFamilyProvider = {
        name: "groq",
        baseUrl: "https://api.groq.com/openai/v1/chat/completions",
        apiKey: compatKey,
        model: compatModel?.slice(0, 120) || "llama-3.3-70b-versatile",
      };
    } else if (compatKey.startsWith("sk-or-")) {
      crossFamilyProvider = {
        name: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1/chat/completions",
        apiKey: compatKey,
        model: compatModel?.slice(0, 120) || "meta-llama/llama-3.3-70b-instruct:free",
        extraHeaders: { "X-Title": "HumanizeDoc" },
      };
    } else if (compatKey.startsWith("csk-")) {
      crossFamilyProvider = {
        name: "cerebras",
        baseUrl: "https://api.cerebras.ai/v1/chat/completions",
        apiKey: compatKey,
        model: compatModel?.slice(0, 120) || "llama-3.3-70b",
      };
    } else {
      return {
        validationError:
          "Recognized free key prefixes: gsk_ (Groq), sk-or- (OpenRouter), csk- (Cerebras). For other providers, enter an https:// URL and model name.",
      };
    }
  }

  return {
    apiKeys: geminiKey ? [geminiKey] : undefined,
    crossFamilyProvider,
    // When a visitor explicitly supplies a non-Gemini key/endpoint, honor it first
    // across ALL rewrite modes rather than silently falling back to shared Gemini.
    preferCrossFamilyAlways: Boolean(crossFamilyProvider),
  };
}
