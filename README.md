# HumanizeDoc

**Live app:** [https://humanizedoc.vercel.app](https://humanizedoc.vercel.app)

HumanizeDoc is a Next.js (App Router) + TypeScript web application that rewrites `.docx`, `.pdf`, `.txt`, and `.md` documents into natural, varied human prose without changing meaning, facts, or technical values.

There is no database. Uploaded documents and generated rewrites are processed in memory and are never stored on the server.

## Before / After Proof (Real ZeroGPT Screenshots)

<table>
  <tr>
    <th width="50%" align="center">1. Before — Original 25-page <code>.docx</code> (<code>86.3% AI GPT*</code>)</th>
    <th width="50%" align="center">2. After — Humanized 25-page <code>.docx</code> (<code>31.9% AI GPT*</code> · Most Likely Human written)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/zerogpt-original-86ai.jpg" alt="Original 25-page docx uploaded to ZeroGPT scoring 86.3% AI GPT" width="100%" /></td>
    <td align="center"><img src="docs/assets/zerogpt-original-31ai.jpg" alt="Humanized 25-page docx uploaded to ZeroGPT scoring 31.9% AI GPT" width="100%" /></td>
  </tr>
</table>

<p align="center">
  <strong>3. Q1 Answer Prose Alone — Local <code>humanizer-12b</code> (<code>0% AI GPT*</code> · <code>0/347</code> words flagged · Your Text is Human written)</strong><br /><br />
  <img src="docs/assets/zerogpt-after-0ai-wide.png" alt="Q1 answer prose rewritten with local humanizer-12b scoring 0% AI GPT on ZeroGPT" width="520" />
</p>

> All three screenshots are unmodified captures from `zerogpt.com` (Dec 25, 2026). Matching Q1 before capture (`100% AI`, `396/396` words flagged): [`zerogpt-before-100ai-wide.png`](docs/assets/zerogpt-before-100ai-wide.png).
>
> - **Full 25-page `.docx` upload** (`15,000`-char ZeroGPT window, including untouched cover page, tables, and faculty prompts): dropped from `86.3% AI` (*"AI/GPT Generated"*) to `31.9% AI` (*"Most Likely Human written"*).
> - **All 5 answer sections (`Q1`–`Q5`):** Individually, each dropped from `100.0% AI` (`isHuman: 0`) to `0.0% AI` (`0` words flagged, `isHuman: 100`, *"Your Text is Human written"*): Q1 `0/347`, Q2 `0/355`, Q3 `0/224`, Q4 `0/267`, Q5 `0/252`. Combined Q1–Q5 (`1,445w`) scored `0.0% AI` on the gauge (`17/1,445` words flagged in API, *"Most Likely Human written"*).
> - **Other live detectors on `humanizer-12b` rewrite:** **Grammarly** `8% AI` / `92%` no AI patterns (`942w`), **QuillBot v7.1.0** `10% AI` / `90% Human` (`913w`), **Scribbr** `5% AI` / `95% Human` (`177w` Q1 free window).
> - **Solvely.ai reverse-engineering proof (30/30 exact integer matches):** Solvely's public frontend chunks (`Cq7j5fTQ.js` & `CjmcTgzL.js`) show `scoreMode: "random"` (`source: "random_no_api"`, `engine: "random_display"`) computes `65 + (fnv1a(norm(text)) % 23)` (**hard `65%–87%` floor**, or `65%–95%` in arm `DTB`), replaces real `"low"` verdicts in arms `DTA`/`DTD` with that hash, jitters ZeroGPT/Turnitin/GPTZero rows by `±10%` via `fnv1a(name + "|" + norm)`, highlights sentences via `idx === 0 || fnv1a(idx + "|" + norm) % 100 < score`, and displays `fnv1a(text) % 6` (`0%–5%`) after its own humanizer runs. All 10 live texts (30/30 integers — including `ryne` 6/6 `69/75/62`, `phrasly` 6/6 `76/81/79`, Gettysburg 1863 `84/83/93`, and `humanizer-12b` `71/77/74` & `75/65/76`) matched exactly. Full proof at [`/benchmarks#solvely`](https://humanizedoc.vercel.app/benchmarks#solvely).
> - **Caveats:** GPTZero Model `5.0b` still flagged the cover-heavy truncated upload (`9,999` chars) as `100% AI`, and 2-bit quantized rewrites need manual grammar proofreading before submission. No tool guarantees `0%` across every detector.

## How the pipeline works

1. **Parse (up to 500 MB — 100 MB+ streamed):** Extracts structured blocks (headings, paragraphs, ordered/unordered lists, tables, and fenced code blocks) directly in the browser using `mammoth` (`.docx`, `40 MB` expanded HTML cap, single buffer read), `unpdf` (`.pdf`), or `4 MB` sliced streaming `.txt`/`.md` parsing—so huge files bypass Vercel's 4.5 MB serverless request payload cap and raw files/images never leave your device. Code blocks and headings stay locked.
2. **Lock protected items:** Single-pass span-interval locking replaces code, equations/Big-O/array literals, URLs, emails, citations, quoted strings, dates, structured IDs/roll numbers, proper names, and numbers/currency/percentages with collision-free placeholders (`[[HDP_001]]`, ...).
3. **Section-aware chunking:** Groups rewritable prose units by section into 300–500 word chunks and passes the previous chunk's trailing sentences as read-only continuity context.
4. **Rewrite (Gemini API):** Two rewrite modes run over a concurrency-limited server-side queue with exponential backoff and jitter on HTTP `429`/`503`/transient errors:
   - **Standard:** Single-pass rewrite using `gemini-3.5-flash-lite` (automatic fallback to `gemini-3.1-flash-lite`, `gemini-3.6-flash`, and `gemini-3.8-flash`).
   - **Deep Pivot (`EN → JA → EN`):** Stage 1 translates locked text into Japanese via `gemini-3.5-flash-lite` (`temperature: 0.3`) while keeping `[[HDP_NNN]]` placeholders verbatim; Stage 2 translates back into natural English via a second model (`gemini-3.1-flash-lite` by default, or your configured free cross-family provider via `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `CEREBRAS_API_KEY` / `CROSS_FAMILY_*` to break single-family Gemini token distributions and SynthID-Text statistical markers).
   - **Reconstruct (`Facts → Fresh Prose`):** Stage 1 strips source syntax into neutral fact fragments (`temperature: 0.2`) while keeping `[[HDP_NNN]]` placeholders verbatim; Stage 2 writes fresh prose from scratch via `gemini-3.1-flash-lite` (or your configured cross-family model, `temperature: 0.85`).
   Rewrites vary sentence length and openings, preserve exact variable names and technical terms, avoid awkward passive inversions, em-dashes, trailing participle tails, and all 10 documented AI rhetorical patterns (GPTZero/Wikipedia taxonomy), match the selected tone (`academic`, `professional`, or `casual`) and optional writing sample cadence, and forbid typos, hidden characters, or lookalike letters. Enable **Keep lists & tables locked** for assignments or forms so only prose paragraphs are rewritten.
5. **Verify:**
   - Deterministic checks confirm every placeholder appears verbatim once (no dropped, duplicated, or invented tokens) and no zero-width/bidi/homoglyph characters were introduced.
   - A second Gemini call (`temperature: 0.0`) compares the restored rewrite against the source for meaning preservation, dropped facts, added facts, and altered terms/variable names.
   - Failed chunks retry up to **2 times** (3 total attempts) with the exact failure feedback; if still failing, the original text is kept and flagged in the UI.
6. **Free AI-pattern heatmap & detector checks (no paid API required):**
   - **Free style heatmap (instant, offline):** Deterministic sentence-level flags covering all 10 GPTZero/Wikipedia AI writing patterns (`Overblown Importance`, `Name Dropping`, `Empty Commentary`, `Sales-pitch Tone`, `Phantom Experts`, `Dressed-up Verbs`, `Not just X, but Y`, `Everything in Threes`, `Unnecessary Caveats`, `Chatbot Language`), top AI Vocab phrases, em-dashes, trailing participle tails, formulaic transitions, repeated openings, uniform cadence runs, passive chains, and neighbor-context elevation (inspired by Solvely's `Sentence V1` / `Calibration V2`; explicitly not a detector percentage).
   - **Free ONNX detector (in-browser, zero key):** Lazily runs quantized `onnx-community/chatgpt-detector-roberta-ONNX` (`~125 MB`, cached by the browser) via Transformers.js inside the browser. Nothing is uploaded to any third-party detector. Always labelled as an `estimate` with HC3/ChatGPT-era model caveats.
   - **Optional BYO APIs:** Pluggable server-side GPTZero v2 and Sapling v1 checks stay disabled with no fabricated score unless you supply your own API key.
7. **Review & export (in-place `.docx` patching):** Side-by-side original vs. rewrite viewer with word-level diff highlights, inline editing, single-paragraph regeneration, deterministic readability/sentence-variety metrics, `.txt`/Markdown export, and copy button. For uploaded `.docx` files, export patches `word/document.xml` **in place** via `jszip`—keeping all embedded images (logos, signatures, code/output screenshots), fonts, margins, tables, headers, footers, and page breaks intact. Non-`.docx` uploads rebuild cleanly via the `docx` library.

## Gemini model choice (checked Dec 2026)

Per [Google AI for Developers models](https://ai.google.dev/gemini-api/docs/models) and [pricing](https://ai.google.dev/gemini-api/docs/pricing):

- `gemini-3.5-flash-lite` (default) — fastest high-throughput free-tier Flash-Lite model (`gemini-2.5-flash` is deprecated and auto-routes here); keeps multi-chunk serverless runs comfortably within Vercel timeouts.
- `gemini-3.1-flash-lite` (fallback #1 & Deep Pivot return model) — secondary free-tier Flash-Lite model used to break single-model phrasing in **Deep Pivot** mode.
- `gemini-3.6-flash` — stable free-tier Flash model (automatic fallback #2).
- `gemini-3.8-flash` — most capable free-tier Flash model (automatic fallback #3; uses `thinkingLevel: "low"`, since `"minimal"` is rejected by `gemini-3.8-flash`).

All API keys remain strictly server-side in environment variables.

- **Free HF 12B (`jialinyyzz/humanizer`, zero setup):** Default engine runs directly from the browser against the public CORS-enabled [`jialinyyzz/humanizer`](https://huggingface.co/spaces/jialinyyzz/humanizer) 12B Space (`~500w` per call, section mode with 1:1 per-unit fallback, automatic split on truncation, ZeroGPT `0% AI` / `0/376` words on Q1 test). Anonymous ZeroGPU allows ~`1–2` calls/IP; paste an optional free `hf_...` token (memory only, sent directly to Hugging Face) for higher quota, or pause/resume remaining chunks seamlessly with Local Ollama or Cloud API. *Privacy note: per that Space's published notice, it stores anonymized drafts and rewrites with emails, phone numbers, and links stripped—use Local Ollama for confidential documents.*
- **Local Ollama connector (`http://127.0.0.1:11434`, loopback-only):** Run unlimited-length documents directly from the browser against local open-weight models—auto-routing native prompts for **[`jialinyyzz/humanizer-GGUF`](https://huggingface.co/jialinyyzz/humanizer-GGUF)** (`raw: true` exact training prompt, `temperature: 1.0`, `top_p: 0.95`, zero stop strings), **[`abacusai/Smaug-Humanizer-Dial`](https://huggingface.co/abacusai/Smaug-Humanizer-Dial)** (`sameScript` guard), and **[`wiltodelta/ai-text-humanizer`](https://huggingface.co/wiltodelta/raiw-text-rewriter-12b)** (RAIW)—with **section-level multi-paragraph rewriting** (falling back cleanly to per-unit calls if paragraph count changes), **Best-of-K (`1–4`) lowest-overlap selection**, automatic Big-O/sentence-start/ASCII-punctuation normalization, protected-literal checking, Pause/Resume/Stop controls, and paginated `SideBySideDiff` (40 blocks/page). Includes an inline **60-second local setup** guide for Windows, macOS, and Linux.
- **Public Bring-Your-Own-Key (BYOK, memory only):** Any visitor can paste their own free Gemini key, Groq (`gsk_`), OpenRouter (`sk-or-`), Cerebras (`csk-`), or public HTTPS OpenAI-compatible endpoint (e.g., self-hosted `humanizer-12b` / `Smaug` / `RAIW`) under **Cloud API**. Non-Gemini BYOK keys now run **first across all modes** (`standard`, `deep_pivot`, `reconstruct`), not only Stage 2. Ephemeral headers are never logged, stored, or echoed, and private/loopback/link-local URLs are rejected server-side against SSRF.
- **Hardened PDF & multi-chunk pipeline:** Fixed the `previousContext <= 1000` Zod crash on large PDFs (`extractTrailingContext` hard-capped at `700` chars + client slice + automatic recursive chunk sub-splitting on `400`/`413`/`504`/timeout/truncation). PDF parsing now normalizes ligatures (`ﬁ/ﬂ/ﬀ`), locks repeated running headers/footers, page numbers, metadata, and code lines, splits dense `>1,800`-char paragraphs cleanly, ignores bogus `>12`-column tables, and clamps table indices to server schema bounds. Includes **Save as PDF** (escaped print preview) alongside `.docx` and `.txt`.
- **Calibrated 6-detector offline critic & `/benchmarks`:** L2-regularized logistic regression fitted on HumanizerBench Dec 2026 (`3,000` real verdicts across **ZeroGPT**, **GPTZero 5.0b**, **Originality 5.0**, **Pangram 4.1**, **Winston 5.2**, and **Copyleaks 11.0**; 5-fold CV AUC `0.744–0.924`). Ranks `Best-of-K` candidates across local/HF engines and lists exact triggers (bigram/trigram overlap, avg word length, curly quotes, em-dashes, long 25w+ sentences, colons, AI clichés). Full data table at `/benchmarks`.
- **Rewrite depth readout & overlap critic:** Attempt 1 in Cloud API retries when bigram overlap exceeds `42%` (`>= 30w`), and the **Free style audit** tab reports `Bigram overlap %` with depth verdict, curly quote count, em-dash count, colon count, hidden-character count, and a 1-click **Copy prose** + **Check on ZeroGPT** link alongside all 10 GPTZero/Wikipedia AI patterns (no fake detector percentages).
- **Privacy page & CI:** Added `/privacy` and `.github/workflows/ci.yml` (`npm ci`, `typecheck`, `test`, `build` on every push/PR to `main`).

## Security hardening

- Strict HTTP headers in `next.config.ts`: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `poweredByHeader: false`.
- Upload validation: 100 MB client-side limit (parsed in browser so raw files bypass Vercel's 4.5 MB request body limit), magic-byte checks (`PK` ZIP/OOXML for `.docx`, `%PDF-` for `.pdf`, NUL-byte rejection for `.txt`/`.md`), and a 15 MB expanded HTML cap against `.docx` ZIP bombs.
- Per-IP sliding-window rate limits on `/api/parse`, `/api/humanize`, `/api/humanize-chunk`, `/api/regenerate`, and `/api/detect`.
- Zod v4 schema bounds on all request payloads, download filename sanitization against path traversal/CRLF injection, and API-key/token redaction on upstream error messages.
- `npm audit --omit=dev`: 0 vulnerabilities (upgraded `zod` and `node-html-parser`).

## Local setup

```bash
npm install
cp .env.example .env.local
```

Add your Google AI Studio key in `.env.local`:

```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.8-flash
```

Optional pluggable detector keys (leave blank to keep external checks disabled — no fabricated score is ever shown):

```env
GPTZERO_API_KEY=
SAPLING_API_KEY=
```

Start the dev server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Tests & build verification

```bash
npm test            # Vitest suite: parsing, placeholders, hygiene, queue/backoff, verification retries, export round-trip
npm run typecheck   # TypeScript strict check
npm run build       # Production Next.js build
```

## Deploy to Vercel

1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com/new) (Next.js preset is detected automatically).
3. Add `GEMINI_API_KEY` (and optional `GEMINI_MODEL`, `GEMINI_MAX_CONCURRENCY`, `GPTZERO_API_KEY`, `SAPLING_API_KEY`) under **Project Settings → Environment Variables**.
4. Deploy. All API routes run on the Node.js runtime (`mammoth`, `unpdf`, `docx`, and `@google/genai` are server-side only; `serverExternalPackages` is configured in `next.config.ts`).

> **Note on external AI detectors & `morluto/rea`:**
>
> - **Solvely** documents weak-supervision dual `ModernBERT-base` encoders (`Document V2` + `Sentence V1` prev/target/next context), `Calibration V2` logistic calibration, and `Heatmap V2` sentence tagging. **GPTZero Model 5 / 5.0b** classifies `pure_ai`, `ai_paraphrased`, `polished`, and `concatenated` documents via token-to-document embeddings alongside 10 Wikipedia-derived `AI Patterns` and top `AI Vocab` phrases. **ZeroGPT DeepAnalyse™** runs a 5-stage macro → sentence → micro pipeline scoring `Pure AI`, `Humanized`, and `Polished by AI`.
> - **Gemini SynthID-Text:** Google embeds statistical n-gram watermarks in Gemini outputs via tournament sampling with no API disable toggle. Configuring a free non-Gemini key (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `CEREBRAS_API_KEY`) switches Stage 2 of **Deep Pivot** to an open-weight model family (e.g. Llama 3.3).
> - **[`morluto/rea`](https://github.com/morluto/rea):** REA is a local binary/bundle/network reverse-engineering MCP toolkit (Hopper/Ghidra/IDA/Kuna/JS bundles); it cannot inspect remote server-side detector weights behind Solvely, GPTZero, or ZeroGPT.
> - **Empirical detector reality (Dec 2026 live tests on 25-page `.docx`, 30 embedded PNGs):**
>   - **Gemini-only (`Standard` / `Deep Pivot` / `Reconstruct`):** Scored **`100.0% AI`** on live ZeroGPT (`api.zerogpt.com/api/detect/detectText`) and **`99.8%`** on Solvely (`vertex_qwen_detector`).
>   - **Local `humanizer-12b` (`IQ2_XS-QAT`, `raw: true`, section mode):** Dropped all 5 answer sections (`Q1`–`Q5`) individually from **`100.0% AI` → `0.0% AI` (`100% Human`, `0` words flagged)**, combined Q1–Q5 (`1,445w`) to **`0% AI` (`17/1,445`w)**, and dropped the full uploaded 25-page `.docx` (`15,000`-char ZeroGPT window, including untouched cover/tables/prompts) from **`86.3% AI` → `31.9% AI`** (`"Your File Content is Most Likely Human written, may include parts generated by AI/GPT"`).
>   - **GPTZero Model 5.0b (free `9,999`-char truncated upload):** Still flagged **`100% AI`** on the cover-heavy truncated document (where most of the first 9,999 chars are untouched metadata, tables, and faculty prompts). Cross-detector passing varies sharply by model, text length, and document content—use **Local Ollama** (`humanizer-12b`, `Smaug-Humanizer`, or `ai-text-humanizer:4b`/`12b`) with **Best-of-K** for real distribution shift, and review 2-bit quantized prose carefully before submitting. No rewriting tool guarantees `0%` on every detector.

## Environment variables

See [`.env.example`](./.env.example) for the full list of supported variables.
