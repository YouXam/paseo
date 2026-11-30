import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFetchQuery } from "@/data/query";
import { useFileHandle } from "@/file-panels/file";
import { FileEditorModel, type FileEditorSnapshot } from "@/file-panels/source/editor/model";
import { useCheckoutDiffQuery } from "@/git/use-diff-query";
import { useCheckoutStatusQuery } from "@/git/use-status-query";
import { useWorkingDiffComparison } from "@/git/working-diff-comparison";
import {
  type IdeComparison,
  type IdeDiffSides,
  type IdeFileSide,
  type IdePlugin,
} from "@/ide/plugin";
import type { WorkspaceFileDiffTabTarget } from "@/workspace-tabs/model";

const subscribeNothing = () => () => {};
const getNoSnapshot = (): FileEditorSnapshot | null => null;

/** The working tree's buffer when the new side is the working tree: followed live, autosaved. */
function useWorktreeBuffer(input: {
  serverId: string;
  cwd: string;
  path: string;
  enabled: boolean;
}) {
  const handle = useFileHandle({
    serverId: input.serverId,
    target: input.enabled ? { cwd: input.cwd, path: input.path } : null,
    absolutePath: `${input.cwd.replace(/\/$/, "")}/${input.path}`,
    observing: true,
  });
  const [model, setModel] = useState<FileEditorModel | null>(null);
  useEffect(() => {
    if (!handle) {
      setModel(null);
      return;
    }
    const next = new FileEditorModel({ file: handle.file });
    next.open();
    setModel(next);
    return () => next.dispose({ flush: true });
  }, [handle]);
  const snapshot = useSyncExternalStore(
    model?.subscribe ?? subscribeNothing,
    model?.getSnapshot ?? getNoSnapshot,
    model?.getSnapshot ?? getNoSnapshot,
  );
  return { model, snapshot };
}

/**
 * Keeps showing the previous sides while a refetch for the same file is in flight, so the editor
 * does not flash empty on every edit.
 */
function useLastSides(data: IdeDiffSides | undefined, path: string): IdeDiffSides | undefined {
  const last = useRef<{ path: string; data: IdeDiffSides } | null>(null);
  if (data) last.current = { path, data };
  if (data) return data;
  return last.current?.path === path ? last.current.data : undefined;
}

function bufferText(snapshot: FileEditorSnapshot | null): string | null {
  return snapshot && snapshot.status !== "loading" ? snapshot.content : null;
}

function gitText(data: IdeDiffSides | undefined): string | null {
  return data?.new ? sideText(data.new) : null;
}

/** Text an editor can show for a side; null when the side is binary or too large. */
export function sideText(side: IdeFileSide): string | null {
  if (side.status === "text") return side.content;
  if (side.status === "missing") return "";
  return null;
}

function useComparison(input: {
  serverId: string;
  workspaceId: string;
  cwd: string;
  sha: string | undefined;
}) {
  const { comparison: mode } = useWorkingDiffComparison(input);
  const { status } = useCheckoutStatusQuery(input);
  const baseRef = status?.isGit ? status.baseRef : null;
  const comparison = useMemo<IdeComparison>(
    () => (input.sha ? { kind: "commit", sha: input.sha } : { kind: "working", mode, baseRef }),
    [baseRef, input.sha, mode],
  );
  return { comparison, mode, baseRef };
}

/**
 * Both sides of one file's change: the old side from git through the `paseo-ide` plugin, and the
 * new side from git, or the live, editable working tree buffer when the new side is on disk.
 */
export function useDiffSources(input: {
  serverId: string;
  workspaceId: string;
  cwd: string;
  target: WorkspaceFileDiffTabTarget;
  plugin: IdePlugin | null;
  hideWhitespace: boolean;
}) {
  const { serverId, cwd, target, plugin } = input;
  const { comparison, mode, baseRef } = useComparison({
    serverId,
    workspaceId: input.workspaceId,
    cwd,
    sha: target.sha,
  });

  // Paseo's own diff of the file: its path before a rename, and a signal to re-read the sides
  // whenever the change moves (a commit, an agent's edit).
  const { files } = useCheckoutDiffQuery({
    serverId,
    cwd,
    mode,
    baseRef: baseRef ?? undefined,
    ignoreWhitespace: input.hideWhitespace,
    enabled: !target.sha,
  });
  const entry = target.sha ? null : (files.find((file) => file.path === target.path) ?? null);
  const oldPath = target.oldPath ?? entry?.oldPath ?? null;
  const fingerprint = entry
    ? `${entry.additions}/${entry.deletions}/${entry.hunks.map((hunk) => hunk.oldStart).join(",")}`
    : "none";

  const editable =
    comparison.kind === "working" && comparison.mode !== "base" && entry?.isDeleted !== true;
  const worktree = useWorktreeBuffer({ serverId, cwd, path: target.path, enabled: editable });

  const sides = useFetchQuery<IdeDiffSides>({
    queryKey: [
      "ide",
      "diff-sides",
      serverId,
      cwd,
      target.path,
      oldPath,
      comparison,
      fingerprint,
      editable,
    ],
    enabled: Boolean(plugin),
    dataShape: "value",
    // A response names git objects, which never change; the key moves when the change does.
    immutableWhen: () => true,
    queryFn: () =>
      plugin!.diffSides({
        cwd,
        path: target.path,
        oldPath,
        comparison,
        includeWorktree: !editable,
      }),
  });
  const data = useLastSides(sides.data, target.path);
  const newText = editable ? bufferText(worktree.snapshot) : gitText(data);

  return {
    comparison,
    /** Paseo's parsed diff of the file in the working comparison; null for a commit. */
    file: entry,
    oldPath,
    editable,
    data,
    error: sides.error,
    oldText: data ? sideText(data.old) : null,
    newText,
    buffer: editable ? worktree.model : null,
    bufferSnapshot: editable ? worktree.snapshot : null,
  };
}
