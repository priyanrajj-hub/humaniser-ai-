import type {
  PlaceholderEntry,
  PlaceholderKind,
  PlaceholderLockResult,
  PlaceholderValidationResult,
} from "@/lib/types";
import { PLACEHOLDER_PATTERNS } from "./patterns";

interface Span {
  start: number;
  end: number;
  kind: PlaceholderKind;
  original: string;
}

function choosePrefix(source: string): string {
  let prefix = "HDP";
  while (source.includes(`[[${prefix}_`)) {
    prefix += "X";
  }
  return prefix;
}

function overlaps(spans: Span[], start: number, end: number): boolean {
  for (const s of spans) {
    if (start < s.end && end > s.start) {
      return true;
    }
  }
  return false;
}

export function lockPlaceholders(
  source: string,
  options?: { prefix?: string; startIndex?: number },
): PlaceholderLockResult {
  const prefix = options?.prefix ?? choosePrefix(source);
  const startIndex = options?.startIndex ?? 1;
  const spans: Span[] = [];

  for (const spec of PLACEHOLDER_PATTERNS) {
    const re = spec.regex();
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const start = match.index;
      const end = start + match[0].length;
      if (overlaps(spans, start, end)) continue;
      if (spec.accept && !spec.accept(match, source)) continue;
      spans.push({ start, end, kind: spec.kind, original: match[0] });
    }
  }

  spans.sort((a, b) => a.start - b.start);

  const entries: PlaceholderEntry[] = [];
  let out = "";
  let cursor = 0;

  spans.forEach((span, idx) => {
    const token = `[[${prefix}_${String(startIndex + idx).padStart(3, "0")}]]`;
    out += source.slice(cursor, span.start) + token;
    entries.push({ token, original: span.original, kind: span.kind });
    cursor = span.end;
  });

  out += source.slice(cursor);

  return { protectedText: out, entries, prefix };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function restorePlaceholders(
  text: string,
  entries: PlaceholderEntry[],
): string {
  const restored = entries.length === 0 ? text : (() => {
    let out = text;
    // Restore longest tokens first just in case a prefix overlaps
    const sorted = [...entries].sort((a, b) => b.token.length - a.token.length);
    for (const entry of sorted) {
      const re = new RegExp(escapeRegExp(entry.token), "g");
      out = out.replace(re, () => entry.original);
    }
    return out;
  })();
  // Collapse accidental double period ("N(N+1)/2..") created around a restored token ending in ".", without altering ellipses ("...").
  return restored.replace(/(?<!\.)\.\.(?!\.)/g, ".");
}

/**
 * Replaces em-dashes injected by the LLM when the source unit contained none,
 * running BEFORE placeholder restoration so locked quotes/code are never touched.
 */
export function stripInjectedEmDashes(candidate: string, source: string): string {
  if (!candidate.includes("—") || source.includes("—")) return candidate;
  let out = candidate.replace(
    /([^\s—,;:(])\s*—\s*([^—\n]{1,120}?)\s*—\s*([^\s—.,;:!?)])/g,
    "$1, $2, $3",
  );
  out = out.replace(/\s*—\s*/g, ", ");
  out = out.replace(/,\s*,+/g, ",").replace(/,\s*([.;:!?])/g, "$1");
  return out;
}

/**
 * Normalizes curly smart quotes/apostrophes to straight ASCII quotes/apostrophes.
 * Runs BEFORE placeholder restoration so locked literal quotes stay untouched.
 * Eliminates the empirically measured ZeroGPT Dec 2026 curly-apostrophe cliff
 * (U+2019 vs U+0027) without using hidden Unicode or homoglyphs.
 */
export function normalizeSmartPunctuation(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
}

const PLURAL_TO_SINGULAR = new Map<string, string>([
  ["checks", "check"],
  ["steps", "step"],
  ["items", "item"],
  ["days", "day"],
  ["times", "time"],
  ["records", "record"],
  ["swaps", "swap"],
  ["comparisons", "comparison"],
  ["elements", "element"],
  ["numbers", "number"],
  ["entries", "entry"],
  ["bytes", "byte"],
  ["words", "word"],
  ["characters", "character"],
  ["lines", "line"],
  ["rows", "row"],
  ["columns", "column"],
  ["seconds", "second"],
  ["minutes", "minute"],
  ["hours", "hour"],
  ["operations", "operation"],
  ["iterations", "iteration"],
  ["queries", "query"],
  ["nodes", "node"],
  ["values", "value"],
  ["positions", "position"],
  ["slots", "slot"],
  ["buckets", "bucket"],
  ["pointers", "pointer"],
  ["variables", "variable"],
  ["arrays", "array"],
]);

