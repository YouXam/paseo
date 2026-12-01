import { useMemo } from "react";
import { withUnistyles } from "react-native-unistyles";
import { GitBranch, History, Search, TriangleAlert } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { IdeView } from "@/ide/views";
import { definePanel, type PanelPresentation } from "@/panels/panel-registry";
import type { WorkspaceGitHistoryTabTarget } from "@/workspace-tabs/model";

// FORK: the web IDE's views (`docs/editor-diff.md`).

const ThemedSearch = withUnistyles(Search);
const ThemedProblems = withUnistyles(TriangleAlert);
const ThemedSourceControl = withUnistyles(GitBranch);
const ThemedHistory = withUnistyles(History);

function presentation(
  key: "search" | "problems" | "sourceControl",
  icon: PanelPresentation["icon"],
): PanelPresentation {
  return {
    label: (t) => t(`panels.ide.${key}`),
    subtitle: (t) => t(`panels.ide.${key}`),
    tooltip: (t) => t(`panels.ide.${key}`),
    icon,
  };
}

function SearchPanel() {
  return <IdeView kind="search" />;
}

function ProblemsPanel() {
  return <IdeView kind="problems" />;
}

function SourceControlPanel() {
  return <IdeView kind="source_control" />;
}

function HistoryPanel() {
  return <IdeView kind="git_history" />;
}

function useHistoryDescriptor(target: WorkspaceGitHistoryTabTarget) {
  const { t } = useTranslation();
  const name = target.path ? (target.path.split("/").findLast(Boolean) ?? target.path) : null;
  return useMemo(
    () => ({
      label: name ? t("panels.ide.fileHistory", { name }) : t("panels.ide.history"),
      subtitle: target.path ?? t("panels.ide.history"),
      tooltip: target.path ?? t("panels.ide.history"),
      titleState: "ready" as const,
      icon: ThemedHistory,
      statusBucket: null,
    }),
    [name, t, target.path],
  );
}

export const searchPanelRegistration = definePanel("search", {
  component: SearchPanel,
  presentation: presentation("search", ThemedSearch),
});

export const problemsPanelRegistration = definePanel("problems", {
  component: ProblemsPanel,
  presentation: presentation("problems", ThemedProblems),
});

export const sourceControlPanelRegistration = definePanel("source_control", {
  component: SourceControlPanel,
  presentation: presentation("sourceControl", ThemedSourceControl),
});

export const gitHistoryPanelRegistration = definePanel("git_history", {
  component: HistoryPanel,
  useDescriptor: useHistoryDescriptor,
});
