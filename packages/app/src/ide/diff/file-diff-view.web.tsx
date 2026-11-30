import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  FileCode2,
  FileDiff,
  WrapText,
} from "lucide-react-native";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import {
  PaneContentToolbar,
  ToolbarButton,
  ToolbarControls,
  paneContentToolbarIconSize,
} from "@/components/ui/pane-content-toolbar";
import { extraMutedIconColorMapping, mutedIconColorMapping } from "@/components/ui/icon-color";
import type { FileEditorModel, FileEditorSnapshot } from "@/file-panels/source/editor/model";
import { DiffLayoutToggle } from "@/git/diff-pane";
import { useChangesPreferences } from "@/hooks/use-changes-preferences";
import { useAppSettings } from "@/hooks/use-settings";
import type { LspState } from "@/ide/lsp/connection";
import { languageForPath } from "@/ide/monaco/models";
import type { EditorAppearance } from "@/ide/monaco/theme";
import { useIdePlugin, type IdeComparison, type IdeFileSide } from "@/ide/plugin";
import type { Theme } from "@/styles/theme";
import type { FileDiffViewProps } from "./types";
import {
  useDiffEditor,
  useDiffLanguageServer,
  useDiffModels,
  useEditorActions,
  useMonaco,
  type DiffEditorOptions,
} from "./use-diff-editor";
import { useDiffSources } from "./use-diff-sources";

const ThemedChevronUp = withUnistyles(ChevronUp);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedChevronsDownUp = withUnistyles(ChevronsDownUp);
const ThemedWrapText = withUnistyles(WrapText);
const ThemedFileCode = withUnistyles(FileCode2);
const ThemedFileDiff = withUnistyles(FileDiff);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

type Translate = ReturnType<typeof useTranslation>["t"];

const appearanceFromTheme = (theme: Theme) => ({
  appearance: {
    colorScheme: theme.colorScheme,
    background: theme.colors.surface0,
    surface: theme.colors.surface1,
    foreground: theme.colors.foreground,
    foregroundMuted: theme.colors.foregroundMuted,
    border: theme.colors.border,
    accent: theme.colors.accentBright,
    selection: theme.colors.terminal.blue,
    cursor: theme.colors.terminal.cursor,
    addition: theme.colors.statusSuccess,
    deletion: theme.colors.statusDanger,
    warning: theme.colors.statusWarning,
    monoFont: theme.fontFamily.mono,
    codeFontSize: theme.fontSize.code,
    syntax: theme.colors.syntax,
  } satisfies EditorAppearance,
});

/**
 * One file's change in Monaco's diff editor, the way VS Code shows it: inline by default, side by
 * side on request, unchanged regions folded with expanders, sticky function headers, find, and,
 * when the new side is the working tree, editing that autosaves plus Python language features.
 */
export const FileDiffView = withUnistyles(FileDiffViewBody, appearanceFromTheme);

