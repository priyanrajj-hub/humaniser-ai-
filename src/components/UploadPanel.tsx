"use client";

import { useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { MAX_FILE_BYTES, type ParsedDocument, type RewriteMode, type Tone } from "@/lib/types";
import type { OllamaModelInfo } from "@/lib/llm/ollama-client";

export type ComputeEngine = "hf_space" | "ollama" | "cloud";

export interface ByokConfig {
  geminiKey: string;
  compatKey: string;
  compatUrl: string;
  compatModel: string;
}

interface UploadPanelProps {
  parsedDoc: ParsedDocument | null;
  tone: Tone;
  onToneChange: (tone: Tone) => void;
  mode: RewriteMode;
  onModeChange: (mode: RewriteMode) => void;
  engine: ComputeEngine;
  onEngineChange: (engine: ComputeEngine) => void;
  hfToken: string;
  onHfTokenChange: (token: string) => void;
  hfQuotaPaused: boolean;
  remainingPendingCount: number;
  onResumeRemaining: (overrideEngine?: ComputeEngine) => void;
  ollamaUrl: string;
  onOllamaUrlChange: (url: string) => void;
  ollamaModel: string;
  onOllamaModelChange: (model: string) => void;
  ollamaModels: OllamaModelInfo[];
  ollamaError: string | null;
  isDetectingOllama: boolean;
  onDetectOllama: () => void;
  ollamaCandidates: number;
  onOllamaCandidatesChange: (n: number) => void;
  byok: ByokConfig;
  onByokChange: (next: ByokConfig) => void;
  paragraphsOnly: boolean;
  onParagraphsOnlyChange: (val: boolean) => void;
  writingSample: string;
  onWritingSampleChange: (sample: string) => void;
  onFileSelected: (file: File) => void;
  onPasteSubmitted: (text: string) => void;
  onClearDocument: () => void;
  onRunHumanize: () => void;
  isParsing: boolean;
  isRunning: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  crossFamilyProvider?: string;
  crossFamilyModel?: string;
  error: string | null;
}

const TONE_OPTIONS: { value: Tone; label: string; desc: string }[] = [
  {
    value: "academic",
    label: "Academic",
    desc: "Grounded, analytical prose without stiff filler or slang.",
  },
  {
    value: "professional",
    label: "Professional",
    desc: "Direct, plain business and technical writing.",
  },
  {
    value: "casual",
    label: "Casual",
    desc: "Conversational, clear everyday cadence with natural contractions.",
  },
];

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function countPasteWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed
    .split(/\s+/)
    .filter((tok) => !/^(?:#{1,6}|[-*+]|>{1,}|---+|===+|\|+)$/.test(tok))
    .length;
}

const MODE_OPTIONS: { value: RewriteMode; label: string; desc: string }[] = [
  {
    value: "standard",
    label: "Standard",
    desc: "Fast single-pass rewrite + verify.",
  },
  {
    value: "deep_pivot",
    label: "Deep Pivot",
    desc: "EN → JA → EN across two models.",
  },
  {
    value: "reconstruct",
    label: "Reconstruct",
    desc: "Facts → fresh prose (drops source syntax).",
  },
];

export function UploadPanel({
  parsedDoc,
  tone,
  onToneChange,
  mode,
  onModeChange,
  engine,
  onEngineChange,
  hfToken,
  onHfTokenChange,
  hfQuotaPaused,
  remainingPendingCount,
  onResumeRemaining,
  ollamaUrl,
  onOllamaUrlChange,
  ollamaModel,
  onOllamaModelChange,
  ollamaModels,
  ollamaError,
  isDetectingOllama,
  onDetectOllama,
  ollamaCandidates,
  onOllamaCandidatesChange,
  byok,
  onByokChange,
  paragraphsOnly,
  onParagraphsOnlyChange,
  writingSample,
  onWritingSampleChange,
  onFileSelected,
  onPasteSubmitted,
  onClearDocument,
  onRunHumanize,
  isParsing,
  isRunning,
  geminiConfigured,
  geminiModel,
  crossFamilyProvider,
  crossFamilyModel,
  error,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const validateAndPassFile = (file: File) => {
    setLocalError(null);
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    if (!["docx", "pdf", "txt", "md"].includes(ext)) {
      setLocalError(`Unsupported file ".${ext}". Use .docx, .pdf, .txt, or .md.`);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setLocalError(
        `File is ${formatBytes(file.size)}. Maximum allowed size is 500 MB.`,
      );
      return;
    }
    onFileSelected(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndPassFile(file);
  };

  const activeError = localError ?? error;

  const headingCount =
    parsedDoc?.blocks.filter((b) => b.type === "heading").length ?? 0;
  const listCount =
    parsedDoc?.blocks.filter((b) => b.type === "list_item").length ?? 0;
  const tableCount =
    parsedDoc?.blocks.filter((b) => b.type === "table").length ?? 0;
  const codeCount =
    parsedDoc?.blocks.filter((b) => b.type === "code").length ?? 0;

  return (
    <div className="space-y-6">
      {/* Upload or Paste Card */}
      <div className="rounded-lg border border-line bg-surface p-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-serif text-xl font-medium tracking-tight text-ink">
              1. Source document
            </h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              Files are streamed/parsed directly in your browser (100 MB+ supported, up to 500 MB) and never stored on a server or database.
            </p>
          </div>
          {!parsedDoc && (
            <div className="flex shrink-0 rounded-md border border-line bg-surface-muted p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setPasteMode(false)}
                className={`whitespace-nowrap rounded px-2.5 py-1 transition-colors ${
                  !pasteMode
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Upload file
              </button>
              <button
                type="button"
                onClick={() => setPasteMode(true)}
                className={`whitespace-nowrap rounded px-2.5 py-1 transition-colors ${
                  pasteMode
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Paste text
              </button>
            </div>
          )}
        </div>

        {parsedDoc ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-paper p-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-md border border-line bg-surface p-2 text-accent">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-ink">{parsedDoc.filename}</p>
                <p className="mt-1 text-xs text-ink-muted">
                  {parsedDoc.wordCount.toLocaleString()} words · {plural(parsedDoc.blocks.length, "block")}
                  {parsedDoc.pageCount ? ` · ${plural(parsedDoc.pageCount, "page")}` : ""}
                  {headingCount > 0 ? ` · ${plural(headingCount, "heading")}` : ""}
                  {listCount > 0 ? ` · ${plural(listCount, "list item")}` : ""}
                  {tableCount > 0 ? ` · ${plural(tableCount, "table")}` : ""}
                  {codeCount > 0 ? ` · ${plural(codeCount, "code block")} (locked)` : ""}
                </p>
                {parsedDoc.warnings.length > 0 && (
                  <p className="mt-1 text-xs text-warn-ink">
                    Note: {parsedDoc.warnings[0]}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClearDocument}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              Replace
            </button>
          </div>
        ) : pasteMode ? (
          <div className="space-y-3">
            <textarea
              id="paste-source-text"
              name="paste-source-text"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={8}
              placeholder="Paste text or Markdown (headings, lists, tables, and fenced code blocks are preserved)..."
              className="w-full rounded-md border border-line bg-paper px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-subtle">
                {plural(countPasteWords(pasteText), "word")}
              </span>
              <button
                type="button"
                disabled={isParsing || !pasteText.trim()}
                onClick={() => {
                  setLocalError(null);
                  onPasteSubmitted(pasteText);
                }}
                className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                {isParsing ? "Parsing..." : "Load text"}
              </button>
            </div>
          </div>
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-6 py-10 text-center transition-colors ${
              dragging
                ? "border-accent bg-accent-soft"
                : "border-line-strong bg-paper hover:border-accent"
            }`}
          >
            <input
              id="source-file-upload"
              name="source-file-upload"
              ref={inputRef}
              type="file"
              accept=".docx,.pdf,.txt,.md"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) validateAndPassFile(file);
                e.target.value = "";
              }}
            />
            <Upload className="h-6 w-6 text-ink-muted" />
            <p className="mt-3 text-sm font-medium text-ink">
              {isParsing
                ? "Reading & extracting structure in browser..."
                : "Drop a .docx, .pdf, .txt, or .md file here"}
            </p>
            <p className="mt-1 text-xs text-ink-subtle">
              or click to browse · up to 500 MB (100 MB+ streamed) · keeps headings, lists, and tables
            </p>
          </div>
        )}

        {activeError && (
          <div className="mt-4 rounded-md border border-bad-border bg-bad-bg px-3.5 py-2.5 text-xs text-bad-ink">
            {activeError}
          </div>
        )}
      </div>

      {/* Controls Card */}
      <div className="grid items-start gap-6 rounded-lg border border-line bg-surface p-6 md:grid-cols-2">
        <div className="min-w-0">
          <h2 className="font-serif text-xl font-medium tracking-tight text-ink">
            2. Tone
          </h2>
          <div className="mt-3 space-y-2">
            {TONE_OPTIONS.map((opt) => {
              const selected = tone === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onToneChange(opt.value)}
                  disabled={isRunning}
                  className={`w-full rounded-md border px-3.5 py-2.5 text-left transition-colors disabled:opacity-60 ${
                    selected
                      ? "border-accent bg-accent-soft"
                      : "border-line bg-paper hover:border-line-strong"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-ink">{opt.label}</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full border ${
                        selected
                          ? "border-accent bg-accent"
                          : "border-line-strong bg-surface"
                      }`}
                    />
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">{opt.desc}</p>
                </button>
              );
            })}
          </div>
          <div className="mt-4">
            <span className="block text-xs font-medium text-ink">Engine</span>
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                aria-pressed={engine === "hf_space"}
                disabled={isRunning}
                onClick={() => onEngineChange("hf_space")}
                className={`rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                  engine === "hf_space"
                    ? "border-accent bg-accent-soft"
                    : "border-line bg-paper hover:border-line-strong"
                }`}
              >
                <span className="block text-xs font-medium text-ink">Free HF 12B</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                  ZeroGPU 12B humanizer (0% ZeroGPT on Q1 test). No key needed.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={engine === "ollama"}
                disabled={isRunning}
                onClick={() => onEngineChange("ollama")}
                className={`rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                  engine === "ollama"
                    ? "border-accent bg-accent-soft"
                    : "border-line bg-paper hover:border-line-strong"
                }`}
              >
                <span className="block text-xs font-medium text-ink">Local Ollama</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                  Unlimited, 100% private, offline weights.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={engine === "cloud"}
                disabled={isRunning}
                onClick={() => onEngineChange("cloud")}
                className={`rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                  engine === "cloud"
                    ? "border-accent bg-accent-soft"
                    : "border-line bg-paper hover:border-line-strong"
                }`}
              >
                <span className="block text-xs font-medium text-ink">Cloud API</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                  Gemini or BYOK Groq / OpenRouter / Cerebras.
                </span>
              </button>
            </div>
            {engine === "hf_space" && (
              <div className="mt-2 space-y-2 rounded-md border border-line bg-paper p-3 text-xs">
                <p className="text-[11px] leading-snug text-ink-muted">
                  Runs directly in your browser against the public{" "}
                  <a
                    href="https://huggingface.co/spaces/jialinyyzz/humanizer"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-accent underline underline-offset-2"
                  >
                    jialinyyzz/humanizer
                  </a>{" "}
                  12B Space (~500 words per call, ~25s each). Free anonymous ZeroGPU allows ~1–2 calls per IP.
                </p>
                <div>
                  <label htmlFor="hf-token" className="block text-[11px] font-medium text-ink">
                    Optional free Hugging Face token (unlocks higher ZeroGPU quota · memory only)
                  </label>
                  <input
                    id="hf-token"
                    name="hf-token"
                    type="password"
                    autoComplete="new-password"
                    value={hfToken}
                    onChange={(e) => onHfTokenChange(e.target.value)}
                    disabled={isRunning}
                    placeholder="hf_... (free at huggingface.co/settings/tokens)"
                    className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <p className="text-[10px] leading-snug text-ink-subtle">
                  Privacy notice: per that Space&apos;s policy, it stores anonymized drafts and rewrites (with emails, phones, and links stripped). For private or 10+ page documents, use <strong className="text-ink">Local Ollama</strong>.
                </p>
                {parsedDoc && parsedDoc.wordCount > 1000 && !hfToken.trim() && (
                  <p className="rounded border border-warn-border bg-warn-bg px-2.5 py-1.5 text-[11px] text-warn-ink">
                    This document has {parsedDoc.wordCount.toLocaleString()} words. Anonymous ZeroGPU covers ~600–1,000 words — add a free <code className="font-mono">hf_...</code> token above or switch to <strong className="text-ink">Local Ollama</strong> for unlimited 0%-AI runs.
                  </p>
                )}
              </div>
            )}
            {engine === "ollama" && (
              <div className="mt-2 space-y-2 rounded-md border border-line bg-paper p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ollama-url"
                    name="ollama-url"
                    type="url"
                    value={ollamaUrl}
                    onChange={(e) => onOllamaUrlChange(e.target.value)}
                    disabled={isRunning}
                    placeholder="http://127.0.0.1:11434"
                    className="min-w-0 flex-1 rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isRunning || isDetectingOllama}
                    onClick={onDetectOllama}
                    className="rounded border border-line-strong bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    {isDetectingOllama ? "Checking..." : "Detect models"}
                  </button>
                </div>
                {ollamaModels.length > 0 && (
                  <select
                    id="ollama-model"
                    name="ollama-model"
                    value={ollamaModel}
                    onChange={(e) => onOllamaModelChange(e.target.value)}
                    disabled={isRunning}
                    className="w-full rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  >
                    {ollamaModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                        {m.parameterSize ? ` (${m.parameterSize})` : ""}
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-ink-muted">
                  <label htmlFor="ollama-candidates" className="font-medium text-ink">
                    Best-of-K samples (picks deepest faithful rewrite)
                  </label>
                  <select
                    id="ollama-candidates"
                    name="ollama-candidates"
                    value={ollamaCandidates}
                    onChange={(e) => onOllamaCandidatesChange(Number(e.target.value))}
                    disabled={isRunning}
                    className="rounded border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  >
                    <option value={1}>1 (fastest)</option>
                    <option value={2}>2</option>
                    <option value={3}>3 (recommended)</option>
                    <option value={4}>4 (deepest)</option>
                  </select>
                </div>
                <p className="text-[11px] leading-snug text-ink-subtle">
                  Auto-matches native prompts for <code className="font-mono">humanizer-12b</code>, <code className="font-mono">Smaug-Humanizer</code>, and <code className="font-mono">ai-text-humanizer</code> (RAIW). Runs whole sections together when paragraph counts match for best rhythm.
                </p>
                <details className="min-w-0 rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-ink-muted">
                  <summary className="cursor-pointer font-medium text-ink">
                    60-second local setup (any computer)
                  </summary>
                  <div className="mt-2 min-w-0 space-y-1.5 font-mono text-[10px] leading-relaxed text-ink">
                    <p className="font-sans text-[11px] text-ink-muted">
                      1. Install Ollama (<span className="underline">ollama.com</span>), then pull a free humanizer model:
                    </p>
                    <code className="block break-all rounded bg-paper px-2 py-1">
                      ollama run wiltodelta/ai-text-humanizer:4b
                    </code>
                    <p className="font-sans text-[10px] text-ink-subtle">
                      8 GB GPU options: <code className="break-all">wiltodelta/ai-text-humanizer:4b</code> (4.9 GiB, balanced), <code>humanizer-12b</code> IQ2_XS/IQ3_XXS (strongest on ZeroGPT), or <code className="break-all">abacusai/Smaug-Humanizer-Dial</code> IQ3_M (strongest open-weight rate on GPTZero 5.0b).
                    </p>
                    <p className="font-sans text-[11px] text-ink-muted">
                      2. Allow this site to reach your local Ollama, then restart Ollama:
                    </p>
                    <code className="block break-all rounded bg-paper px-2 py-1">
                      setx OLLAMA_ORIGINS &quot;https://humanizedoc.vercel.app,http://localhost:3000&quot;
                    </code>
                    <p className="break-words font-sans text-[10px] text-ink-subtle">
                      macOS/Linux: <code className="break-all">launchctl setenv OLLAMA_ORIGINS &quot;https://humanizedoc.vercel.app,http://localhost:3000&quot;</code> or export before <code>ollama serve</code>.
                    </p>
                  </div>
                </details>
                {ollamaError && (
                  <p className="text-[11px] text-bad-ink">
                    {ollamaError} If calling from Vercel HTTPS, run in PowerShell then restart Ollama:{" "}
                    <code className="rounded bg-surface px-1 font-mono text-[10px]">
                      setx OLLAMA_ORIGINS &quot;https://humanizedoc.vercel.app,http://localhost:3000&quot;
                    </code>
                  </p>
                )}
              </div>
            )}
          </div>
          {engine === "cloud" && (
          <div className="mt-4">
            <span className="block text-xs font-medium text-ink">Rewrite mode</span>
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {MODE_OPTIONS.map((opt) => {
                const selected = mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onModeChange(opt.value)}
                    disabled={isRunning}
                    aria-pressed={selected}
                    className={`rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                      selected
                        ? "border-accent bg-accent-soft"
                        : "border-line bg-paper hover:border-line-strong"
                    }`}
                  >
                    <span className="block text-xs font-medium text-ink">{opt.label}</span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-snug text-ink-subtle">
              Tip: frontier cloud models rarely beat strict detectors on their own. Add a free Groq/OpenRouter key below or switch to Local Ollama (<code className="font-mono">humanizer-12b</code> / <code className="font-mono">Smaug</code> / <code className="font-mono">ai-text-humanizer</code>) for real distribution shift.
            </p>
            <details className="mt-2 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
              <summary className="cursor-pointer font-medium text-ink">
                Bring your own free key (optional · memory only)
              </summary>
              <div className="mt-2.5 space-y-2">
                <div>
                  <label htmlFor="byok-gemini" className="block text-[11px] font-medium text-ink">
                    Gemini API key (free at aistudio.google.com)
                  </label>
                  <input
                    id="byok-gemini"
                    name="byok-gemini"
                    type="password"
                    autoComplete="new-password"
                    value={byok.geminiKey}
                    onChange={(e) => onByokChange({ ...byok, geminiKey: e.target.value })}
                    disabled={isRunning}
                    placeholder="Optional (uses shared server key if blank)"
                    className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="byok-compat-key" className="block text-[11px] font-medium text-ink">
                    Cross-family / self-hosted key (Groq <code>gsk_</code>, OpenRouter <code>sk-or-</code>, Cerebras <code>csk-</code>)
                  </label>
                  <input
                    id="byok-compat-key"
                    name="byok-compat-key"
                    type="password"
                    autoComplete="new-password"
                    value={byok.compatKey}
                    onChange={(e) => onByokChange({ ...byok, compatKey: e.target.value })}
                    disabled={isRunning}
                    placeholder="Optional Groq / OpenRouter / Cerebras key"
                    className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="byok-compat-url" className="block text-[10px] font-medium text-ink-muted">
                      Custom HTTPS endpoint URL
                    </label>
                    <input
                      id="byok-compat-url"
                      name="byok-compat-url"
                      type="url"
                      autoComplete="off"
                      value={byok.compatUrl}
                      onChange={(e) => onByokChange({ ...byok, compatUrl: e.target.value })}
                      disabled={isRunning}
                      placeholder="https://.../v1/chat/completions"
                      className="mt-0.5 w-full rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="byok-compat-model" className="block text-[10px] font-medium text-ink-muted">
                      Custom model ID
                    </label>
                    <input
                      id="byok-compat-model"
                      name="byok-compat-model"
                      type="text"
                      autoComplete="off"
                      value={byok.compatModel}
                      onChange={(e) => onByokChange({ ...byok, compatModel: e.target.value })}
                      disabled={isRunning}
                      placeholder="e.g. llama-3.3-70b"
                      className="mt-0.5 w-full rounded border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-ink-subtle">
                  Keys stay strictly in browser tab memory (never saved to localStorage, cookies, or logs).
                </p>
              </div>
            </details>
          </div>
          )}
          <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-muted">
            <input
              id="paragraphs-only"
              name="paragraphs-only"
              type="checkbox"
              checked={paragraphsOnly}
              onChange={(e) => onParagraphsOnlyChange(e.target.checked)}
              disabled={isRunning}
              className="mt-0.5 accent-accent"
            />
            <span>
              <span className="font-medium text-ink">Keep lists &amp; tables locked</span> — rewrite prose paragraphs only so instructions, tasks, and test cases stay verbatim (recommended for assignments/forms).
            </span>
          </label>
        </div>

        <div className="flex min-w-0 flex-col">
          <h2 className="font-serif text-xl font-medium tracking-tight text-ink">
            3. Writing sample <span className="text-sm font-sans font-normal text-ink-subtle">(optional)</span>
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Paste 1–2 paragraphs of your own writing so rewrites match your rhythm and phrasing without copying facts.
          </p>
          <textarea
            id="writing-sample"
            name="writing-sample"
            value={writingSample}
            onChange={(e) => onWritingSampleChange(e.target.value)}
            disabled={isRunning}
            rows={6}
            placeholder="Example: We ran binary search on eight sorted IDs. It took three checks for the missing value instead of eight."
            className="mt-3 min-h-[156px] rounded-md border border-line bg-paper px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none disabled:opacity-60"
          />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-[11px] text-ink-subtle">
              {engine === "hf_space"
                ? `Hosted: jialinyyzz/humanizer (12B${hfToken.trim() ? ", token set" : ", anon quota"})`
                : engine === "ollama"
                  ? `Local: ${ollamaModel || "detect Ollama models first"}`
                  : mode === "deep_pivot" || mode === "reconstruct"
                    ? crossFamilyProvider && crossFamilyModel
                      ? `Pipeline: ${geminiModel} → ${mode === "deep_pivot" ? "JA" : "facts"} → ${crossFamilyProvider}:${crossFamilyModel}`
                      : `Pipeline: ${geminiModel} → ${mode === "deep_pivot" ? "JA" : "facts"} → gemini-3.1-flash-lite`
                    : `Model: ${geminiModel}`}
              {engine === "cloud" && !geminiConfigured ? " · GEMINI_API_KEY missing" : ""}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {remainingPendingCount > 0 && !isRunning && (
                <button
                  type="button"
                  onClick={() => onResumeRemaining(hfQuotaPaused ? "cloud" : undefined)}
                  className="rounded-md border border-line-strong bg-surface px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
                >
                  {hfQuotaPaused
                    ? `Finish ${remainingPendingCount} left (Cloud API)`
                    : `Resume ${remainingPendingCount} left`}
                </button>
              )}
              <button
                type="button"
                onClick={onRunHumanize}
                disabled={
                  !parsedDoc ||
                  isRunning ||
                  isParsing ||
                  (engine === "ollama" && !ollamaModel)
                }
                className="rounded-md bg-accent px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isRunning ? "Rewriting & verifying..." : "Humanize document"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
