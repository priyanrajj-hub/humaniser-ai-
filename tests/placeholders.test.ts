import { describe, expect, it } from "vitest";
import {
  lockPlaceholders,
  lockUnitsPlaceholders,
  normalizeSmartPunctuation,
  restorePlaceholders,
  stripInjectedEmDashes,
  validateAndRestorePlaceholders,
} from "@/lib/placeholders";
import { checkTextHygiene } from "@/lib/style/hygiene";
import { computeStyleMetrics, evaluateStyleWarnings } from "@/lib/style/metrics";

describe("placeholder locking and restoration", () => {
  it("locks numbers, dates, names, quotes, citations, URLs, emails, code, and equations and restores byte-for-byte", () => {
    const sample = [
      'On December 25, 2026, Dr. Maya Lin wrote "zero silent changes" (Smith & Jones, 2024) [1, 2].',
      "See https://example.com/docs?v=2 or mail ops@example.org for details.",
      "Student Priyanraj J (CH.EN.U4CCE25020) submitted on 24-12-26 for CO1.",
      "Array {1025, 1040, 1080, 1105} runs in O(log n) time with `a[r]` and formula N(N+1)/2.",
      "Average is 1025 / 7 = 146.43 across 10,00,000 records (86.2% match, $12.50 cost, 32-bit int).",
      "Latex $E = mc^2$ and block ```c\nint x = 5;\n``` stay untouched.",
    ].join("\n");

    const locked = lockPlaceholders(sample);
    expect(locked.entries.length).toBeGreaterThanOrEqual(15);

    const kinds = new Set(locked.entries.map((e) => e.kind));
    expect(kinds.has("date")).toBe(true);
    expect(kinds.has("quote")).toBe(true);
    expect(kinds.has("citation")).toBe(true);
    expect(kinds.has("url")).toBe(true);
    expect(kinds.has("email")).toBe(true);
    expect(kinds.has("code")).toBe(true);
    expect(kinds.has("equation")).toBe(true);
    expect(kinds.has("id")).toBe(true);
    expect(kinds.has("name")).toBe(true);
    expect(kinds.has("number")).toBe(true);

    // Protected text must not expose raw protected literals
    expect(locked.protectedText).not.toContain("https://example.com/docs?v=2");
    expect(locked.protectedText).not.toContain("CH.EN.U4CCE25020");
    expect(locked.protectedText).not.toContain("10,00,000");
    expect(locked.protectedText).not.toContain("O(log n)");
    expect(locked.protectedText).not.toContain("Dr. Maya Lin");
    expect(locked.protectedText).not.toContain("zero silent changes");

    // Round-trip invariant
    const restored = restorePlaceholders(locked.protectedText, locked.entries);
    expect(restored).toBe(sample);

    const check = validateAndRestorePlaceholders(
      locked.protectedText,
      locked.entries,
      locked.prefix,
    );
    expect(check.ok).toBe(true);
    expect(check.missing).toEqual([]);
    expect(check.duplicated).toEqual([]);
    expect(check.unknownTokens).toEqual([]);
    expect(check.restoredText).toBe(sample);
  });

  it("avoids prefix collisions if source already contains [[HDP_001]]", () => {
    const source = "Literal marker [[HDP_001]] with value 42 and date 2026-12-25.";
    const locked = lockPlaceholders(source);
    expect(locked.prefix).not.toBe("HDP");
    const check = validateAndRestorePlaceholders(
      locked.protectedText,
      locked.entries,
      locked.prefix,
    );
    expect(check.ok).toBe(true);
    expect(check.restoredText).toBe(source);
  });

  it("flags missing, duplicated, and invented placeholder tokens", () => {
    const source = "Linear search checked 1025 first and took 8 steps.";
    const locked = lockPlaceholders(source);
    expect(locked.entries).toHaveLength(2);
    const [t1, t2] = locked.entries.map((e) => e.token);

    // Missing t2
    const dropped = locked.protectedText.replace(t2, "several");
    const resDropped = validateAndRestorePlaceholders(dropped, locked.entries, locked.prefix);
    expect(resDropped.ok).toBe(false);
    expect(resDropped.missing).toContain(t2);

    // Duplicated t1
    const duped = locked.protectedText.replace(t2, t1);
    const resDuped = validateAndRestorePlaceholders(duped, locked.entries, locked.prefix);
    expect(resDuped.ok).toBe(false);
    expect(resDuped.duplicated).toContain(t1);
    expect(resDuped.missing).toContain(t2);

    // Unknown token invented by LLM
    const invented = `${locked.protectedText} [[${locked.prefix}_999]]`;
    const resInvented = validateAndRestorePlaceholders(invented, locked.entries, locked.prefix);
    expect(resInvented.ok).toBe(false);
    expect(resInvented.unknownTokens).toContain(`[[${locked.prefix}_999]]`);
  });

  it("assigns globally unique tokens across multiple units in a chunk", () => {
    const batch = lockUnitsPlaceholders([
      { key: "b-0001", text: "First value is 100." },
      { key: "b-0002", text: "Second value is 100 and third is 200." },
    ]);
    const tokens = batch.allEntries.map((e) => e.token);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(tokens).toHaveLength(3);
  });

  it("detects introduced zero-width characters and Cyrillic/Greek homoglyphs", () => {
    const source = "Binary search checks the middle element first.";
    expect(checkTextHygiene(source, source).ok).toBe(true);

    const withZws = "Binary\u200b search checks the middle element first.";
    const zwsRes = checkTextHygiene(withZws, source);
    expect(zwsRes.ok).toBe(false);
    expect(zwsRes.hiddenChars.length).toBeGreaterThan(0);

    // Cyrillic 'а' (U+0430) swapped into "search"
    const withHomoglyph = "Binary se\u0430rch checks the middle element first.";
    const homoRes = checkTextHygiene(withHomoglyph, source);
    expect(homoRes.ok).toBe(false);
    expect(homoRes.homoglyphs.length).toBeGreaterThan(0);

    // Allowed non-ASCII already present in source (e.g. Θ(n)) must NOT fail
    const mathSrc = "Time complexity is Θ(n log n).";
    expect(checkTextHygiene(mathSrc, mathSrc).ok).toBe(true);
  });

  it("computes readability, burstiness, and AI-cliche warnings without fake detector scores", () => {
    const flatAi = [
      "Furthermore, it is important to note that this comprehensive framework leverages robust tools.",
      "Moreover, this pivotal system facilitates seamless integration across multiple diverse workflows.",
      "Additionally, it plays a crucial role in ensuring accuracy, speed, and reliability.",
      "In conclusion, this nuanced approach underscores the overall value of the method.",
      "Consequently, users consistently observe improved outcomes across every single task.",
    ].join(" ");
    const metrics = computeStyleMetrics(flatAi);
    expect(metrics.sentenceCount).toBe(5);
    expect(metrics.clicheHits.length).toBeGreaterThanOrEqual(5);
    const warnings = evaluateStyleWarnings(metrics);
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(metrics.burstinessCV).toBeLessThan(0.35);
    expect(metrics.fleschReadingEase).toBeTypeOf("number");
  });

  it("locks leading Task N (...): labels verbatim and strips only injected em-dashes", () => {
    const src = "Task 5 (maximum and minimum): The highest sale is 200 on day 4.";
    const locked = lockPlaceholders(src);
    expect(locked.entries[0]?.original).toBe("Task 5 (maximum and minimum):");
    expect(locked.protectedText.startsWith(locked.entries[0].token)).toBe(true);
    expect(restorePlaceholders(locked.protectedText, locked.entries)).toBe(src);

    // Paired & single injected em-dashes are normalized when source has none
    expect(
      stripInjectedEmDashes(
        "I search in two ways—sequentially and by halving—to count checks.",
        "I search in two ways, sequentially and by halving.",
      ),
    ).toBe("I search in two ways, sequentially and by halving, to count checks.");

    // Source em-dashes are left intact
    expect(
      stripInjectedEmDashes("Fast—very fast—search.", "Fast—very fast—search."),
    ).toBe("Fast—very fast—search.");

    // Smart quotes/apostrophes normalize to straight ASCII before placeholder restore
    expect(
      normalizeSmartPunctuation("It’s a ‘fast’ check, “usually.”"),
    ).toBe("It's a 'fast' check, \"usually.\"");

    // Longer comma-where Task labels stay locked verbatim
    const longTask = "Task 7 (comparison), where n is days, q is queries and u is updates:";
    expect(lockPlaceholders(longTask).entries[0]?.original).toBe(longTask);

    // Space before "(" must NOT swallow preceding English word into equation span
    const avgLine = "Average case is O(n), about (n+1)/2 = 4.5 checks.";
    const avgLocked = lockPlaceholders(avgLine);
    expect(avgLocked.entries.some((e) => e.original === "about (n+1)/2")).toBe(false);
    expect(avgLocked.entries.some((e) => e.original === "(n+1)/2 = 4.5")).toBe(true);
    expect(restorePlaceholders(avgLocked.protectedText, avgLocked.entries)).toBe(avgLine);
  });
});