function FileDiffViewBody(props: FileDiffViewProps & { appearance: EditorAppearance }) {
  const { serverId, cwd, target, onOpenFile, onOpenChanges, appearance } = props;
  const { t, i18n } = useTranslation();
  const plugin = useIdePlugin(serverId);
  const { settings } = useAppSettings();
  const { preferences, updatePreferences } = useChangesPreferences();
  const { monaco, error: monacoError } = useMonaco(i18n.language);
  const sources = useDiffSources({ ...props, plugin, hideWhitespace: preferences.hideWhitespace });
  const [collapseUnchanged, setCollapseUnchanged] = useState(true);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const editorOptions = useEditorOptions({
    preferences,
    settings,
    appearance,
    collapseUnchanged,
    editable: sources.editable,
  });
  const { editor, cursor } = useDiffEditor(monaco, hostRef, appearance, editorOptions);
  const language = monaco ? languageForPath(monaco, target.path) : "plaintext";
  const models = useDiffModels({
    monaco,
    editor,
    data: sources.data,
    path: target.path,
    oldPath: sources.oldPath,
    language,
    editable: sources.editable,
    oldText: sources.oldText,
    newText: sources.newText,
  });
  const actionLabels = useMemo(
    () => ({
      save: t("panels.fileDiff.save"),
      nextChange: t("panels.fileDiff.nextChange"),
      previousChange: t("panels.fileDiff.previousChange"),
    }),
    [t],
  );
  useEditorActions({ monaco, editor, models, buffer: sources.buffer, labels: actionLabels });
  const lspState = useDiffLanguageServer({
    serverId,
    cwd,
    plugin,
    monaco,
    models,
    language,
    editable: sources.editable,
    root: sources.data?.root ?? null,
    onOpenFile,
  });

  const goToChange = useCallback(
    (direction: "next" | "previous") => {
      editor?.goToDiff(direction);
      editor?.getModifiedEditor().focus();
    },
    [editor],
  );
  const toggleLayout = useCallback(() => {
    void updatePreferences({ layout: preferences.layout === "unified" ? "split" : "unified" });
  }, [preferences.layout, updatePreferences]);
  const toggleWrap = useCallback(() => {
    void updatePreferences({ wrapLines: !preferences.wrapLines });
  }, [preferences.wrapLines, updatePreferences]);
  const toggleCollapse = useCallback(() => setCollapseUnchanged((value) => !value), []);
  const openFile = useCallback(
    () => onOpenFile(target.path, cursor.line),
    [cursor.line, onOpenFile, target.path],
  );

  const unavailable = describeUnavailable(t, {
    pluginMissing: !plugin,
    monacoError,
    sources,
  });
  const loading = !unavailable && !models;
  const renamed = sources.oldPath && sources.oldPath !== target.path ? sources.oldPath : null;

  return (
    <View style={styles.container} testID="file-diff-panel">
      <DiffToolbar
        path={renamed ? `${renamed} → ${target.path}` : target.path}
        subtitle={comparisonLabel(t, sources.comparison)}
        layout={preferences.layout}
        wrapLines={preferences.wrapLines}
        collapseUnchanged={collapseUnchanged}
        onPrevious={goToChange}
        onNext={goToChange}
        onToggleCollapse={toggleCollapse}
        onToggleWrap={toggleWrap}
        onToggleLayout={toggleLayout}
        onOpenFile={openFile}
        onOpenChanges={onOpenChanges}
      />
      {sources.buffer && sources.bufferSnapshot?.status === "conflict" ? (
        <ConflictBanner buffer={sources.buffer} snapshot={sources.bufferSnapshot} />
      ) : null}
      <View style={styles.body}>
        {/* A code surface: the app-wide UI font rule skips it, so Monaco keeps its code and icon fonts. */}
        <div ref={hostRef} data-pmono="" data-testid="file-diff-editor" style={HOST_STYLE} />
        {unavailable || loading ? (
          <View style={styles.overlay}>
            {unavailable ? (
              <>
                <Text style={styles.overlayText}>{unavailable}</Text>
                <Button size="sm" variant="outline" onPress={onOpenChanges}>
                  {t("panels.fileDiff.openChanges")}
                </Button>
              </>
            ) : (
              <ThemedLoadingSpinner size="small" uniProps={mutedIconColorMapping} />
            )}
          </View>
        ) : null}
      </View>
      <DiffStatusBar
        cursor={cursor}
        language={language}
        lspState={lspState}
        saveState={sources.bufferSnapshot}
      />
    </View>
  );
}

interface DiffToolbarProps {
  path: string;
  subtitle: string;
  layout: "unified" | "split";
  wrapLines: boolean;
  collapseUnchanged: boolean;
  onPrevious(direction: "previous"): void;
  onNext(direction: "next"): void;
  onToggleCollapse(): void;
  onToggleWrap(): void;
  onToggleLayout(): void;
  onOpenFile(): void;
  onOpenChanges(): void;
}

