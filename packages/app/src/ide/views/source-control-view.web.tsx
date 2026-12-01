import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ScrollView,
  Text,
  View,
  type NativeSyntheticEvent,
  type TextInputKeyPressEventData,
} from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  ArrowDown,
  ArrowUp,
  Check,
  FileText,
  Minus,
  Plus,
  RefreshCw,
  Undo2,
} from "lucide-react-native";
import { Button } from "@/components/ui/button";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressHighlight } from "@/components/ui/press-highlight";
import { EditingTextInput, type EditingTextInputHandle } from "@/components/ui/text-input";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useToast } from "@/contexts/toast-context";
import { useCheckoutGitActionsStore } from "@/git/actions-store";
import { useCheckoutDiffQuery } from "@/git/use-diff-query";
import type { IdeGitCommit, IdeGitStatus, IdeGitStatusEntry } from "@/ide/plugin";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { confirmDialog } from "@/utils/confirm-dialog";
import { isMacUserAgent } from "@/utils/mac-user-agent";
import {
  FileLabel,
  SectionHeader,
  ValueButton,
  ViewMessage,
  ideViewStyles,
  toWorkspacePath,
  useIdeView,
} from "./common.web";
import { CommitRow } from "./history-view.web";

const ThemedRefresh = withUnistyles(RefreshCw);
const ThemedPlus = withUnistyles(Plus);
const ThemedMinus = withUnistyles(Minus);
const ThemedUndo = withUnistyles(Undo2);
const ThemedFile = withUnistyles(FileText);
const ThemedPull = withUnistyles(ArrowDown);
const ThemedPush = withUnistyles(ArrowUp);
const ThemedCheck = withUnistyles(Check);
const placeholderColor = (theme: Theme) => ({ placeholderTextColor: theme.colors.foregroundMuted });
const ThemedInput = withUnistyles(EditingTextInput, placeholderColor);

const STATUS_POLL_MS = 5_000;
const HISTORY_PAGE = 30;

/** VS Code's status letters and colours. */
const STATUS_COLORS: Record<IdeGitStatusEntry["status"], string> = {
  M: "#e2c08d",
  A: "#81b88b",
  D: "#c74e39",
  R: "#73c991",
  U: "#73c991",
  C: "#e4676b",
  T: "#e2c08d",
};

/** The index and working tree, refreshed while the view shows and after edits and actions. */
function useGitStatus() {
  const { serverId, cwd, plugin } = useIdeView();
  const active = useRetainedPanelActive();
  const [status, setStatus] = useState<IdeGitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!plugin || !cwd) return;
    try {
      setStatus(await plugin.gitStatus({ cwd }));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [cwd, plugin]);
  const { files } = useCheckoutDiffQuery({
    serverId,
    cwd: cwd ?? "",
    mode: "uncommitted",
    ignoreWhitespace: false,
    enabled: Boolean(cwd),
  });
  const changeKey = files
    .map((file) => `${file.path}:${file.additions}:${file.deletions}`)
    .join("|");
  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = setInterval(() => void refresh(), STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [active, changeKey, refresh]);
  return { status, error, refresh };
}

function useGitHistory(refreshKey: string) {
  const { cwd, plugin } = useIdeView();
  const [commits, setCommits] = useState<IdeGitCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const load = useCallback(
    async (skip: number) => {
      if (!plugin || !cwd) return;
      const page = await plugin
        .gitLog({ cwd, path: null, skip, limit: HISTORY_PAGE })
        .catch(() => ({ commits: [], hasMore: false }));
      setCommits((current) => (skip === 0 ? page.commits : [...current, ...page.commits]));
      setHasMore(page.hasMore);
    },
    [cwd, plugin],
  );
  useEffect(() => {
    void load(0);
  }, [load, refreshKey]);
  const more = useCallback(() => void load(commits.length), [commits.length, load]);
  return { commits, hasMore, more };
}

