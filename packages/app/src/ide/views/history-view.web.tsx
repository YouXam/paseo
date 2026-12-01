import { memo, useCallback, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import invariant from "tiny-invariant";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { IdeGitCommit } from "@/ide/plugin";
import { usePaneContext } from "@/panels/pane-context";
import { ViewMessage, ideViewStyles, toWorkspacePath, useIdeView } from "./common.web";

const PAGE = 50;

function relativeTime(seconds: number, language: string): string {
  const format = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const elapsed = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(elapsed) >= size) return format.format(Math.round(elapsed / size), unit);
  }
  return format.format(0, "minute");
}

/** One commit: its subject, author, age and short hash. */
export const CommitRow = memo(function CommitRow({
  commit,
  onOpen,
}: {
  commit: IdeGitCommit;
  onOpen(sha: string, commit: IdeGitCommit): void;
}) {
  const { i18n } = useTranslation();
  const open = useCallback(() => onOpen(commit.sha, commit), [commit, onOpen]);
  return (
    <PressHighlight
      accessibilityRole="button"
      style={styles.row}
      onPress={open}
      testID="git-commit-row"
    >
      <Text style={styles.subject} numberOfLines={1}>
        {commit.subject}
      </Text>
      <Text style={styles.meta} numberOfLines={1}>
        {`${commit.author} · ${relativeTime(commit.time, i18n.language)} · ${commit.shortSha}`}
        {commit.change && commit.change !== "M" ? ` · ${commit.change}` : ""}
      </Text>
    </PressHighlight>
  );
});

/**
 * VS Code's Timeline: a file's commits, following renames, or the branch's. A file's commit opens
 * that file's change in the commit; the branch's opens the whole commit.
 */
export function HistoryView() {
  const { t } = useTranslation();
  const { target } = usePaneContext();
  invariant(target.kind === "git_history", "HistoryView requires a git_history target");
  const path = target.path ?? null;
  const { cwd, plugin, openFileDiff, openCommit } = useIdeView();
  const [commits, setCommits] = useState<IdeGitCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [root, setRoot] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (skip: number) => {
      if (!plugin || !cwd) return;
      try {
        const page = await plugin.gitLog({ cwd, path, skip, limit: PAGE });
        setCommits((current) => (skip === 0 ? page.commits : [...current, ...page.commits]));
        setHasMore(page.hasMore);
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [cwd, path, plugin],
  );
  useEffect(() => {
    void load(0);
  }, [load]);
  useEffect(() => {
    if (!plugin || !cwd) return;
    void plugin
      .gitStatus({ cwd })
      .then((status) => setRoot(status.root))
      .catch(() => undefined);
  }, [cwd, plugin]);
  const more = useCallback(() => void load(commits.length), [commits.length, load]);
  const open = useCallback(
    (sha: string, commit: IdeGitCommit) => {
      if (path && commit.path && root && cwd)
        openFileDiff(toWorkspacePath(root, cwd, commit.path), sha);
      else openCommit(sha);
    },
    [cwd, openCommit, openFileDiff, path, root],
  );

  if (!plugin) return <ViewMessage>{t("panels.fileDiff.pluginMissing")}</ViewMessage>;
  return (
    <View style={ideViewStyles.container} testID="git-history-view">
      <Text style={ideViewStyles.summary} numberOfLines={1}>
        {path ?? t("panels.ide.history")}
      </Text>
      {error ? <ViewMessage>{error}</ViewMessage> : null}
      {!error && commits.length === 0 ? (
        <ViewMessage>{t("panels.ide.noHistory")}</ViewMessage>
      ) : null}
      <ScrollView style={ideViewStyles.list}>
        {commits.map((commit) => (
          <CommitRow key={commit.sha} commit={commit} onOpen={open} />
        ))}
        {hasMore ? (
          <Button size="sm" variant="ghost" onPress={more} testID="git-history-more">
            {t("panels.ide.loadMore")}
          </Button>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    gap: 1,
  },
  subject: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  meta: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm - 1 },
}));