const COUNT_CONTEXT_BEFORE_ONE_RE =
  /\b(?:takes?|took|needs?|needed|requires?|required|uses?|used|gives?|gave|leaves?|left|holds?|held|keeps?|kept|has|had|in|with|after|just|only|about|around|at|of|for|by|within|under|over|plus|minus|nearly|roughly|exactly|almost|merely|spending|spent|doing|did|does|making|made|total(?:s|ed)?|performs?|performed|runs?|ran|lasts?|lasted|spans?|spanned|costs?|cost|saves?|saved|adds?|added|drops?|dropped)\s+$/i;

const PLURAL_UNIT_RE = new RegExp(
  `(?<![\\d./-])1(\\s+)(${[...PLURAL_TO_SINGULAR.keys()].join("|")})\\b`,
  "gi",
);

/**
 * Fixes singular/plural mismatches around a restored literal "1" placeholder
 * (e.g. "takes 1 checks" -> "takes 1 check") caused by pivoting through
 * languages without grammatical plural inflection such as Japanese.
 * Guarded by a preceding count-context word so labels like "Task 1 checks..." stay untouched.
 */
export function fixSingularCountAgreement(
  text: string,
  entries: PlaceholderEntry[],
): string {
  const hasLiteralOne = entries.some(
    (e) => e.kind === "number" && e.original.trim() === "1",
  );
  if (!hasLiteralOne) return text;

  return text.replace(PLURAL_UNIT_RE, (full, ws: string, noun: string, offset: number) => {
    const before = text.slice(Math.max(0, offset - 24), offset);
    if (!COUNT_CONTEXT_BEFORE_ONE_RE.test(before)) return full;
    const singular = PLURAL_TO_SINGULAR.get(noun.toLowerCase());
    if (!singular) return full;
    const cased = noun[0] === noun[0].toUpperCase()
      ? singular[0].toUpperCase() + singular.slice(1)
      : singular;
    return `1${ws}${cased}`;
  });
}

export function validateAndRestorePlaceholders(
  text: string,
  entries: PlaceholderEntry[],
  prefix: string,
): PlaceholderValidationResult {
  const missing: string[] = [];
  const duplicated: string[] = [];
  const expected = new Set<string>();

  for (const entry of entries) {
    expected.add(entry.token);
    const matches = text.match(new RegExp(escapeRegExp(entry.token), "g"));
    const count = matches ? matches.length : 0;
    if (count === 0) {
      missing.push(entry.token);
    } else if (count > 1) {
      duplicated.push(entry.token);
    }
  }

  const tokenRe = new RegExp(`\\[\\[${escapeRegExp(prefix)}_\\d+\\]\\]`, "g");
  const foundTokens = text.match(tokenRe) ?? [];
  const unknownTokens = [...new Set(foundTokens.filter((t) => !expected.has(t)))];

  const restoredText = restorePlaceholders(text, entries);

  return {
    ok: missing.length === 0 && duplicated.length === 0 && unknownTokens.length === 0,
    missing,
    duplicated,
    unknownTokens,
    restoredText,
  };
}

/**
 * Lock a batch of units using a single shared non-colliding prefix so every
 * placeholder token across the whole chunk is globally unique.
 */
export function lockUnitsPlaceholders(units: { key: string; text: string }[]): {
  prefix: string;
  locked: { key: string; protectedText: string; entries: PlaceholderEntry[] }[];
  allEntries: PlaceholderEntry[];
} {
  const combined = units.map((u) => u.text).join("\n");
  const prefix = choosePrefix(combined);
  let nextIdx = 1;
  const locked: { key: string; protectedText: string; entries: PlaceholderEntry[] }[] = [];
  const allEntries: PlaceholderEntry[] = [];

  for (const unit of units) {
    const res = lockPlaceholders(unit.text, { prefix, startIndex: nextIdx });
    nextIdx += res.entries.length;
    locked.push({
      key: unit.key,
      protectedText: res.protectedText,
      entries: res.entries,
    });
    allEntries.push(...res.entries);
  }

  return { prefix, locked, allEntries };
}