/** VS Code's Source Control: stage, unstage and discard files, commit, pull and push, history. */
export function SourceControlView() {
  const { t } = useTranslation();
  const toast = useToast();
  const { serverId, cwd, plugin, openFile, openFileDiff, openCommit } = useIdeView();
  const { status, error, refresh } = useGitStatus();
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const runGit = useCheckoutGitActionsStore();
  const [message, setMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const messageRef = useRef<EditingTextInputHandle>(null);
  const history = useGitHistory(
    status ? `${status.head ?? ""}:${status.branch}:${status.ahead}:${status.behind}` : "",
  );
  const root = status?.root ?? cwd ?? "";
  const workspacePath = useCallback(
    (path: string) => toWorkspacePath(root, cwd ?? root, path),
    [cwd, root],
  );

  const stage = useCallback(
    async (paths: string[], staged: boolean) => {
      if (!plugin || !cwd) return;
      await plugin
        .gitStage({ cwd, paths, stage: staged })
        .catch((cause: unknown) =>
          toast.error(cause instanceof Error ? cause.message : String(cause)),
        );
      await refresh();
    },
    [cwd, plugin, refresh, toast],
  );
  const discard = useCallback(
    async (entries: IdeGitStatusEntry[]) => {
      if (!cwd || entries.length === 0) return;
      const confirmed = await confirmDialog({
        title: t("workspace.fileActions.confirmRevert.title"),
        message:
          entries.length === 1
            ? t("workspace.fileActions.confirmRevert.message", { name: entries[0]!.path })
            : t("panels.ide.discardAllMessage", { count: entries.length }),
        confirmLabel: t("workspace.fileActions.confirmRevert.confirm"),
        cancelLabel: t("workspace.fileActions.confirmRevert.cancel"),
        destructive: true,
      });
      if (!confirmed) return;
      try {
        await runGit.discardChanges({
          serverId,
          cwd,
          paths: entries.flatMap((entry) =>
            [entry.path, entry.oldPath]
              .filter((path): path is string => Boolean(path))
              .map(workspacePath),
          ),
        });
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : String(cause));
      }
      await refresh();
    },
    [cwd, refresh, runGit, serverId, t, toast, workspacePath],
  );
  const commit = useCallback(async () => {
    if (!client || !cwd || !status || committing) return;
    setCommitting(true);
    try {
      // Like VS Code's smart commit: with nothing staged, commit every change.
      const payload = await client.checkoutCommit(cwd, {
        message: message.trim() || undefined,
        addAll: status.staged.length === 0,
      });
      if (payload.error) throw new Error(payload.error.message);
      setMessage("");
      messageRef.current?.replaceText("");
      toast.show(t("panels.ide.committed"));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCommitting(false);
      await refresh();
    }
  }, [client, committing, cwd, message, refresh, status, t, toast]);
  const sync = useCallback(
    async (direction: "pull" | "push") => {
      if (!cwd) return;
      try {
        await runGit[direction]({ serverId, cwd });
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : String(cause));
      }
      await refresh();
    },
    [cwd, refresh, runGit, serverId, toast],
  );
  const stageAll = useCallback((paths: string[]) => void stage(paths, true), [stage]);
  const unstageAll = useCallback((paths: string[]) => void stage(paths, false), [stage]);
  const discardEntries = useCallback(
    (entries: IdeGitStatusEntry[]) => void discard(entries),
    [discard],
  );

  if (!plugin) return <ViewMessage>{t("panels.fileDiff.pluginMissing")}</ViewMessage>;
  if (error && !status) return <ViewMessage>{error}</ViewMessage>;
  return (
    <View style={ideViewStyles.container} testID="source-control-view">
      <ScmToolbar status={status} onSync={sync} onRefresh={refresh} />
      <CommitBox
        status={status}
        message={message}
        committing={committing}
        inputRef={messageRef}
        onMessage={setMessage}
        onCommit={commit}
      />
      <ScrollView style={ideViewStyles.list}>
        {status?.conflicts.length ? (
          <StatusSection
            title={t("panels.ide.mergeChanges")}
            entries={status.conflicts}
            testID="source-control-conflicts"
            onOpen={openFile}
            onOpenDiff={openFileDiff}
            workspacePath={workspacePath}
            onStage={stageAll}
          />
        ) : null}
        {status?.staged.length ? (
          <StatusSection
            title={t("panels.ide.stagedChanges")}
            entries={status.staged}
            testID="source-control-staged"
            onOpen={openFile}
            onOpenDiff={openFileDiff}
            workspacePath={workspacePath}
            onUnstage={unstageAll}
          />
        ) : null}
        {status ? (
          <StatusSection
            title={t("panels.ide.changes")}
            entries={status.unstaged}
            testID="source-control-unstaged"
            onOpen={openFile}
            onOpenDiff={openFileDiff}
            workspacePath={workspacePath}
            onStage={stageAll}
            onDiscard={discardEntries}
          />
        ) : null}
        <HistorySection
          commits={history.commits}
          hasMore={history.hasMore}
          onMore={history.more}
          onOpen={openCommit}
        />
      </ScrollView>
    </View>
  );
}

