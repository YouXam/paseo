import type { ParsedDiffFile } from "@getpaseo/protocol/messages";

/**
 * GitHub's "Viewed" for the Changes view: a file marked viewed stays viewed while its diff is the
 * one the user saw. The mark stores a fingerprint of the file's diff; when the diff differs, the
 * file is no longer viewed and shows as changed since viewed. A diff that changes and changes back
 * is viewed again.
 */

/** path → fingerprint of the diff marked viewed. */
export type ViewedMarks = Readonly<Record<string, string>>;

export interface ViewedState {
  /** Files whose diff is the one marked viewed. */
  viewed: ReadonlySet<string>;
  /** Files marked viewed whose diff has changed since. */
  changed: ReadonlySet<string>;
}

/**
 * What the diff shows of a file: its change kind, rename and the text of its hunks. Line numbers
 * are left out, so an edit elsewhere in the file that only moves this hunk keeps it viewed.
 */
export function diffFingerprint(file: ParsedDiffFile): string {
  const parts = [
    `${file.oldPath ?? ""}\0${file.isNew}\0${file.isDeleted}\0${file.status ?? "ok"}`,
    `${file.additions}\0${file.deletions}`,
  ];
  for (const hunk of file.hunks) {
    parts.push("\0hunk");
    for (const line of hunk.lines) {
      if (line.type !== "header") parts.push(`${line.type}\0${line.content}`);
    }
  }
  return hashString(parts.join("\n")).toString(36);
}

export function deriveViewedState(
  files: readonly ParsedDiffFile[],
  marks: ViewedMarks | undefined,
  fingerprints: ReadonlyMap<string, string>,
): ViewedState {
  const viewed = new Set<string>();
  const changed = new Set<string>();
  if (!marks) return { viewed, changed };
  for (const file of files) {
    const mark = marks[file.path];
    if (mark === undefined) continue;
    if (mark === fingerprints.get(file.path)) viewed.add(file.path);
    else changed.add(file.path);
  }
  return { viewed, changed };
}

export type ViewedSnapshot = ViewedState;

/**
 * What the Changes view folds as the marks move from `previous` to `next`: files that became
 * viewed collapse; files that changed since viewed, or were unmarked, expand. Without a previous
 * snapshot (the view just opened), every viewed file collapses and every changed one expands.
 */
export function viewedCollapseChanges(
  previous: ViewedSnapshot | null,
  next: ViewedSnapshot,
): { collapse: ReadonlySet<string>; expand: ReadonlySet<string> } {
  const collapse = new Set([...next.viewed].filter((path) => !previous?.viewed.has(path)));
  const expand = new Set([...next.changed].filter((path) => !previous?.changed.has(path)));
  for (const path of previous?.viewed ?? []) {
    if (!next.viewed.has(path) && !next.changed.has(path)) expand.add(path);
  }
  return { collapse, expand };
}

/** The first file after `current`, in `order` and wrapping around, that is not viewed. */
export function nextUnviewedPath(
  order: readonly string[],
  current: string,
  viewed: ReadonlySet<string>,
): string | null {
  const start = order.indexOf(current);
  for (let step = 1; step <= order.length; step += 1) {
    const path = order[(start + step) % order.length];
    if (path !== undefined && path !== current && !viewed.has(path)) return path;
  }
  return null;
}

/** Marks of files still in the diff; null when none dropped out. */
export function pruneViewedMarks(
  marks: ViewedMarks | undefined,
  files: readonly ParsedDiffFile[],
): ViewedMarks | null {
  if (!marks) return null;
  const present = new Set(files.map((file) => file.path));
  const kept = Object.entries(marks).filter(([path]) => present.has(path));
  if (kept.length === Object.keys(marks).length) return null;
  return Object.fromEntries(kept);
}

/** 53-bit cyrb53. */
function hashString(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
