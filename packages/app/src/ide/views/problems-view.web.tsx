import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { CircleX, Info, RefreshCw, TriangleAlert } from "lucide-react-native";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SearchField } from "@/components/ui/search-field";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useCheckoutDiffQuery } from "@/git/use-diff-query";
import type { IdeProblem, IdeProblemsResult } from "@/ide/plugin";
import type { Theme } from "@/styles/theme";
import {
  SectionHeader,
  ViewMessage,
  ideViewStyles,
  toWorkspacePath,
  useIdeView,
} from "./common.web";

const ThemedRefresh = withUnistyles(RefreshCw);
const ThemedError = withUnistyles(CircleX);
const ThemedWarning = withUnistyles(TriangleAlert);
const ThemedInfo = withUnistyles(Info);
const errorColor = (theme: Theme) => ({ color: theme.colors.destructive });
const warningColor = (theme: Theme) => ({ color: theme.colors.palette.amber[500] });
const infoColor = (theme: Theme) => ({ color: theme.colors.palette.blue[400] });

/** A check runs the project's type checker; give an agent's burst of edits time to settle. */
const RECHECK_DELAY_MS = 3_000;
const POLL_DELAY_MS = 500;

/**
 * The project's problems from the plugin's check, which a running check answers as `running`:
 * keeps asking until it is done. Edits in the working tree check again.
 */
function useProblems() {
  const { serverId, cwd, plugin } = useIdeView();
  const active = useRetainedPanelActive();
  const [result, setResult] = useState<Extract<IdeProblemsResult, { status: "done" }> | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);

  const check = useCallback(
    async (refresh: boolean) => {
      if (!plugin || !cwd) return;
      const current = ++generation.current;
      setRunning(true);
      setError(null);
      try {
        let next = await plugin.problems({ cwd, refresh });
        while (next.status === "running" && current === generation.current) {
          await new Promise((resolve) => setTimeout(resolve, POLL_DELAY_MS));
          next = await plugin.problems({ cwd, refresh: false });
        }
        if (current !== generation.current || next.status !== "done") return;
        setResult(next);
      } catch (cause) {
        if (current === generation.current)
          setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (current === generation.current) setRunning(false);
      }
    },
    [cwd, plugin],
  );

  useEffect(() => {
    if (active) void check(false);
  }, [active, check]);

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
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastKey.current === null) {
      lastKey.current = changeKey;
      return;
    }
    if (lastKey.current === changeKey || !active) return;
    lastKey.current = changeKey;
    const timer = setTimeout(() => void check(true), RECHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active, changeKey, check]);

  const refresh = useCallback(() => void check(true), [check]);
  return { result, running, error, refresh, pluginMissing: !plugin, cwd };
}

interface ProblemGroup {
  path: string;
  problems: IdeProblem[];
}

function groupProblems(problems: IdeProblem[], filter: string): ProblemGroup[] {
  const needle = filter.trim().toLowerCase();
  const groups = new Map<string, IdeProblem[]>();
  for (const problem of problems) {
    if (
      needle &&
      !`${problem.path} ${problem.message} ${problem.code ?? ""} ${problem.source}`
        .toLowerCase()
        .includes(needle)
    )
      continue;
    const list = groups.get(problem.path) ?? [];
    list.push(problem);
    groups.set(problem.path, list);
  }
  return [...groups.entries()].map(([path, list]) => ({ path, problems: list }));
}

