import type { PlaceholderKind } from "@/lib/types";

export interface PatternSpec {
  kind: PlaceholderKind;
  regex: () => RegExp;
  accept?: (match: RegExpExecArray, source: string) => boolean;
}

const NON_NAME_WORDS = new Set([
  "The",
  "This",
  "That",
  "These",
  "Those",
  "Here",
  "There",
  "When",
  "Where",
  "While",
  "After",
  "Before",
  "During",
  "Since",
  "Because",
  "Although",
  "However",
  "Therefore",
  "Moreover",
  "Furthermore",
  "Additionally",
  "Consequently",
  "Finally",
  "First",
  "Second",
  "Third",
  "Task",
  "Tasks",
  "Test",
  "Tests",
  "Case",
  "Cases",
  "Question",
  "Answer",
  "Answers",
  "Expected",
  "Output",
  "Input",
  "Sample",
  "Normal",
  "Empty",
  "Single",
  "Given",
  "Invalid",
  "Valid",
  "Total",
  "Average",
  "Maximum",
  "Minimum",
  "Linear",
  "Binary",
  "Time",
  "Space",
  "Auxiliary",
  "Complexity",
  "Best",
  "Worst",
  "Both",
  "Each",
  "Every",
  "Some",
  "Many",
  "Most",
  "Such",
  "Only",
  "Also",
  "Still",
  "Even",
  "Just",
  "Note",
  "For",
  "From",
  "With",
  "Into",
  "Over",
  "Under",
  "Using",
  "Original",
  "Reversed",
  "Rotated",
  "Array",
  "Missing",
  "Duplicate",
  "Position",
  "Search",
]);

function isAtSentenceStart(source: string, index: number): boolean {
  if (index === 0) return true;
  const before = source.slice(0, index);
  return /(?:^|[.!?\n]\s*|\:\s+)$/.test(before);
}

/**
 * Ordered highest-precedence first. Earlier matches reserve character spans so
 * later patterns never overlap or split atomic items (like Big-O or URLs).
 */
