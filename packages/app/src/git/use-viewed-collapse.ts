import { useCallback, useEffect, useMemo, useRef } from "react";
import type { WorkingDiffMode } from "@/git/diff-document";
import { viewedCollapseChanges, type ViewedSnapshot } from "./viewed-files";
import type { ViewedFiles } from "./use-viewed-files";

/**
 * The Changes view's Viewed checkboxes, like GitHub's: a file marked viewed collapses, an
 * unmarked one expands, and a file whose diff changed since it was viewed expands again. It
 * follows the marks, so a file marked in the editor diff collapses here too.
 */
export function useViewedCollapse(input: {
  viewedFiles: ViewedFiles;
  collapsedPaths: readonly string[];
  onCollapsedChange: (paths: string[]) => void;
}): NonNullable<WorkingDiffMode["viewed"]> {
  const latest = useRef(input);
  latest.current = input;
  const { viewed, changed, ready } = input.viewedFiles;

  const onToggle = useCallback((path: string) => {
    const { viewedFiles } = latest.current;
    viewedFiles.setViewed(path, !viewedFiles.viewed.has(path));
  }, []);

  const shown = useRef<ViewedSnapshot | null>(null);
  useEffect(() => {
    // Marks read as empty while the diff reloads; that is not an unmark.
    if (!ready) return;
    const next = viewedCollapseChanges(shown.current, { viewed, changed });
    shown.current = { viewed, changed };
    const { collapsedPaths, onCollapsedChange } = latest.current;
    const kept = collapsedPaths.filter((path) => !next.expand.has(path));
    const added = [...next.collapse].filter((path) => !kept.includes(path));
    if (added.length > 0 || kept.length !== collapsedPaths.length)
      onCollapsedChange([...kept, ...added]);
  }, [changed, ready, viewed]);

  return useMemo(() => ({ viewed, changed, onToggle }), [changed, onToggle, viewed]);
}