/** The branch, how far it is from its upstream, and pull, push and refresh. */
function ScmToolbar({
  status,
  onSync,
  onRefresh,
}: {
  status: IdeGitStatus | null;
  onSync(direction: "pull" | "push"): Promise<void>;
  onRefresh(): Promise<void>;
}) {
  const { t } = useTranslation();
  const sync = useCallback((direction: "pull" | "push") => void onSync(direction), [onSync]);
  const refresh = useCallback(() => void onRefresh(), [onRefresh]);
  const distance =
    status && (status.ahead || status.behind) ? `  ↓${status.behind} ↑${status.ahead}` : "";
  return (
    <View style={ideViewStyles.toolbar}>
      <Text style={styles.branch} numberOfLines={1} testID="source-control-branch">
        {(status?.branch ?? t("panels.ide.detached")) + distance}
      </Text>
      <ValueButton
        label={t("panels.ide.pull")}
        icon={ThemedPull}
        value="pull"
        onPress={sync}
        testID="source-control-pull"
      />
      <ValueButton
        label={t("panels.ide.push")}
        icon={ThemedPush}
        value="push"
        onPress={sync}
        testID="source-control-push"
      />
      <ToolbarButton
        label={t("panels.ide.refresh")}
        testID="source-control-refresh"
        onPress={refresh}
      >
        <ThemedRefresh size={14} uniProps={extraMutedIconColorMapping} />
      </ToolbarButton>
    </View>
  );
}

/** The message box and Commit; with nothing staged, Commit commits every change. */
function CommitBox({
  status,
  message,
  committing,
  inputRef,
  onMessage,
  onCommit,
}: {
  status: IdeGitStatus | null;
  message: string;
  committing: boolean;
  inputRef: RefObject<EditingTextInputHandle | null>;
  onMessage(message: string): void;
  onCommit(): Promise<void>;
}) {
  const { t } = useTranslation();
  const commit = useCallback(() => void onCommit(), [onCommit]);
  const onKeyPress = useCallback(
    (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
      const native = event.nativeEvent as TextInputKeyPressEventData & {
        ctrlKey?: boolean;
        metaKey?: boolean;
      };
      if (native.key === "Enter" && (native.ctrlKey || native.metaKey)) commit();
    },
    [commit],
  );
  const changes = status
    ? status.staged.length + status.unstaged.length + status.conflicts.length
    : 0;
  return (
    <View style={styles.commitBox}>
      <ThemedInput
        ref={inputRef}
        initialValue=""
        onChangeText={onMessage}
        onKeyPress={onKeyPress}
        placeholder={t("panels.ide.commitPlaceholder", {
          shortcut: isMacUserAgent() ? "⌘Enter" : "Ctrl+Enter",
        })}
        accessibilityLabel={t("panels.ide.commitMessage")}
        multiline
        style={styles.message}
        testID="source-control-message"
      />
      <Button
        size="sm"
        leftIcon={ThemedCheck}
        disabled={!status || changes === 0 || committing}
        onPress={commit}
        testID="source-control-commit"
      >
        {status && status.staged.length === 0 ? t("panels.ide.commitAll") : t("panels.ide.commit")}
      </Button>
      {message.trim() ? null : <Text style={styles.hint}>{t("panels.ide.commitMessageHint")}</Text>}
    </View>
  );
}

function StatusSection({
  title,
  entries,
  testID,
  onOpen,
  onOpenDiff,
  workspacePath,
  onStage,
  onUnstage,
  onDiscard,
}: {
  title: string;
  entries: IdeGitStatusEntry[];
  testID: string;
  onOpen(path: string): void;
  onOpenDiff(path: string): void;
  workspacePath(path: string): string;
  onStage?(paths: string[]): void;
  onUnstage?(paths: string[]): void;
  onDiscard?(entries: IdeGitStatusEntry[]): void;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed((value) => !value), []);
  const paths = useMemo(() => entries.map((entry) => entry.path), [entries]);
  return (
    <View testID={testID}>
      <SectionHeader title={title} count={entries.length} collapsed={collapsed} onToggle={toggle}>
        {onDiscard && entries.length ? (
          <ValueButton
            label={t("panels.ide.discardAll")}
            icon={ThemedUndo}
            value={entries}
            onPress={onDiscard}
            testID={`${testID}-discard-all`}
          />
        ) : null}
        {onStage && entries.length ? (
          <ValueButton
            label={t("panels.ide.stageAll")}
            icon={ThemedPlus}
            value={paths}
            onPress={onStage}
            testID={`${testID}-stage-all`}
          />
        ) : null}
        {onUnstage && entries.length ? (
          <ValueButton
            label={t("panels.ide.unstageAll")}
            icon={ThemedMinus}
            value={paths}
            onPress={onUnstage}
            testID={`${testID}-unstage-all`}
          />
        ) : null}
      </SectionHeader>
      {collapsed
        ? null
        : entries.map((entry) => (
            <StatusRow
              key={`${entry.status}:${entry.path}`}
              entry={entry}
              testID={testID}
              onOpen={onOpen}
              onOpenDiff={onOpenDiff}
              workspacePath={workspacePath}
              onStage={onStage}
              onUnstage={onUnstage}
              onDiscard={onDiscard}
            />
          ))}
    </View>
  );
}