export const PLACEHOLDER_PATTERNS: PatternSpec[] = [
  // 1. Fenced code blocks
  {
    kind: "code",
    regex: () => /```[\s\S]*?```|~~~[\s\S]*?~~~/g,
  },
  // 2. Display & inline LaTeX equations
  {
    kind: "equation",
    regex: () =>
      /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)(?:[^$\n\\]|\\.)+?(?<!\s)\$(?![A-Za-z0-9])/g,
    accept: (match) => {
      const value = match[0];
      // Avoid capturing two separate currency values like "$10 and $20"
      if (value.startsWith("$") && !value.startsWith("$$")) {
        const inner = value.slice(1, -1);
        if (/^\d[\d,.]*\s+(?:and|or|to|per|vs\.?|versus)\s+/i.test(inner)) {
          return false;
        }
        if (/\s/.test(inner) && !/[\\=+\-*/^_{}()<>]/.test(inner)) {
          return false;
        }
      }
      return true;
    },
  },
  // 3. Inline code spans
  {
    kind: "code",
    regex: () => /`[^`\n]+`/g,
  },
  // 4. URLs
  {
    kind: "url",
    regex: () => /\b(?:https?:\/\/|www\.)[^\s<>()\[\]]+(?:[^\s<>()\[\].,;:!?'"])/gi,
  },
  // 5. Emails
  {
    kind: "email",
    regex: () => /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  // 6. Citations: numeric brackets [1], [1, 2], [1-3] and author-year (Smith, 2024)
  {
    kind: "citation",
    regex: () =>
      /\[\d{1,4}(?:\s*[-–,]\s*\d{1,4})*\]|\((?:[A-Z][A-Za-z'-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z'-]+|\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:;\s*[A-Z][A-Za-z'-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z'-]+|\s+et\s+al\.?)?,?\s*\d{4}[a-z]?)*)\)/g,
  },
  // 7. Quoted text (double quotes, length >= 2 inside quotes)
  {
    kind: "quote",
    regex: () => /"[^"\n]{2,240}"|“[^”\n]{2,240}”/g,
  },
  // 7b. Leading task/step colon labels (e.g., "Task 5 (maximum and minimum):",
  //     "Task 1 and 2 (prefix array):", "Task 5, empty input:") so the LLM never
  //     mangles them into "Maximum and minimum for 5:" or "Displaying 5:".
  {
    kind: "id",
    regex: () =>
      /^(?:Tasks?\s+\d+(?:\s*(?:and|&|,)\s*\d+)*(?:\s*\([^)\n]{1,60}\))?(?:\s*,\s*[^:\n]{1,35})?\s*:|Tasks?\s+\d+(?:\s*(?:and|&|,)\s*\d+)*(?:\s*\([^)\n]{1,60}\))?\s*,\s*where\s+[^:\n]{1,100}:)/g,
    accept: (match) => match.index === 0,
  },
  // 8. Code-like expressions & equations in plain text:
  //    - Big-O notation: O(1), O(n), O(log n), O(n log n), O(n^2), Theta(...), Omega(...)
  //    - Brace arrays/sets: {1025, 1040, 1080}
  //    - Array indexing: a[r], a[w], arr[i]
  //    - Explicit arithmetic equations: 120 + 150 = 270, N(N+1)/2, (n+1)/2 = 4.5, K mod N, v-1, N-K
  {
    kind: "equation",
    regex: () =>
      /\b(?:O|Θ|Ω|Theta|Omega)\s*\(\s*[A-Za-z0-9\s+\-*/^.,]+\s*\)|\{[^{}\n]{1,120}\}|\b[A-Za-z_][A-Za-z0-9_]*\[[A-Za-z0-9_+\-*/\s]+\]|\b(?:[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*\s*\([^()\n]{1,40}\)\s*\/\s*[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*|\([A-Za-z0-9+\-*/\s]+\)\s*\/\s*\d+(?:\s*=\s*\d+(?:\.\d+)?)?|\d+(?:\.\d+)?(?:\s*[+\-*/×÷]\s*\d+(?:\.\d+)?)+\s*=\s*\d+(?:\.\d+)?|\b[A-Za-z]\s+mod\s+[A-Za-z0-9]+|\b[A-Za-z]\s*=\s*[A-Za-z]\s+mod\s+[A-Za-z0-9]+|\b[A-Za-z]\s*=\s*\d+(?:\.\d+)?)/g,
  },
  // 9. Dates: ISO, DD-MM-YY(YY), DD/MM/YYYY, Month DD, YYYY, DD Month YYYY, academic ranges 2025-29
  {
    kind: "date",
    regex: () =>
      /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?,?\s+\d{4}|\d{4}[-–]\d{2,4})\b/g,
  },
  // 10. Structured IDs / Roll numbers / Course outcomes / Versioned model IDs (e.g., CH.EN.U4CCE25020, CO1, ISO-9001, v2.4)
  {
    kind: "id",
    regex: () =>
      /\b(?:[A-Z]{2,}(?:\.[A-Z0-9]{2,})+\d*|[A-Z]{2,}\d{1,4}[A-Z0-9]*|[A-Z]{2,}-\d+[A-Za-z0-9-]*|v\d+\.\d+(?:\.\d+)?)\b/g,
  },
  // 11. Names:
  //     a) Honorific + Name (Dr. A. P. J. Abdul Kalam, Prof. Rao, Mr. John Smith)
  //     b) Multi-word capitalized proper noun sequence mid-sentence (Amrita School of Engineering, Chennai Campus, Priyanraj J)
  {
    kind: "name",
    regex: () =>
      /\b(?:Dr|Prof|Mr|Mrs|Ms|Mx|Sr|Jr)\.\s+[A-Z][a-z]+(?:\s+[A-Z]\.?\s*|\s+[A-Z][a-z]+){0,3}|\b[A-Z][a-z]{2,}(?:\s+(?:of|and|the|de|van|von))?\s+(?:[A-Z][a-z]+|[A-Z])(?:\s+(?:of|and|the)\s+[A-Z][a-z]+|\s+[A-Z][a-z]+|\s+[A-Z]){0,3}\b/g,
    accept: (match, source) => {
      const value = match[0];
      if (/^(?:Dr|Prof|Mr|Mrs|Ms|Mx|Sr|Jr)\./.test(value)) return true;

      const words = value.split(/\s+/);
      const firstWord = words[0];
      const lastWord = words[words.length - 1];

      // Skip common non-name capitalized phrases like "Linear Search", "Task 1", "Expected Output"
      if (words.every((w) => NON_NAME_WORDS.has(w) || /^(?:of|and|the)$/.test(w))) {
        return false;
      }
      // Single initial at end ("Priyanraj J") is a strong personal-name signal unless first word is generic
      if (words.length === 2 && /^[A-Z]$/.test(lastWord)) {
        return !NON_NAME_WORDS.has(firstWord);
      }
      // Multi-word institution/place/name mid-sentence
      if (isAtSentenceStart(source, match.index)) {
        // At sentence start, require 3+ words or organization keywords
        return (
          words.length >= 3 ||
          /\b(?:University|Institute|School|College|Campus|Hospital|Department|Ministry|Inc|Corp|Ltd|Labs)\b/.test(
            value,
          )
        );
      }
      return !NON_NAME_WORDS.has(firstWord);
    },
  },
  // 12. Numbers, currency, percentages, Indian/Western grouped integers, decimals, hyphenated numeric specs (32-bit)
  {
    kind: "number",
    regex: () =>
      /(?:[$€£₹]\s*)?\b\d{1,3}(?:,\d{2,3})+(?:\.\d+)?%?(?!\w)|(?:[$€£₹]\s*)?\b\d+(?:\.\d+)?%?(?:-(?:bit|byte|day|word|page|year|step|way|pass))?(?![A-Za-z_])/g,
    accept: (match, source) => {
      // Do not lock a single digit immediately inside a hyphenated word like UTF-8? Actually 8 in UTF-8 is fine or better skip if preceded by letter directly
      const prevChar = match.index > 0 ? source[match.index - 1] : "";
      if (/[A-Za-z_]/.test(prevChar)) return false;
      return true;
    },
  },
];
