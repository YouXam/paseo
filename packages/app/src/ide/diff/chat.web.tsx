import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { MessageSquarePlus, MessageCirclePlus } from "lucide-react-native";
import {
  buildWorkspaceAttachmentScopeKey,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-context";
import { isMacUserAgent } from "@/utils/mac-user-agent";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { changedLines, formatSelectionForChat } from "./chat-format";
import type { DiffSide, ReviewTargets } from "./review-targets";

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

/**
 * The floating actions over a selection, like VS Code's chat hint: comment on the selection's
 * last line, or add the selected lines to the chat.
 */
export function useSelectionActions(input: {
  monaco: MonacoApi | null;
  diffEditor: Monaco.editor.IStandaloneDiffEditor | null;
  targets: ReviewTargets;
  canComment: boolean;
  onComment(side: DiffSide, line: number): void;
  onAddToChat(selection: DiffSelection): void;
  labels: { comment: string; addToChat: string };
}): ReactNode {
  const { monaco, diffEditor, targets, canComment, onComment, onAddToChat, labels } = input;
  const [widget, setWidget] = useState<{
    domNode: HTMLDivElement;
    selection: DiffSelection;
  } | null>(null);
  const latest = useRef({ onComment, onAddToChat });
  latest.current = { onComment, onAddToChat };

  useEffect(() => {
    if (!monaco || !diffEditor) return;
    const disposables: Monaco.IDisposable[] = [];
    for (const { side, editor } of [
      { side: "new" as const, editor: diffEditor.getModifiedEditor() },
      { side: "old" as const, editor: diffEditor.getOriginalEditor() },
    ]) {
      const domNode = document.createElement("div");
      domNode.style.zIndex = "20";
      for (const type of ["mousedown", "pointerdown"]) {
        domNode.addEventListener(type, (event) => event.stopPropagation());
      }
      let position: Monaco.IPosition | null = null;
      let shown = false;
      const contentWidget: Monaco.editor.IContentWidget = {
        getId: () => `paseo.selection-actions.${side}`,
        allowEditorOverflow: true,
        getDomNode: () => domNode,
        getPosition: () =>
          position
            ? {
                position,
                // Above the selection's last line, like VS Code's hints, so a folded region or
                // the next change below never covers it.
                preference: [
                  monaco.editor.ContentWidgetPositionPreference.ABOVE,
                  monaco.editor.ContentWidgetPositionPreference.BELOW,
                ],
              }
            : null,
      };
      const hide = () => {
        if (!shown) return;
        shown = false;
        editor.removeContentWidget(contentWidget);
        setWidget((current) => (current?.domNode === domNode ? null : current));
      };
      const update = () => {
        const selection = editor.getSelection();
        const lines = selectedLines(editor);
        if (!selection || selection.isEmpty() || !lines) {
          hide();
          return;
        }
        position = { lineNumber: selection.endLineNumber, column: selection.endColumn };
        if (shown) editor.layoutContentWidget(contentWidget);
        else {
          editor.addContentWidget(contentWidget);
          shown = true;
        }
        setWidget({ domNode, selection: { side, ...lines } });
      };
      let pointerDown = false;
      disposables.push(
        editor.onMouseDown(() => {
          pointerDown = true;
          hide();
        }),
        editor.onMouseUp(() => {
          pointerDown = false;
          update();
        }),
        editor.onDidChangeCursorSelection((event) => {
          // Mouse selections show their actions on release; keyboard ones as they change.
          if (!pointerDown && event.source !== "mouse") update();
          if (event.selection.isEmpty()) hide();
        }),
        editor.onDidChangeModel(hide),
        { dispose: hide },
      );
    }
    return () => {
      for (const disposable of disposables) disposable.dispose();
    };
  }, [diffEditor, monaco]);

  if (!widget) return null;
  return createPortal(
    <SelectionActionsBar
      selection={widget.selection}
      commentable={canComment && targets[widget.selection.side].has(widget.selection.endLine)}
      latest={latest}
      labels={labels}
    />,
    widget.domNode,
  );
}

function SelectionActionsBar({
  selection,
  commentable,
  latest,
  labels,
}: {
  selection: DiffSelection;
  commentable: boolean;
  latest: {
    current: {
      onComment(side: DiffSide, line: number): void;
      onAddToChat(selection: DiffSelection): void;
    };
  };
  labels: { comment: string; addToChat: string };
}) {
  const comment = useCallback(
    () => latest.current.onComment(selection.side, selection.endLine),
    [latest, selection.endLine, selection.side],
  );
  const addToChat = useCallback(() => latest.current.onAddToChat(selection), [latest, selection]);
  return (
    <View style={styles.bar} testID="file-diff-selection-actions">
      {commentable ? (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={MessageSquarePlus}
          onPress={comment}
          testID="file-diff-selection-comment"
        >
          {labels.comment}
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        leftIcon={MessageCirclePlus}
        onPress={addToChat}
        testID="file-diff-selection-chat"
      >
        {`${labels.addToChat}  ${ADD_TO_CHAT_SHORTCUT}`}
      </Button>
    </View>
  );
}

const ADD_TO_CHAT_SHORTCUT = isMacUserAgent() ? "⌘L" : "Ctrl+L";

const styles = StyleSheet.create((theme) => ({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    marginTop: 4,
    padding: 2,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
}));
