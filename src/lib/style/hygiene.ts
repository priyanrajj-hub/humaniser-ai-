import type { HygieneCheckResult } from "@/lib/types";

const HIDDEN_CHARS: Record<string, string> = {
  "\u200b": "ZERO WIDTH SPACE (U+200B)",
  "\u200c": "ZERO WIDTH NON-JOINER (U+200C)",
  "\u200d": "ZERO WIDTH JOINER (U+200D)",
  "\u200e": "LEFT-TO-RIGHT MARK (U+200E)",
  "\u200f": "RIGHT-TO-LEFT MARK (U+200F)",
  "\u202a": "LTR EMBEDDING (U+202A)",
  "\u202b": "RTL EMBEDDING (U+202B)",
  "\u202c": "POP DIRECTIONAL (U+202C)",
  "\u202d": "LTR OVERRIDE (U+202D)",
  "\u202e": "RTL OVERRIDE (U+202E)",
  "\u2060": "WORD JOINER (U+2060)",
  "\u2061": "FUNCTION APPLICATION (U+2061)",
  "\u2062": "INVISIBLE TIMES (U+2062)",
  "\u2063": "INVISIBLE SEPARATOR (U+2063)",
  "\u2064": "INVISIBLE PLUS (U+2064)",
  "\u2066": "LTR ISOLATE (U+2066)",
  "\u2067": "RTL ISOLATE (U+2067)",
  "\u2068": "FIRST STRONG ISOLATE (U+2068)",
  "\u2069": "POP DIRECTIONAL ISOLATE (U+2069)",
  "\u00ad": "SOFT HYPHEN (U+00AD)",
  "\u180e": "MONGOLIAN VOWEL SEPARATOR (U+180E)",
  "\ufeff": "BYTE ORDER MARK (U+FEFF)",
  "\u034f": "COMBINING GRAPHEME JOINER (U+034F)",
};

// Cyrillic, Greek, and common visual confusables for ASCII Latin letters
const CONFUSABLE_MAP: Record<string, string> = {
  // Cyrillic lowercase
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0443": "y",
  "\u0445": "x",
  "\u0456": "i",
  "\u0455": "s",
  "\u0458": "j",
  "\u04cf": "l",
  // Cyrillic uppercase
  "\u0410": "A",
  "\u0412": "B",
  "\u0415": "E",
  "\u041a": "K",
  "\u041c": "M",
  "\u041d": "H",
  "\u041e": "O",
  "\u0420": "P",
  "\u0421": "C",
  "\u0422": "T",
  "\u0425": "X",
  "\u0406": "I",
  "\u0405": "S",
  "\u0408": "J",
  // Greek uppercase lookalikes
  "\u0391": "A",
  "\u0392": "B",
  "\u0395": "E",
  "\u0396": "Z",
  "\u0397": "H",
  "\u0399": "I",
  "\u039a": "K",
  "\u039c": "M",
  "\u039d": "N",
  "\u039f": "O",
  "\u03a1": "P",
  "\u03a4": "T",
  "\u03a5": "Y",
  "\u03a7": "X",
  // Greek lowercase lookalikes often misused
  "\u03bf": "o",
  "\u03b1": "a",
  "\u03b5": "e",
  "\u03b9": "i",
  "\u03ba": "k",
  "\u03bd": "v",
  "\u03c1": "p",
  // Mathematical fullwidth/stylized Latin check handled via range below
};

function countCharMap(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ch of text) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  return counts;
}

/**
 * Verifies that rewritten text introduced no hidden/zero-width/bidi characters
 * and no Cyrillic/Greek/fullwidth lookalike homoglyphs not present in the source.
 */
export function checkTextHygiene(
  candidate: string,
  source: string,
): HygieneCheckResult {
  const sourceCounts = countCharMap(source);
  const hiddenChars: string[] = [];
  const homoglyphs: string[] = [];
  const issues: string[] = [];

  const seenHidden = new Map<string, number>();
  const seenHomoglyph = new Map<string, number>();

  for (const ch of candidate) {
    const hiddenLabel = HIDDEN_CHARS[ch];
    if (hiddenLabel) {
      const next = (seenHidden.get(ch) ?? 0) + 1;
      seenHidden.set(ch, next);
      if (next > (sourceCounts.get(ch) ?? 0)) {
        hiddenChars.push(hiddenLabel);
      }
      continue;
    }

    const code = ch.codePointAt(0) ?? 0;
    // Fullwidth ASCII letters/digits (FF10-FF5A) or math alphanumeric symbols (1D400-1D7FF)
    const isFullwidthOrMath =
      (code >= 0xff01 && code <= 0xff5e) || (code >= 0x1d400 && code <= 0x1d7ff);

    if (isFullwidthOrMath) {
      const next = (seenHomoglyph.get(ch) ?? 0) + 1;
      seenHomoglyph.set(ch, next);
      if (next > (sourceCounts.get(ch) ?? 0)) {
        homoglyphs.push(`U+${code.toString(16).toUpperCase()}`);
      }
    }
  }

  // Check confusable Cyrillic/Greek letters specifically (either mixed with Latin letters
  // or introduced at higher counts than source)
  const words = candidate.split(/\s+/);
  for (const word of words) {
    const hasAsciiLatin = /[A-Za-z]/.test(word);
    for (const ch of word) {
      const lookalike = CONFUSABLE_MAP[ch];
      if (!lookalike) continue;
      const countInSource = sourceCounts.get(ch) ?? 0;
      const next = (seenHomoglyph.get(ch) ?? 0) + 1;
      seenHomoglyph.set(ch, next);
      if (next > countInSource && (hasAsciiLatin || countInSource === 0)) {
        const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
        homoglyphs.push(`U+${hex} (looks like '${lookalike}')`);
      }
    }
  }

  const uniqHidden = [...new Set(hiddenChars)];
  const uniqHomoglyphs = [...new Set(homoglyphs)];

  if (uniqHidden.length > 0) {
    issues.push(`Introduced hidden control characters: ${uniqHidden.join(", ")}`);
  }
  if (uniqHomoglyphs.length > 0) {
    issues.push(`Introduced lookalike/homoglyph characters: ${uniqHomoglyphs.join(", ")}`);
  }

  return {
    ok: issues.length === 0,
    issues,
    hiddenChars: uniqHidden,
    homoglyphs: uniqHomoglyphs,
  };
}