/** VS Code's Problems: the project's errors and warnings from pyright and ruff, by file. */
export function ProblemsView() {
  const { t } = useTranslation();
  const { openFile } = useIdeView();
  const { result, running, error, refresh, pluginMissing, cwd } = useProblems();
  const [filter, setFilter] = useState("");
  const groups = useMemo(
    () => (result ? groupProblems(result.problems, filter) : []),
    [filter, result],
  );
  const counts = useMemo(() => {
    const problems = result?.problems ?? [];
    return {
      errors: problems.filter((problem) => problem.severity === "error").length,
      warnings: problems.filter((problem) => problem.severity === "warning").length,
    };
  }, [result]);
  const root = result?.root ?? cwd ?? "";
  const open = useCallback(
    (problem: IdeProblem) =>
      openFile(toWorkspacePath(root, cwd ?? root, problem.path), problem.line),
    [cwd, openFile, root],
  );

  if (pluginMissing) return <ViewMessage>{t("panels.fileDiff.pluginMissing")}</ViewMessage>;
  return (
    <View style={ideViewStyles.container} testID="problems-view">
      <View style={ideViewStyles.toolbar}>
        <SearchField
          value={filter}
          onChangeText={setFilter}
          placeholder={t("panels.ide.problemsFilter")}
          clearAccessibilityLabel={t("panels.ide.clear")}
          size="sm"
          fullWidth
          testID="problems-filter"
        />
        <ToolbarButton
          label={t("panels.ide.refresh")}
          disabled={running}
          testID="problems-refresh"
          onPress={refresh}
        >
          <ThemedRefresh size={14} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
      </View>
      <Text style={ideViewStyles.summary} testID="problems-summary">
        {running ? t("panels.ide.problemsChecking") : t("panels.ide.problemsSummary", counts)}
        {result ? ` · ${toolsSummary(result.tools)}` : ""}
      </Text>
      {error ? <ViewMessage>{error}</ViewMessage> : null}
      {result && result.problems.length === 0 && !running ? (
        <ViewMessage testID="problems-empty">{t("panels.ide.problemsNone")}</ViewMessage>
      ) : null}
      <ScrollView style={ideViewStyles.list}>
        {groups.map((group) => (
          <ProblemFile key={group.path} group={group} onOpen={open} />
        ))}
        {result?.truncated ? <ViewMessage>{t("panels.ide.problemsTruncated")}</ViewMessage> : null}
      </ScrollView>
    </View>
  );
}

function toolsSummary(tools: { name: string; ran: boolean; note: string | null }[]): string {
  return tools
    .map((tool) => (tool.ran ? tool.name : `${tool.name}: ${tool.note ?? "—"}`))
    .join(", ");
}

const ProblemFile = memo(function ProblemFile({
  group,
  onOpen,
}: {
  group: ProblemGroup;
  onOpen(problem: IdeProblem): void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed((value) => !value), []);
  return (
    <View testID="problems-file">
      <SectionHeader
        path={group.path}
        count={group.problems.length}
        collapsed={collapsed}
        onToggle={toggle}
      />
      {collapsed
        ? null
        : group.problems.map((problem) => (
            <ProblemRow
              key={`${problem.source}:${problem.line}:${problem.column}:${problem.code ?? ""}:${problem.message}`}
              problem={problem}
              onOpen={onOpen}
            />
          ))}
    </View>
  );
});

const ProblemRow = memo(function ProblemRow({
  problem,
  onOpen,
}: {
  problem: IdeProblem;
  onOpen(problem: IdeProblem): void;
}) {
  const open = useCallback(() => onOpen(problem), [onOpen, problem]);
  return (
    <PressHighlight
      accessibilityRole="button"
      style={styles.row}
      onPress={open}
      testID="problems-row"
    >
      <SeverityIcon severity={problem.severity} />
      <Text style={ideViewStyles.rowText} numberOfLines={2}>
        {problem.message}
        <Text style={ideViewStyles.rowMuted}>
          {`  ${problem.source}${problem.code ? `(${problem.code})` : ""} [${problem.line}, ${problem.column}]`}
        </Text>
      </Text>
    </PressHighlight>
  );
});

function SeverityIcon({ severity }: { severity: IdeProblem["severity"] }) {
  if (severity === "error") return <ThemedError size={14} uniProps={errorColor} />;
  if (severity === "warning") return <ThemedWarning size={14} uniProps={warningColor} />;
  return <ThemedInfo size={14} uniProps={infoColor} />;
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingVertical: 2,
    paddingLeft: theme.spacing[6],
    paddingRight: theme.spacing[2],
  },
}));
