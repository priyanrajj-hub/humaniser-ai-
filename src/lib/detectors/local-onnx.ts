"use client";

export interface LocalOnnxProgress {
  status: string;
  file?: string;
  progress?: number; // 0..100
}

export interface LocalOnnxResult {
  modelId: string;
  estimatedAiScore: number; // 0..100 percentage from real ONNX model output
  label: "AI-like" | "Mixed" | "Human-like";
  chunks: { excerpt: string; aiScore: number; wordCount: number }[];
  caveat: string;
}

type ClassificationOutput = { label: string; score: number };
type TextClassifier = (
  input: string,
  options?: { truncation?: boolean; max_length?: number },
) => Promise<ClassificationOutput[]>;

let cachedClassifier: TextClassifier | null = null;
let loadingPromise: Promise<TextClassifier> | null = null;

const MODEL_ID = "onnx-community/chatgpt-detector-roberta-ONNX";
const CDN_ESM_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";

function splitIntoWindows(text: string, maxWords = 280): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const windows: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    windows.push(words.slice(i, i + maxWords).join(" "));
  }
  return windows;
}

async function loadClassifier(onProgress?: (p: LocalOnnxProgress) => void): Promise<TextClassifier> {
  if (cachedClassifier) return cachedClassifier;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    onProgress?.({ status: "Loading Transformers.js runtime..." });
    // Indirect dynamic import keeps Turbopack/Vercel bundles clean and runs strictly in-browser.
    const dynamicImport = new Function("url", "return import(url)") as (
      url: string,
    ) => Promise<{
      pipeline: (
        task: string,
        model: string,
        opts?: {
          dtype?: string;
          progress_callback?: (ev: { status?: string; file?: string; progress?: number }) => void;
        },
      ) => Promise<TextClassifier>;
      env?: { allowLocalModels?: boolean };
    }>;

    const mod = await dynamicImport(CDN_ESM_URL);
    if (mod.env) {
      mod.env.allowLocalModels = false;
    }

    const classifier = await mod.pipeline("text-classification", MODEL_ID, {
      dtype: "q8",
      progress_callback: (ev) => {
        onProgress?.({
          status: ev.status ?? "Downloading model...",
          file: ev.file,
          progress: typeof ev.progress === "number" ? Math.round(ev.progress) : undefined,
        });
      },
    });

    cachedClassifier = classifier;
    return classifier;
  })();

  try {
    return await loadingPromise;
  } catch (err) {
    loadingPromise = null;
    throw err;
  }
}

export async function runLocalOnnxDetector(
  text: string,
  onProgress?: (p: LocalOnnxProgress) => void,
): Promise<LocalOnnxResult> {
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error("No text available to analyze.");
  }

  const classifier = await loadClassifier(onProgress);
  const windows = splitIntoWindows(cleaned, 280).slice(0, 20);
  const chunks: LocalOnnxResult["chunks"] = [];

  let weightedAi = 0;
  let totalWords = 0;

  for (let i = 0; i < windows.length; i++) {
    onProgress?.({
      status: `Scoring chunk ${i + 1} of ${windows.length} locally in browser...`,
      progress: Math.round(((i + 1) / windows.length) * 100),
    });

    const win = windows[i];
    const wc = win.split(/\s+/).length;
    const out = await classifier(win, { truncation: true, max_length: 512 });
    const top = Array.isArray(out) ? out[0] : undefined;
    if (!top || typeof top.score !== "number") {
      throw new Error("Unexpected output format from ONNX classifier.");
    }

    // Verified from model config.json: id2label = { "0": "Human", "1": "ChatGPT" }
    const isAiLabel = /chatgpt|ai|fake|generated|label_1/i.test(top.label);
    const aiProb = isAiLabel ? top.score : 1 - top.score;
    const aiScore = Math.round(Math.max(0, Math.min(1, aiProb)) * 1000) / 10;

    chunks.push({
      excerpt: win.length > 160 ? `${win.slice(0, 157)}...` : win,
      aiScore,
      wordCount: wc,
    });
    weightedAi += aiScore * wc;
    totalWords += wc;
  }

  const estimatedAiScore =
    totalWords > 0 ? Math.round((weightedAi / totalWords) * 10) / 10 : 0;

  const label: LocalOnnxResult["label"] =
    estimatedAiScore >= 65
      ? "AI-like"
      : estimatedAiScore >= 35
        ? "Mixed"
        : "Human-like";

  return {
    modelId: MODEL_ID,
    estimatedAiScore,
    label,
    chunks,
    caveat:
      "Free open-source estimate trained on HC3 (ChatGPT vs. human). It runs locally in your browser with no API key, but newer LLMs and technical writing can cause false positives or misses.",
  };
}
