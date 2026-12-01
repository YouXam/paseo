import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { create } from "zustand";
import {
  ChevronDown,
  ChevronRight,
  Ellipsis,
  EyeOff,
  Replace,
  ReplaceAll,
  X,
} from "lucide-react-native";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressHighlight } from "@/components/ui/press-highlight";
import { EditingTextInput, type EditingTextInputHandle } from "@/components/ui/text-input";
import { useToast } from "@/contexts/toast-context";
import type { IdeSearchMatch, IdeSearchQuery, IdeSearchResult } from "@/ide/plugin";
import type { Theme } from "@/styles/theme";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  SectionHeader,
  ValueButton,
  ViewMessage,
  ideViewStyles,
  toWorkspacePath,
  useIdeView,
} from "./common.web";

const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedEyeOff = withUnistyles(EyeOff);
const ThemedReplace = withUnistyles(Replace);
const ThemedReplaceAll = withUnistyles(ReplaceAll);
const ThemedX = withUnistyles(X);
const placeholderColor = (theme: Theme) => ({ placeholderTextColor: theme.colors.foregroundMuted });
const ThemedInput = withUnistyles(EditingTextInput, placeholderColor);

const SEARCH_DELAY_MS = 300;

interface SearchState extends IdeSearchQuery {
  replacement: string;
  showReplace: boolean;
  showDetails: boolean;
}

const INITIAL: SearchState = {
  query: "",
  regex: false,
  caseSensitive: false,
  wholeWord: false,
  include: "",
  exclude: "",
  useIgnoreFiles: true,
  replacement: "",
  showReplace: false,
  showDetails: false,
};

/** The search of each workspace, kept while the view remounts, like VS Code's. */
const useSearchStates = create<{
  byWorkspace: Record<string, SearchState>;
  update(workspace: string, patch: Partial<SearchState>): void;
}>((set) => ({
  byWorkspace: {},
  update: (workspace, patch) =>
    set((state) => ({
      byWorkspace: {
        ...state.byWorkspace,
        [workspace]: { ...(state.byWorkspace[workspace] ?? INITIAL), ...patch },
      },
    })),
}));