const DiffToolbar = memo(function DiffToolbar(props: DiffToolbarProps) {
  const { t } = useTranslation();
  const iconSize = paneContentToolbarIconSize(false);
  const { onPrevious, onNext } = props;
  const previous = useCallback(() => onPrevious("previous"), [onPrevious]);
  const next = useCallback(() => onNext("next"), [onNext]);
  return (
    <PaneContentToolbar style={styles.toolbar} testID="file-diff-toolbar">
      <View style={styles.title}>
        <Text style={styles.path} numberOfLines={1}>
          {props.path}
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {props.subtitle}
        </Text>
      </View>
      <ToolbarControls>
        <ToolbarButton
          label={t("panels.fileDiff.previousChange")}
          shortcut={PREVIOUS_SHORTCUT}
          testID="file-diff-previous"
          onPress={previous}
        >
          <ThemedChevronUp size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={t("panels.fileDiff.nextChange")}
          shortcut={NEXT_SHORTCUT}
          testID="file-diff-next"
          onPress={next}
        >
          <ThemedChevronDown size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={
            props.collapseUnchanged
              ? t("panels.fileDiff.showUnchanged")
              : t("panels.fileDiff.collapseUnchanged")
          }
          selected={!props.collapseUnchanged}
          testID="file-diff-collapse"
          onPress={props.onToggleCollapse}
        >
          <ThemedChevronsDownUp size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={t("panels.fileDiff.wrapLines")}
          selected={props.wrapLines}
          testID="file-diff-wrap"
          onPress={props.onToggleWrap}
        >
          <ThemedWrapText size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <DiffLayoutToggle
          layout={props.layout}
          isMobile={false}
          testID="file-diff-toggle-layout"
          onToggle={props.onToggleLayout}
        />
        <ToolbarButton
          label={t("panels.fileDiff.openFile")}
          testID="file-diff-open-file"
          onPress={props.onOpenFile}
        >
          <ThemedFileCode size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={t("panels.fileDiff.openChanges")}
          testID="file-diff-open-changes"
          onPress={props.onOpenChanges}
        >
          <ThemedFileDiff size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
      </ToolbarControls>
    </PaneContentToolbar>
  );
});

const PREVIOUS_SHORTCUT = [["Shift", "F7"]];
const NEXT_SHORTCUT = [["F7"]];

function ConflictBanner({
  buffer,
  snapshot,
}: {
  buffer: FileEditorModel;
  snapshot: FileEditorSnapshot;
}) {
  const { t } = useTranslation();
  const reload = useCallback(() => void buffer.reload(), [buffer]);
  const overwrite = useCallback(() => void buffer.overwrite(), [buffer]);
  return (
    <View style={styles.banner} testID="file-diff-conflict">
      <Text style={styles.bannerText}>
        {snapshot.conflict === "deleted"
          ? t("panels.fileDiff.conflictDeleted")
          : t("panels.fileDiff.conflictChanged")}
      </Text>
      <Button size="sm" variant="outline" onPress={reload}>
        {t("panels.fileDiff.reload")}
      </Button>
      {snapshot.conflict === "changed" ? (
        <Button size="sm" variant="outline" onPress={overwrite}>
          {t("panels.fileDiff.overwrite")}
        </Button>
      ) : null}
    </View>
  );
}

function DiffStatusBar({
  cursor,
  language,
  lspState,
  saveState,
}: {
  cursor: { line: number; column: number };
  language: string;
  lspState: LspState | null;
  saveState: FileEditorSnapshot | null;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.statusBar} testID="file-diff-status">
      <Text style={styles.statusText}>
        {t("panels.fileDiff.cursor", { line: cursor.line, column: cursor.column })}
      </Text>
      <Text style={styles.statusText}>{language}</Text>
      {lspState ? (
        <Text style={styles.statusText} testID="file-diff-lsp-status">
          {lspStatusLabel(t, lspState)}
        </Text>
      ) : null}
      <View style={styles.statusSpacer} />
      <Text style={styles.statusText} testID="file-diff-save-status">
        {saveState ? saveStatusLabel(t, saveState) : t("panels.fileDiff.readOnly")}
      </Text>
    </View>
  );
}