const StatusRow = memo(function StatusRow({
  entry,
  testID,
  onOpen,
  onOpenDiff,
  workspacePath,
  onStage,
  onUnstage,
  onDiscard,
}: {
  entry: IdeGitStatusEntry;
  testID: string;
  onOpen(path: string): void;
  onOpenDiff(path: string): void;
  workspacePath(path: string): string;
  onStage?(paths: string[]): void;
  onUnstage?(paths: string[]): void;
  onDiscard?(entries: IdeGitStatusEntry[]): void;
}) {
  const { t } = useTranslation();
  const path = workspacePath(entry.path);
  const deleted = entry.status === "D";
  const openDiff = useCallback(() => onOpenDiff(path), [onOpenDiff, path]);
  const entries = useMemo(() => [entry], [entry]);
  const paths = useMemo(() => [entry.path], [entry.path]);
  const statusStyle = useMemo(
    () => [styles.statusLetter, { color: STATUS_COLORS[entry.status] }],
    [entry.status],
  );
  return (
    <View style={styles.statusRow} testID={`${testID}-row`}>
      <PressHighlight
        accessibilityRole="button"
        style={styles.statusPress}
        onPress={openDiff}
        testID={`${testID}-file`}
      >
        <FileLabel path={entry.path} muted={deleted} />
      </PressHighlight>
      {deleted ? null : (
        <ValueButton
          label={t("panels.fileDiff.openFile")}
          icon={ThemedFile}
          value={path}
          onPress={onOpen}
          testID={`${testID}-open`}
        />
      )}
      {onDiscard ? (
        <ValueButton
          label={t("panels.ide.discard")}
          icon={ThemedUndo}
          value={entries}
          onPress={onDiscard}
          testID={`${testID}-discard`}
        />
      ) : null}
      {onStage ? (
        <ValueButton
          label={t("panels.ide.stage")}
          icon={ThemedPlus}
          value={paths}
          onPress={onStage}
          testID={`${testID}-stage`}
        />
      ) : null}
      {onUnstage ? (
        <ValueButton
          label={t("panels.ide.unstage")}
          icon={ThemedMinus}
          value={paths}
          onPress={onUnstage}
          testID={`${testID}-unstage`}
        />
      ) : null}
      <Text style={statusStyle}>{entry.status}</Text>
    </View>
  );
});

function HistorySection({
  commits,
  hasMore,
  onMore,
  onOpen,
}: {
  commits: IdeGitCommit[];
  hasMore: boolean;
  onMore(): void;
  onOpen(sha: string): void;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed((value) => !value), []);
  return (
    <View testID="source-control-history">
      <SectionHeader title={t("panels.ide.history")} collapsed={collapsed} onToggle={toggle} />
      {collapsed ? null : (
        <>
          {commits.map((commit) => (
            <CommitRow key={commit.sha} commit={commit} onOpen={onOpen} />
          ))}
          {hasMore ? (
            <Button size="sm" variant="ghost" onPress={onMore} testID="source-control-history-more">
              {t("panels.ide.loadMore")}
            </Button>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  branch: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: "600",
  },
  commitBox: {
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    paddingBottom: theme.spacing[2],
  },
  message: {
    minHeight: 52,
    maxHeight: 160,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    outlineWidth: 0,
  },
  hint: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm - 1 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingRight: theme.spacing[2],
    minHeight: 22,
  },
  statusPress: {
    flex: 1,
    minWidth: 0,
    paddingLeft: theme.spacing[6],
    minHeight: 22,
    justifyContent: "center",
  },
  statusLetter: { width: 14, textAlign: "center", fontSize: theme.fontSize.sm, fontWeight: "600" },
}));