function useSearch(cwd: string | null, state: SearchState) {
  const { plugin } = useIdeView();
  const [result, setResult] = useState<IdeSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const generation = useRef(0);
  const { query, regex, caseSensitive, wholeWord, include, exclude, useIgnoreFiles } = state;
  const search = useMemo(
    () => ({ query, regex, caseSensitive, wholeWord, include, exclude, useIgnoreFiles }),
    [caseSensitive, exclude, include, query, regex, useIgnoreFiles, wholeWord],
  );
  const run = useCallback(async () => {
    const current = ++generation.current;
    if (!plugin || !cwd || !search.query) {
      setResult(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      const next = await plugin.search({ cwd, search });
      if (current === generation.current) setResult(next);
    } catch (error) {
      if (current === generation.current)
        setResult({
          status: "invalid",
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      if (current === generation.current) setSearching(false);
    }
  }, [cwd, plugin, search]);
  useEffect(() => {
    const timer = setTimeout(() => void run(), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [run]);
  return { result, searching, search, rerun: run };
}

/** VS Code's Search: text across the project with ripgrep, with replace, includes and excludes. */
export function SearchView() {
  const { t } = useTranslation();
  const toast = useToast();
  const { cwd, plugin, openFile } = useIdeView();
  const workspace = cwd ?? "";
  const state = useSearchStates((store) => store.byWorkspace[workspace] ?? INITIAL);
  const updateStore = useSearchStates((store) => store.update);
  const update = useCallback(
    (patch: Partial<SearchState>) => updateStore(workspace, patch),
    [updateStore, workspace],
  );
  const { result, searching, search, rerun } = useSearch(cwd, state);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setDismissed(new Set()), [result]);
  const done = result?.status === "done" ? result : null;
  const files = useMemo(
    () => done?.files.filter((file) => !dismissed.has(file.path)) ?? [],
    [dismissed, done],
  );
  const root = done?.root ?? workspace;

  const replace = useCallback(
    async (targets: { path: string; matches?: { line: number; column: number }[] }[]) => {
      if (!plugin || !cwd || targets.length === 0) return;
      const outcome = await plugin
        .replace({ cwd, search, replacement: state.replacement, targets })
        .catch((error: unknown) => ({ replaced: 0, files: 0, failures: [String(error)] }));
      if (outcome.failures.length) toast.show(outcome.failures.join("\n"));
      else toast.show(t("panels.ide.replaced", { count: outcome.replaced, files: outcome.files }));
      await rerun();
    },
    [cwd, plugin, rerun, search, state.replacement, t, toast],
  );
  const replaceAll = useCallback(async () => {
    if (!done) return;
    const matches = files.reduce((sum, file) => sum + file.matches.length, 0);
    const confirmed = await confirmDialog({
      title: t("panels.ide.replaceAllTitle"),
      message: t("panels.ide.replaceAllMessage", {
        count: matches,
        files: files.length,
        replacement: state.replacement,
      }),
      confirmLabel: t("panels.ide.replaceAll"),
      destructive: true,
    });
    if (confirmed) await replace(files.map((file) => ({ path: file.path })));
  }, [done, files, replace, state.replacement, t]);
  const dismissFile = useCallback(
    (path: string) => setDismissed((current) => new Set([...current, path])),
    [],
  );
  const open = useCallback(
    (path: string, line: number) => openFile(toWorkspacePath(root, workspace, path), line),
    [openFile, root, workspace],
  );

  if (!plugin) return <ViewMessage>{t("panels.fileDiff.pluginMissing")}</ViewMessage>;
  return (
    <View style={ideViewStyles.container} testID="search-view">
      <SearchForm
        state={state}
        update={update}
        canReplace={files.length > 0}
        onReplaceAll={replaceAll}
      />
      <SearchSummary result={result} searching={searching} shownFiles={files.length} />
      <ScrollView style={ideViewStyles.list}>
        {files.map((file) => (
          <SearchFile
            key={file.path}
            path={file.path}
            matches={file.matches}
            replacement={state.showReplace ? state.replacement : null}
            onOpen={open}
            onReplace={replace}
            onDismiss={dismissFile}
          />
        ))}
      </ScrollView>
    </View>
  );
}

type TextField = "query" | "replacement" | "include" | "exclude";
type Flag =
  | "caseSensitive"
  | "wholeWord"
  | "regex"
  | "useIgnoreFiles"
  | "showReplace"
  | "showDetails";

/** The search box, the replace box and VS Code's "files to include/exclude". */
function SearchForm({
  state,
  update,
  canReplace,
  onReplaceAll,
}: {
  state: SearchState;
  update(patch: Partial<SearchState>): void;
  canReplace: boolean;
  onReplaceAll(): Promise<void>;
}) {
  const { t } = useTranslation();
  const latest = useRef(state);
  latest.current = state;
  const setText = useCallback(
    (field: TextField, value: string) => update({ [field]: value }),
    [update],
  );
  const toggle = useCallback((flag: Flag) => update({ [flag]: !latest.current[flag] }), [update]);
  const replaceAll = useCallback(() => void onReplaceAll(), [onReplaceAll]);
  const Chevron = state.showReplace ? ThemedChevronDown : ThemedChevronRight;
  return (
    <View style={styles.form}>
      <View style={styles.replaceToggle}>
        <ValueButton
          label={t("panels.ide.toggleReplace")}
          icon={Chevron}
          value="showReplace"
          onPress={toggle}
          testID="search-toggle-replace"
        />
      </View>
      <View style={styles.fields}>
        <QueryField
          field="query"
          value={state.query}
          placeholder={t("panels.ide.search")}
          onChange={setText}
          testID="search-query"
        >
          <FlagToggle
            label="Aa"
            title={t("panels.ide.matchCase")}
            flag="caseSensitive"
            on={state.caseSensitive}
            onToggle={toggle}
          />
          <FlagToggle
            label="ab"
            underline
            title={t("panels.ide.wholeWord")}
            flag="wholeWord"
            on={state.wholeWord}
            onToggle={toggle}
          />
          <FlagToggle
            label=".*"
            title={t("panels.ide.useRegex")}
            flag="regex"
            on={state.regex}
            onToggle={toggle}
          />
        </QueryField>
        {state.showReplace ? (
          <View style={styles.replaceRow}>
            <QueryField
              field="replacement"
              value={state.replacement}
              placeholder={t("panels.ide.replace")}
              onChange={setText}
              testID="search-replacement"
            />
            <ToolbarButton
              label={t("panels.ide.replaceAll")}
              disabled={!canReplace}
              testID="search-replace-all"
              onPress={replaceAll}
            >
              <ThemedReplaceAll size={14} uniProps={extraMutedIconColorMapping} />
            </ToolbarButton>
          </View>
        ) : null}
        <View style={styles.detailsToggleRow}>
          <ValueButton
            label={t("panels.ide.toggleDetails")}
            icon={ThemedEllipsis}
            value="showDetails"
            selected={state.showDetails}
            onPress={toggle}
            testID="search-toggle-details"
          />
        </View>
        {state.showDetails ? (
          <>
            <Text style={styles.fieldLabel}>{t("panels.ide.filesToInclude")}</Text>
            <QueryField
              field="include"
              value={state.include}
              placeholder={t("panels.ide.includeExample")}
              onChange={setText}
              testID="search-include"
            />
            <Text style={styles.fieldLabel}>{t("panels.ide.filesToExclude")}</Text>
            <QueryField
              field="exclude"
              value={state.exclude}
              placeholder={t("panels.ide.excludeExample")}
              onChange={setText}
              testID="search-exclude"
            >
              <FlagToggle
                icon
                title={t("panels.ide.useIgnoreFiles")}
                flag="useIgnoreFiles"
                on={state.useIgnoreFiles}
                onToggle={toggle}
              />
            </QueryField>
          </>
        ) : null}
      </View>
    </View>
  );
}

function SearchSummary({
  result,
  searching,
  shownFiles,
}: {
  result: IdeSearchResult | null;
  searching: boolean;
  shownFiles: number;
}) {
  const { t } = useTranslation();
  if (!result)
    return searching ? (
      <Text style={ideViewStyles.summary}>{t("panels.ide.searching")}</Text>
    ) : null;
  if (result.status !== "done")
    return (
      <ViewMessage testID="search-message">
        {result.status === "invalid" ? result.message : result.reason}
      </ViewMessage>
    );
  const summary =
    result.matchCount === 0
      ? t("panels.ide.noResults")
      : t("panels.ide.searchSummary", { count: result.matchCount, files: shownFiles });
  return (
    <Text style={ideViewStyles.summary} testID="search-summary">
      {summary}
      {result.truncated ? ` · ${t("panels.ide.searchTruncated")}` : ""}
    </Text>
  );
}

/** VS Code's find input: the text and its toggles inside one box. */
function QueryField({
  field,
  value,
  placeholder,
  onChange,
  children,
  testID,
}: {
  field: TextField;
  value: string;
  placeholder: string;
  onChange(field: TextField, value: string): void;
  children?: ReactNode;
  testID: string;
}) {
  const ref = useRef<EditingTextInputHandle>(null);
  const [focused, setFocused] = useState(false);
  const focus = useCallback(() => setFocused(true), []);
  const blur = useCallback(() => setFocused(false), []);
  const change = useCallback((text: string) => onChange(field, text), [field, onChange]);
  // The input owns its text; follow a value set from elsewhere, such as a cleared search.
  useEffect(() => {
    if (ref.current && ref.current.getText() !== value) ref.current.replaceText(value);
  }, [value]);
  return (
    <View style={focused ? styles.fieldFocused : styles.field}>
      <ThemedInput
        ref={ref}
        initialValue={value}
        onChangeText={change}
        onFocus={focus}
        onBlur={blur}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        testID={testID}
      />
      {children}
    </View>
  );
}

/** One of a field's toggles: match case, whole word, regex, or the ignore files. */
function FlagToggle({
  label,
  icon = false,
  underline = false,
  title,
  flag,
  on,
  onToggle,
}: {
  label?: string;
  icon?: boolean;
  underline?: boolean;
  title: string;
  flag: Flag;
  on: boolean;
  onToggle(flag: Flag): void;
}) {
  const press = useCallback(() => onToggle(flag), [flag, onToggle]);
  return (
    <PressHighlight
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      aria-checked={on}
      style={on ? styles.toggleOn : styles.toggle}
      onPress={press}
      testID={`search-flag-${flag}`}
    >
      {icon ? (
        <ThemedEyeOff size={13} uniProps={extraMutedIconColorMapping} />
      ) : (
        <Text style={underline ? styles.toggleTextUnderline : styles.toggleText}>{label}</Text>
      )}
    </PressHighlight>
  );
}

const SearchFile = memo(function SearchFile({
  path,
  matches,
  replacement,
  onOpen,
  onReplace,
  onDismiss,
}: {
  path: string;
  matches: IdeSearchMatch[];
  replacement: string | null;
  onOpen(path: string, line: number): void;
  onReplace(
    targets: { path: string; matches?: { line: number; column: number }[] }[],
  ): Promise<void>;
  onDismiss(path: string): void;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed((value) => !value), []);
  const replaceFile = useCallback(() => void onReplace([{ path }]), [onReplace, path]);
  const dismiss = useCallback(() => onDismiss(path), [onDismiss, path]);
  return (
    <View testID="search-file">
      <SectionHeader path={path} count={matches.length} collapsed={collapsed} onToggle={toggle}>
        {replacement !== null ? (
          <ToolbarButton
            label={t("panels.ide.replaceInFile")}
            testID="search-replace-file"
            onPress={replaceFile}
          >
            <ThemedReplaceAll size={13} uniProps={extraMutedIconColorMapping} />
          </ToolbarButton>
        ) : null}
        <ToolbarButton
          label={t("panels.ide.dismiss")}
          testID="search-dismiss-file"
          onPress={dismiss}
        >
          <ThemedX size={13} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
      </SectionHeader>
      {collapsed
        ? null
        : matches.map((match) => (
            <SearchMatchRow
              key={`${match.line}:${match.column}`}
              path={path}
              match={match}
              replacement={replacement}
              onOpen={onOpen}
              onReplace={onReplace}
            />
          ))}
    </View>
  );
});

const SearchMatchRow = memo(function SearchMatchRow({
  path,
  match,
  replacement,
  onOpen,
  onReplace,
}: {
  path: string;
  match: IdeSearchMatch;
  replacement: string | null;
  onOpen(path: string, line: number): void;
  onReplace(
    targets: { path: string; matches?: { line: number; column: number }[] }[],
  ): Promise<void>;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(path, match.line), [match.line, onOpen, path]);
  const replaceOne = useCallback(
    () => void onReplace([{ path, matches: [{ line: match.line, column: match.column }] }]),
    [match.column, match.line, onReplace, path],
  );
  const before = match.preview.slice(0, match.previewStart);
  const found = match.preview.slice(match.previewStart, match.previewEnd);
  const after = match.preview.slice(match.previewEnd);
  return (
    <View style={styles.matchRow}>
      <PressHighlight
        accessibilityRole="button"
        style={styles.matchPress}
        onPress={open}
        testID="search-match"
      >
        <Text style={styles.matchText} numberOfLines={1}>
          {before}
          <Text style={replacement === null ? styles.found : styles.foundReplaced}>{found}</Text>
          {replacement !== null ? <Text style={styles.replacement}>{replacement}</Text> : null}
          {after}
        </Text>
      </PressHighlight>
      {replacement !== null ? (
        <ToolbarButton
          label={t("panels.ide.replace")}
          testID="search-replace-match"
          onPress={replaceOne}
        >
          <ThemedReplace size={13} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
      ) : null}
    </View>
  );
});

const field = (theme: Theme) =>
  ({
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minHeight: 26,
    paddingLeft: theme.spacing[2],
    paddingRight: 2,
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    backgroundColor: theme.colors.surface1,
  }) as const;

const toggle = (theme: Theme) =>
  ({
    width: 22,
    height: 20,
    borderRadius: theme.borderRadius.sm,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  }) as const;

const styles = StyleSheet.create((theme) => ({
  form: {
    flexDirection: "row",
    gap: 2,
    paddingRight: theme.spacing[2],
    paddingTop: theme.spacing[2],
  },
  replaceToggle: { width: 22, alignItems: "center" },
  fields: { flex: 1, minWidth: 0, gap: theme.spacing[1] },
  replaceRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  detailsToggleRow: { flexDirection: "row", justifyContent: "flex-end", marginTop: -2 },
  fieldLabel: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm - 1 },
  field: { ...field(theme), flex: 1, borderColor: theme.colors.border },
  fieldFocused: { ...field(theme), flex: 1, borderColor: theme.colors.accent },
  input: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    outlineWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
  toggle: { ...toggle(theme), borderColor: "transparent" },
  toggleOn: {
    ...toggle(theme),
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.surface3,
  },
  toggleText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" },
  toggleTextUnderline: {
    color: theme.colors.foreground,
    fontSize: 12,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  matchRow: { flexDirection: "row", alignItems: "center", paddingRight: theme.spacing[2] },
  matchPress: {
    flex: 1,
    minWidth: 0,
    paddingLeft: theme.spacing[6],
    minHeight: 22,
    justifyContent: "center",
  },
  matchText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  found: {
    color: theme.colors.foreground,
    backgroundColor: "rgba(234, 92, 0, 0.33)",
  },
  foundReplaced: {
    color: theme.colors.foreground,
    backgroundColor: "rgba(255, 0, 0, 0.2)",
    textDecorationLine: "line-through",
  },
  replacement: { color: theme.colors.foreground, backgroundColor: "rgba(155, 185, 85, 0.3)" },
}));