function useEditorOptions(input: {
  preferences: { layout: "unified" | "split"; hideWhitespace: boolean; wrapLines: boolean };
  settings: { monoFontFamily: string; codeFontSize: number };
  appearance: EditorAppearance;
  collapseUnchanged: boolean;
  editable: boolean;
}): DiffEditorOptions {
  const { layout, hideWhitespace, wrapLines } = input.preferences;
  const fontFamily = input.settings.monoFontFamily.trim() || input.appearance.monoFont;
  const fontSize = input.settings.codeFontSize || input.appearance.codeFontSize;
  const { collapseUnchanged, editable } = input;
  return useMemo(
    () => ({
      layout,
      hideWhitespace,
      wrapLines,
      collapseUnchanged,
      fontFamily,
      fontSize,
      editable,
    }),
    [collapseUnchanged, editable, fontFamily, fontSize, hideWhitespace, layout, wrapLines],
  );
}

/** Why the editor cannot show this change, or null when it can. */
function describeUnavailable(
  t: Translate,
  input: {
    pluginMissing: boolean;
    monacoError: string | null;
    sources: ReturnType<typeof useDiffSources>;
  },
): string | null {
  const { sources } = input;
  if (input.pluginMissing) return t("panels.fileDiff.pluginMissing");
  if (input.monacoError) return input.monacoError;
  if (sources.error) {
    return sources.error instanceof Error ? sources.error.message : String(sources.error);
  }
  if (sources.bufferSnapshot?.status === "failed") return sources.bufferSnapshot.error;
  const sides: (IdeFileSide | undefined)[] = [
    sources.data?.old,
    sources.editable ? undefined : (sources.data?.new ?? undefined),
  ];
  if (sides.some((side) => side?.status === "binary")) return t("panels.fileDiff.binary");
  if (sides.some((side) => side?.status === "too_large")) return t("panels.fileDiff.tooLarge");
  return null;
}

function comparisonLabel(t: Translate, comparison: IdeComparison): string {
  if (comparison.kind === "commit") {
    return t("panels.fileDiff.commit", { sha: comparison.sha.slice(0, 7) });
  }
  if (comparison.mode === "uncommitted") return t("panels.fileDiff.uncommitted");
  const base = comparison.baseRef?.replace(/^refs\/(heads|remotes)\//, "") ?? "";
  if (comparison.mode === "base") return t("panels.fileDiff.committed", { base });
  return t("panels.fileDiff.all", { base });
}

function lspStatusLabel(t: Translate, state: LspState): string {
  switch (state.status) {
    case "starting":
      return t("panels.fileDiff.lspStarting");
    case "ready":
      return state.server.replace(/-langserver$/, "");
    case "unavailable":
      return t("panels.fileDiff.lspUnavailable");
    case "failed":
      return t("panels.fileDiff.lspFailed");
  }
}

function saveStatusLabel(t: Translate, snapshot: FileEditorSnapshot): string {
  switch (snapshot.status) {
    case "dirty":
      return t("panels.fileDiff.unsaved");
    case "saving":
      return t("panels.fileDiff.saving");
    case "error":
      return snapshot.error ?? t("panels.fileDiff.saveFailed");
    case "conflict":
      return t("panels.fileDiff.conflict");
    default:
      return t("panels.fileDiff.saved");
  }
}

const HOST_STYLE = { position: "absolute", inset: 0 } as const;

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: theme.spacing[3],
    paddingRight: theme.spacing[2],
  },
  title: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "baseline",
    gap: theme.spacing[2],
  },
  path: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontFamily: theme.fontFamily.mono,
  },
  subtitle: { flexShrink: 0, color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.surface2,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  bannerText: { flex: 1, color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  body: { flex: 1, minHeight: 0, position: "relative" },
  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[6],
    backgroundColor: theme.colors.surface0,
  },
  overlayText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  statusBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[3],
    height: 24,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  statusSpacer: { flex: 1 },
  statusText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm - 1 },
}));
