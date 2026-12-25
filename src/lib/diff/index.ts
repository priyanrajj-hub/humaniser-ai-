import { diffWordsWithSpace } from "diff";
import type { DiffSegment } from "@/lib/types";

export function computeWordDiff(original: string, rewritten: string): DiffSegment[] {
  if (original === rewritten) {
    return original ? [{ value: original }] : [];
  }
  const parts = diffWordsWithSpace(original, rewritten);
  return parts.map((p) => ({
    value: p.value,
    ...(p.added ? { added: true } : {}),
    ...(p.removed ? { removed: true } : {}),
  }));
}
