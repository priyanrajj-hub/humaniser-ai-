# HumanizeDoc

HumanizeDoc is a Next.js (App Router) + TypeScript web application that rewrites `.docx`, `.pdf`, `.txt`, and `.md` documents into natural, varied human prose without changing meaning, facts, or technical values.

There is no database. Uploaded documents and generated rewrites are processed in memory and are never stored on the server.

## How the pipeline works

1. **Parse (max 4 MB):** Extracts structured blocks (headings, paragraphs, ordered/unordered lists, tables, and fenced code blocks) using `mammoth` (`.docx`), `unpdf` (`.pdf`), or plain-text/Markdown parsing (`.txt`/`.md`). Code blocks and headings stay locked.
2. **Lock protected items:** Single-pass span-interval locking replaces code, equations/Big-O/array literals, URLs, emails, citations, quoted strings, dates, structured IDs/roll numbers, proper names, and numbers/currency/percentages with collision-free placeholders (`[[HDP_001]]`, ...).
3. **Section-aware chunking:** Groups rewritable prose units by section into 300–500 word chunks and passes the previous chunk's trailing sentences as read-only continuity context.
4. **Rewrite (Gemini API):** Calls Google's current stable free-tier Flash model (`gemini-3.8-flash` by default, configurable via `GEMINI_MODEL`) through a concurrency-limited server-side queue with exponential backoff and jitter on HTTP `429`/transient errors. Rewrites vary sentence length and openings, cut filler/stock transitions/forced triplets/repetitive summaries, match the selected tone (`academic`, `professional`, or `casual`) and optional writing sample cadence, and forbid typos, hidden characters, or lookalike letters.
5. **Verify:**
   - Deterministic checks confirm every placeholder appears verbatim once (no dropped, duplicated, or invented tokens) and no zero-width/bidi/homoglyph characters were introduced.
   - A second Gemini call (`temperature: 0.0`) compares the restored rewrite against the source for meaning preservation, dropped facts, added facts, and altered terms.
   - Failed chunks retry up to **2 times** (3 total attempts) with the exact failure feedback; if still failing, the original text is kept and flagged in the UI.
6. **Review & export:** Side-by-side original vs. rewrite viewer with word-level diff highlights, inline editing, single-paragraph regeneration, deterministic readability/sentence-variety metrics, optional external AI-detector estimates (GPTZero or Sapling), `.docx` export (`docx` library), `.txt`/Markdown export, and copy button.

## Gemini model choice (checked Dec 2026)

Per [Google AI for Developers models](https://ai.google.dev/gemini-api/docs/models) and [pricing](https://ai.google.dev/gemini-api/docs/pricing):

- `gemini-3.8-flash` (default) — current stable free-tier Flash model (`thinkingLevel: "low"`, since `"minimal"` is rejected by `gemini-3.8-flash`).
- `gemini-3.6-flash` — previous-generation stable free-tier Flash model.
- `gemini-3.5-flash-lite` — fastest high-throughput free-tier Flash-Lite model (`gemini-2.5-flash` is deprecated and auto-routes here).

All API keys remain strictly server-side in environment variables.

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

> **Note on external AI detectors:** Commercial detectors (ZeroGPT, GPTZero, Sapling, etc.) evaluate statistical signals such as perplexity, burstiness, transition patterns, and stylometry. No rewriting tool can guarantee a 0% score on every detector across future model updates. HumanizeDoc improves natural cadence and removes predictable AI phrasing transparently, reports deterministic readability/variety metrics, and only displays a detector score when returned by a real configured GPTZero or Sapling API call (labelled `estimate`).

## Environment variables

See [`.env.example`](./.env.example) for the full list of supported variables.
