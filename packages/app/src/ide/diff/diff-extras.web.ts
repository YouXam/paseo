import { useCallback } from "react";
import { useEditorExtras, type EditorExtras } from "@/ide/editor/editor-extras.web";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import type { IdePlugin } from "@/ide/plugin";
import { useOptionalPaneContext } from "@/panels/pane-context";

/**
 * The file editor's extras on the diff's new side while it is the working tree: formatting,
 * quick fixes, blame, the outline and the file's history.
 */
export function useDiffExtras(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneCodeEditor | null;
  model: Monaco.editor.ITextModel | null;
  plugin: IdePlugin | null;
  cwd: string;
  root: string | null;
  path: string;
  language: string;
  editable: boolean;
}): EditorExtras & { revealModified(line: number, column: number): void } {
  const { editor, root, path } = input;
  const openTab = useOptionalPaneContext()?.openTab;
  const openCommit = useCallback(
    (sha: string) => openTab?.({ kind: "commit_diff", sha }),
    [openTab],
  );
  const openHistory = useCallback(
    (filePath: string) => openTab?.({ kind: "git_history", path: filePath }),
    [openTab],
  );
  const filePath = root ? `${root.replace(/\/$/, "")}/${path}` : path;
  const extras = useEditorExtras({
    ...input,
    filePath,
    enabled: input.editable && root !== null,
    onOpenCommit: openCommit,
    onOpenHistory: openTab && root ? openHistory : null,
  });
  const revealModified = useCallback(
    (line: number, column: number) => {
      editor?.revealLineInCenterIfOutsideViewport(line);
      editor?.setPosition({ lineNumber: line, column });
      editor?.focus();
    },
    [editor],
  );
  return { ...extras, revealModified };
}
