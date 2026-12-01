import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import invariant from "tiny-invariant";
import { createMaterialFileIcon } from "@/components/material-file-icon";
import { FileDiffView } from "@/ide/diff/file-diff-view";
import { usePaneContext } from "@/panels/pane-context";
import { definePanel } from "@/panels/panel-registry";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import type { WorkspaceFileDiffTabTarget } from "@/workspace-tabs/model";

function useFileDiffPanelDescriptor(target: WorkspaceFileDiffTabTarget) {
  const { t } = useTranslation();
  const fileName = target.path.split("/").findLast(Boolean) ?? target.path;
  const icon = useMemo(() => createMaterialFileIcon(fileName), [fileName]);
  const subtitle = target.sha
    ? t("panels.fileDiff.commit", { sha: target.sha.slice(0, 7) })
    : t("panels.fileDiff.tabSubtitle");
  return {
    label: fileName,
    subtitle,
    tooltip: `${target.path} (${subtitle})`,
    titleState: "ready" as const,
    icon,
    statusBucket: null,
  };
}

function FileDiffPanel() {
  const { t } = useTranslation();
  const {
    serverId,
    workspaceId,
    target,
    openFileInWorkspace,
    openPreferredTarget,
    retargetCurrentTab,
  } = usePaneContext();
  const cwd = useWorkspaceDirectory(serverId, workspaceId);
  invariant(target.kind === "file_diff", "FileDiffPanel requires file_diff target");
  const path = target.path;
  const sha = target.sha;
  const openFile = useCallback(
    (filePath: string, line?: number) =>
      openFileInWorkspace({
        location: line ? { path: filePath, lineStart: line } : { path: filePath },
        disposition: "preferred",
      }),
    [openFileInWorkspace],
  );
  const openChanges = useCallback(
    () =>
      openPreferredTarget(
        sha
          ? { kind: "commit_diff", sha }
          : { kind: "working_diff", focusPath: path, focusRequestId: Date.now() },
        "diffs",
      ),
    [openPreferredTarget, path, sha],
  );
  const openFileDiff = useCallback(
    (filePath: string) => retargetCurrentTab({ kind: "file_diff", path: filePath }),
    [retargetCurrentTab],
  );
  if (!cwd) {
    return (
      <View style={CENTERED_STYLE}>
        <Text>{t("panels.diff.directoryMissing")}</Text>
      </View>
    );
  }
  return (
    <FileDiffView
      serverId={serverId}
      workspaceId={workspaceId}
      cwd={cwd}
      target={target}
      onOpenFile={openFile}
      onOpenChanges={openChanges}
      onOpenFileDiff={openFileDiff}
    />
  );
}

const CENTERED_STYLE = {
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
} as const;

export const fileDiffPanelRegistration = definePanel("file_diff", {
  component: FileDiffPanel,
  useDescriptor: useFileDiffPanelDescriptor,
});
