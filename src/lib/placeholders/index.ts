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
  let restored = text;
  // Restore longest tokens first just in case a prefix overlaps
  const sorted = [...entries].sort((a, b) => b.token.length - a.token.length);
  for (const entry of sorted) {
    const re = new RegExp(escapeRegExp(entry.token), "g");
    restored = restored.replace(re, () => entry.original);
  }
  return restored;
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
