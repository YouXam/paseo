import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { confirmDialog } from "@/utils/confirm-dialog";
import type { FileConflictAlertState } from "./conflict-alert";
import {
  getFileConflictCallout,
  type FileEditorModel,
  type FileEditorSnapshot,
} from "./editor/model";

/** The conflict alert's state for the buffer: reload asks first when it would drop edits. */
export function useFileConflict(
  model: FileEditorModel,
  snapshot: FileEditorSnapshot,
): FileConflictAlertState | null {
  const { t } = useTranslation();
  const handleReload = useCallback(() => {
    if (!snapshot.modified) {
      void model.reload();
      return;
    }
    void (async () => {
      const confirmed = await confirmDialog({
        title: t("panels.file.editor.reloadTitle"),
        message: t("panels.file.editor.reloadMessage"),
        confirmLabel: t("panels.file.editor.reload"),
        destructive: true,
      });
      if (confirmed) void model.reload();
    })();
  }, [model, snapshot.modified, t]);
  const handleOverwrite = useCallback(() => void model.overwrite(), [model]);

  const callout = getFileConflictCallout(snapshot);
  let conflict: FileConflictAlertState | null = null;
  if (callout?.kind === "deleted") conflict = { kind: "deleted" };
  else if (callout) {
    conflict = {
      kind: "changed",
      canOverwrite: callout.canOverwrite,
      onReload: handleReload,
      onOverwrite: handleOverwrite,
    };
  }
  return conflict;
}
