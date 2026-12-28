import type { Chunk, DocBlock, RewriteUnit } from "@/lib/types";
import { countWords } from "@/lib/parsing/text-parser";
import { extractRewriteUnits } from "@/lib/parsing/serialize";

export interface ChunkOptions {
  minWords?: number;
  maxWords?: number;
  maxUnits?: number;
  contextWords?: number;
}

export function extractTrailingContext(
  text: string,
  maxWords = 55,
  maxChars = 700,
): string {
  const cleaned = text.trim();
  if (!cleaned) return "";
  const sentences = cleaned.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [cleaned];
  const picked: string[] = [];
  let words = 0;

  for (let i = sentences.length - 1; i >= 0; i--) {
    const s = sentences[i].trim();
    if (!s) continue;
    const wc = countWords(s);
    if (picked.length > 0 && words + wc > maxWords) break;
    picked.unshift(s);
    words += wc;
    if (picked.length >= 2 || words >= maxWords) break;
  }

  let joined = picked.join(" ").trim();
  const tokens = joined.split(/\s+/);
  if (tokens.length > maxWords) {
    joined = tokens.slice(tokens.length - maxWords).join(" ");
  }
  // Enforce hard character cap so long URLs, tables, or unspaced PDF tokens
  // never exceed /api/humanize-chunk's 1,000-char previousContext schema limit.
  if (joined.length > maxChars) {
    const tail = joined.slice(joined.length - maxChars);
    const spaceIdx = tail.indexOf(" ");
    joined =
      spaceIdx >= 0 && spaceIdx < tail.length - 40
        ? tail.slice(spaceIdx + 1).trim()
        : tail.trim();
  }
  return joined;
}

/**
 * Split rewrite units by section into chunks sized safely for serverless
 * timeouts (default 180–350 words, max 24 units per chunk).
 * Small adjacent sections are merged only when both limits stay respected.
 */
export function buildChunks(blocks: DocBlock[], options?: ChunkOptions): Chunk[] {
  const minWords = options?.minWords ?? 180;
  const maxWords = options?.maxWords ?? 350;
  const maxUnits = options?.maxUnits ?? 24;
  const contextWords = options?.contextWords ?? 55;

  const blockSection = new Map<string, number>();
  for (const b of blocks) {
    blockSection.set(b.id, b.sectionIndex);
  }

  const units = extractRewriteUnits(blocks);
  if (units.length === 0) return [];

  // Group units by sectionIndex preserving document order
  const sectionGroups: { sectionIndex: number; units: RewriteUnit[]; wordCount: number }[] = [];
  for (const unit of units) {
    const sec = blockSection.get(unit.blockId) ?? 0;
    const wc = countWords(unit.text);
    const last = sectionGroups[sectionGroups.length - 1];
    if (last && last.sectionIndex === sec) {
      last.units.push(unit);
      last.wordCount += wc;
    } else {
      sectionGroups.push({ sectionIndex: sec, units: [unit], wordCount: wc });
    }
  }

  // Merge tiny sections into adjacent chunk while respecting maxWords
  const rawChunks: { sectionIndex: number; units: RewriteUnit[]; wordCount: number }[] = [];

  for (const group of sectionGroups) {
    const prev = rawChunks[rawChunks.length - 1];
    if (
      prev &&
      (prev.wordCount < minWords || group.wordCount < minWords) &&
      prev.wordCount + group.wordCount <= maxWords &&
      prev.units.length + group.units.length <= maxUnits
    ) {
      prev.units.push(...group.units);
      prev.wordCount += group.wordCount;
      continue;
    }

    // Split this section into <= maxWords and <= maxUnits slices
    let currentUnits: RewriteUnit[] = [];
    let currentWords = 0;

    for (const unit of group.units) {
      const wc = countWords(unit.text);
      if (
        currentUnits.length > 0 &&
        (currentWords + wc > maxWords || currentUnits.length >= maxUnits)
      ) {
        rawChunks.push({
          sectionIndex: group.sectionIndex,
          units: currentUnits,
          wordCount: currentWords,
        });
        currentUnits = [unit];
        currentWords = wc;
      } else {
        currentUnits.push(unit);
        currentWords += wc;
      }
    }

    if (currentUnits.length > 0) {
      rawChunks.push({
        sectionIndex: group.sectionIndex,
        units: currentUnits,
        wordCount: currentWords,
      });
    }
  }

  // Final pass: if trailing chunk is tiny and fits into previous within limits, merge
  if (rawChunks.length >= 2) {
    const last = rawChunks[rawChunks.length - 1];
    const prev = rawChunks[rawChunks.length - 2];
    if (
      last.wordCount < minWords &&
      prev.wordCount + last.wordCount <= maxWords &&
      prev.units.length + last.units.length <= maxUnits
    ) {
      prev.units.push(...last.units);
      prev.wordCount += last.wordCount;
      rawChunks.pop();
    }
  }

  return rawChunks.map((rc, idx) => {
    const previousContext =
      idx === 0
        ? ""
        : extractTrailingContext(
            rawChunks[idx - 1].units.map((u) => u.text).join(" "),
            contextWords,
          );
    return {
      id: `chunk-${String(idx + 1).padStart(3, "0")}`,
      index: idx,
      sectionIndex: rc.sectionIndex,
      units: rc.units,
      wordCount: rc.wordCount,
      previousContext,
    };
  });
}
