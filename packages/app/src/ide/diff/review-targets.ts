import type { ParsedDiffFile } from "@/git/use-diff-query";
import { buildNumberedDiffHunks, type ReviewableDiffTarget } from "@/utils/diff-layout";
import type { Monaco } from "@/ide/monaco/types";

export type DiffSide = "old" | "new";

export interface ReviewTargets {
  old: ReadonlyMap<number, ReviewableDiffTarget>;
  new: ReadonlyMap<number, ReviewableDiffTarget>;
}

const NO_TARGETS: ReviewTargets = { old: new Map(), new: new Map() };

/**
 * Lines a review comment can sit on: the lines of Paseo's diff hunks, changed lines and their
 * context, keyed by line number on each side. The review sent to an agent quotes their hunk.
 */
export function buildReviewTargets(file: ParsedDiffFile | null): ReviewTargets {
  if (!file) return NO_TARGETS;
  const old = new Map<number, ReviewableDiffTarget>();
  const next = new Map<number, ReviewableDiffTarget>();
  for (const hunk of buildNumberedDiffHunks(file)) {
    for (const line of hunk.lines) {
      // The unified view comments context lines on their new side; keep that so comments match.
      if (line.line.type === "remove" && line.oldCell)
        old.set(line.oldCell.lineNumber, line.oldCell);
      if (line.line.type !== "remove" && line.newCell)
        next.set(line.newCell.lineNumber, line.newCell);
    }
  }
  return { old, new: next };
}

/** The new-side line after which an old-side line's thread shows in the inline view. */
export function inlineAnchorForOldLine(
  line: number,
  changes: readonly Monaco.editor.ILineChange[],
): number {
  let delta = 0;
  for (const change of changes) {
    const originalEnd = change.originalEndLineNumber || change.originalStartLineNumber - 1;
    if (line < change.originalStartLineNumber) break;
    if (line <= originalEnd) {
      // A removed line shows above the lines that replaced it.
      return change.modifiedEndLineNumber === 0
        ? change.modifiedStartLineNumber
        : change.modifiedStartLineNumber - 1;
    }
    const modifiedCount =
      change.modifiedEndLineNumber === 0
        ? 0
        : change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1;
    const originalCount = originalEnd - change.originalStartLineNumber + 1;
    delta += modifiedCount - originalCount;
  }
  return Math.max(0, line + delta);
}
