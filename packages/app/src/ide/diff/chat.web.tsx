import { useCallback } from "react";
import {
  buildWorkspaceAttachmentScopeKey,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { useToast } from "@/contexts/toast-context";
import type { Monaco } from "@/ide/monaco/types";
import { changedLines, formatSelectionForChat } from "./chat-format";
import type { DiffSide } from "./review-targets";

export interface DiffSelection {
  side: DiffSide;
  startLine: number;
  endLine: number;
}

/** The selected lines of `editor`, or the cursor's line; a selection ending at column 1 stops above. */
export function selectedLines(
  editor: Monaco.editor.ICodeEditor,
): { startLine: number; endLine: number } | null {
  const selection = editor.getSelection();
  if (!selection) return null;
  let endLine = selection.endLineNumber;
  if (selection.endColumn === 1 && endLine > selection.startLineNumber) endLine -= 1;
  return { startLine: selection.startLineNumber, endLine };
}

/** Adds lines of the diff to the workspace's chat, as a composer attachment the user can annotate. */
export function useAddLinesToChat(input: {
  serverId: string;
  workspaceId: string;
  path: string;
  language: string;
  sideLabels: Record<DiffSide, string>;
  addedMessage: string;
}) {
  const toast = useToast();
  const addWorkspaceAttachment = useWorkspaceAttachmentsStore(
    (state) => state.addWorkspaceAttachment,
  );
  const { serverId, workspaceId, path, language, sideLabels, addedMessage } = input;
  return useCallback(
    (diffEditor: Monaco.editor.IStandaloneDiffEditor, selection: DiffSelection) => {
      const editor =
        selection.side === "new" ? diffEditor.getModifiedEditor() : diffEditor.getOriginalEditor();
      const model = editor.getModel();
      if (!model) return;
      const lines: string[] = [];
      for (let line = selection.startLine; line <= selection.endLine; line += 1)
        lines.push(model.getLineContent(line));
      const { title, text } = formatSelectionForChat({
        path,
        sideLabel: sideLabels[selection.side],
        language,
        side: selection.side,
        startLine: selection.startLine,
        endLine: selection.endLine,
        lines,
        isChanged: changedLines(selection.side, diffEditor.getLineChanges() ?? []),
      });
      addWorkspaceAttachment({
        scopeKey: buildWorkspaceAttachmentScopeKey({ serverId, workspaceId, cwd: "" }),
        attachment: {
          kind: "forge.change_request_review",
          id: `diff:${selection.side}:${path}:${selection.startLine}-${selection.endLine}`,
          title,
          subtitle: sideLabels[selection.side],
          text,
          url: null,
        },
      });
      toast.show(addedMessage, { variant: "success" });
    },
    [
      addWorkspaceAttachment,
      addedMessage,
      language,
      path,
      serverId,
      sideLabels,
      toast,
      workspaceId,
    ],
  );
}
