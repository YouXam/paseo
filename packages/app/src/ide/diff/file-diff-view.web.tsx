import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleX,
  Columns2,
  Ellipsis,
  FileSymlink,
  TriangleAlert,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  PaneContentToolbar,
  ToolbarButton,
  ToolbarControls,
  paneContentToolbarIconSize,
} from "@/components/ui/pane-content-toolbar";
import { extraMutedIconColorMapping, mutedIconColorMapping } from "@/components/ui/icon-color";
import { createMaterialFileIcon } from "@/components/material-file-icon";
import { useToast } from "@/contexts/toast-context";
import type { FileEditorModel, FileEditorSnapshot } from "@/file-panels/source/editor/model";
import { usePublishWorkingDiffAttachment, useWorkingDiff } from "@/git/use-working-diff";
import { useChangesPreferences } from "@/hooks/use-changes-preferences";
import { useAppSettings } from "@/hooks/use-settings";
import type { LspState } from "@/ide/lsp/connection";
import { languageForPath } from "@/ide/monaco/models";
import { enclosingSymbols, type OutlineSymbol } from "@/ide/monaco/outline";
import type { EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { useIdePlugin, type IdeComparison, type IdeFileSide } from "@/ide/plugin";
import { ReviewFeedbackAction } from "@/review";
import type { Theme } from "@/styles/theme";
import {
  selectedLines,
  useAddLinesToChat,
  useSelectionActions,
  type DiffSelection,
} from "./chat.web";
import { buildReviewTargets, useMonacoReview, type DiffSide } from "./review.web";
import type { FileDiffViewProps } from "./types";
import {
  useDiffEditor,
  useDiffLanguageServer,
  useDiffModels,
  useEditorActions,
  useMonaco,
  type DiffEditorOptions,
  type DiffModels,
  type EditorCursor,
} from "./use-diff-editor";
import { useDiffSources } from "./use-diff-sources";

const ThemedChevronUp = withUnistyles(ChevronUp);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedColumns = withUnistyles(Columns2);
const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedOpenFile = withUnistyles(FileSymlink);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const ThemedError = withUnistyles(CircleX);
const ThemedWarning = withUnistyles(TriangleAlert);

type Translate = ReturnType<typeof useTranslation>["t"];

const appearanceFromTheme = (theme: Theme) => ({
  appearance: {
    colorScheme: theme.colorScheme,
    background: theme.colors.surface0,
    surface: theme.colors.surface1,
    border: theme.colors.border,
    accent: theme.colors.accentBright,
    monoFont: theme.fontFamily.mono,
    codeFontSize: theme.fontSize.code,
  } satisfies EditorAppearance,
});

/**
 * One file's change in Monaco's diff editor, the way VS Code shows it: inline by default, side by
 * side on request, unchanged regions folded with expanders, breadcrumbs and sticky scroll, find,
 * review comments in the gutter, selections to the chat, and, when the new side is the working
 * tree, editing that autosaves plus language features from the project's language server.
 */
export const FileDiffView = withUnistyles(FileDiffViewBody, appearanceFromTheme);

function FileDiffViewBody(props: FileDiffViewProps & { appearance: EditorAppearance }) {
  const { serverId, workspaceId, cwd, target, onOpenFile, onOpenChanges, appearance } = props;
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
  const { models, shown } = useDiffModels({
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
  const review = useDiffReviewAndChat({
    serverId,
    workspaceId,
    cwd,
    path: target.path,
    language,
    comparison: sources.comparison,
    file: sources.file,
    monaco,
    editor,
    models,
    split: preferences.layout === "split",
    hideWhitespace: preferences.hideWhitespace,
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
  const toggleWhitespace = useCallback(() => {
    void updatePreferences({ hideWhitespace: !preferences.hideWhitespace });
  }, [preferences.hideWhitespace, updatePreferences]);
  const toggleCollapse = useCallback(() => setCollapseUnchanged((value) => !value), []);
  const openFile = useCallback(
    () => onOpenFile(target.path, cursor.side === "new" ? cursor.line : undefined),
    [cursor.line, cursor.side, onOpenFile, target.path],
  );

  const unavailable = describeUnavailable(t, { pluginMissing: !plugin, monacoError, sources });
  const loading = !unavailable && !shown;
  const symbols = useBreadcrumbSymbols(models, cursor, target.path);
  const revealLine = useCallback(
    (line: number) => {
      const side =
        cursor.side === "new" ? editor?.getModifiedEditor() : editor?.getOriginalEditor();
      side?.revealLineInCenterIfOutsideViewport(line);
      side?.setPosition({ lineNumber: line, column: 1 });
      side?.focus();
    },
    [cursor.side, editor],
  );

  return (
    <View style={styles.container} testID="file-diff-panel">
      <DiffToolbar
        path={target.path}
        oldPath={sources.oldPath}
        symbols={symbols}
        comparison={comparisonLabel(t, sources.comparison)}
        layout={preferences.layout}
        wrapLines={preferences.wrapLines}
        hideWhitespace={preferences.hideWhitespace}
        collapseUnchanged={collapseUnchanged}
        onRevealLine={revealLine}
        onPrevious={goToChange}
        onNext={goToChange}
        onToggleCollapse={toggleCollapse}
        onToggleWrap={toggleWrap}
        onToggleWhitespace={toggleWhitespace}
        onToggleLayout={toggleLayout}
        onOpenFile={openFile}
        onOpenChanges={onOpenChanges}
      />
      {sources.buffer && sources.bufferSnapshot?.status === "conflict" ? (
        <ConflictBanner buffer={sources.buffer} snapshot={sources.bufferSnapshot} />
      ) : null}
      <View style={styles.body}>
        {/* A code surface: the app-wide UI font rule skips it, so Monaco keeps its code and icon fonts. */}
        <div
          ref={hostRef}
          data-pmono=""
          data-testid="file-diff-editor"
          style={shown ? HOST_STYLE : HIDDEN_HOST_STYLE}
        />
        {review.zones}
        {review.selectionActions}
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
        {review.feedback}
      </View>
      <DiffStatusBar
        monaco={monaco}
        editor={editor}
        models={models}
        cursor={cursor}
        language={language}
        lspState={lspState}
        saveState={sources.bufferSnapshot}
      />
    </View>
  );
}

/** Review comments, the floating Send review action, and selections to the chat. */
function useDiffReviewAndChat(input: {
  serverId: string;
  workspaceId: string;
  cwd: string;
  path: string;
  language: string;
  comparison: IdeComparison;
  file: ReturnType<typeof useDiffSources>["file"];
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneDiffEditor | null;
  models: DiffModels | null;
  split: boolean;
  hideWhitespace: boolean;
}) {
  const { t } = useTranslation();
  const { serverId, workspaceId, cwd, path, monaco, editor, models, comparison } = input;
  // Comments are for the working comparisons, which the review sent to an agent describes.
  const reviewable = comparison.kind === "working";
  const working = useWorkingDiff({
    serverId,
    workspaceId,
    cwd,
    ignoreWhitespace: input.hideWhitespace,
    enabled: reviewable,
    presentation: "file-diff",
  });
  usePublishWorkingDiffAttachment({
    serverId,
    workspaceId,
    cwd,
    attachment: working.reviewAttachment,
    enabled: reviewable,
  });
  const targets = useMemo(
    () => buildReviewTargets(reviewable ? input.file : null),
    [input.file, reviewable],
  );
  const actions = reviewable ? working.reviewActions : null;
  const reviewLabels = useMemo(
    () => ({
      addComment: t("panels.fileDiff.addComment"),
      viewComments: t("panels.fileDiff.viewComments"),
    }),
    [t],
  );
  const modelsKey = models
    ? `${models.original.uri.toString()}\0${models.modified.uri.toString()}`
    : null;
  const zones = useMonacoReview({
    monaco,
    diffEditor: editor,
    modelsKey,
    targets,
    actions,
    split: input.split,
    labels: reviewLabels,
  });

  const sideLabels = useMemo<Record<DiffSide, string>>(
    () => ({ old: t("panels.fileDiff.oldSide"), new: t("panels.fileDiff.newSide") }),
    [t],
  );
  const addLines = useAddLinesToChat({
    serverId,
    workspaceId,
    path,
    language: input.language,
    sideLabels,
    addedMessage: t("panels.fileDiff.addedToChat"),
  });
  const addSelection = useCallback(
    (selection: DiffSelection) => {
      if (editor) addLines(editor, selection);
    },
    [addLines, editor],
  );
  const startComment = useCallback(
    (side: DiffSide, line: number) => {
      const target = targets[side].get(line);
      if (target) actions?.onStartComment(target);
    },
    [actions, targets],
  );
  const selectionLabels = useMemo(
    () => ({ comment: t("panels.fileDiff.comment"), addToChat: t("panels.fileDiff.addToChat") }),
    [t],
  );
  const selectionActions = useSelectionActions({
    monaco,
    diffEditor: editor,
    targets,
    canComment: actions !== null,
    onComment: startComment,
    onAddToChat: addSelection,
    labels: selectionLabels,
  });
  const canCommentAt = useCallback(
    (side: DiffSide, line: number) => targets[side].has(line),
    [targets],
  );
  useContextMenuActions({
    monaco,
    editor,
    labels: {
      addComment: t("panels.fileDiff.addComment"),
      addToChat: t("panels.fileDiff.addToChat"),
      noComment: t("panels.fileDiff.notInDiff"),
    },
    onComment: actions ? startComment : null,
    onAddToChat: addSelection,
    canCommentAt,
  });

  const feedback = reviewable ? (
    <ReviewFeedbackAction
      bottomOffset={0}
      enabled
      hasDiff
      model={working.reviewFeedback.model}
      state={working.reviewFeedback.state}
      serverId={serverId}
      workspaceId={workspaceId}
    />
  ) : null;
  return { zones, selectionActions, feedback };
}

/** Right-click and keyboard: Add Comment on the cursor's line, Add to Chat (Cmd/Ctrl+L). */
function useContextMenuActions(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneDiffEditor | null;
  labels: { addComment: string; addToChat: string; noComment: string };
  onComment: ((side: DiffSide, line: number) => void) | null;
  onAddToChat(selection: DiffSelection): void;
  canCommentAt(side: DiffSide, line: number): boolean;
}) {
  const toast = useToast();
  const latest = useRef(input);
  latest.current = input;
  const { monaco, editor } = input;
  const { addComment, addToChat, noComment } = input.labels;
  useEffect(() => {
    if (!monaco || !editor) return;
    const sides = [
      ["new", editor.getModifiedEditor()],
      ["old", editor.getOriginalEditor()],
    ] as const;
    const disposables = sides.flatMap(([side, sideEditor]) => [
      sideEditor.addAction({
        id: "paseo.addToChat",
        label: addToChat,
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL],
        contextMenuGroupId: "1_paseo",
        contextMenuOrder: 2,
        run: () => {
          const lines = selectedLines(sideEditor);
          if (lines) latest.current.onAddToChat({ side, ...lines });
        },
      }),
      sideEditor.addAction({
        id: "paseo.addComment",
        label: addComment,
        contextMenuGroupId: "1_paseo",
        contextMenuOrder: 1,
        run: () => {
          const line = sideEditor.getPosition()?.lineNumber;
          const { onComment, canCommentAt } = latest.current;
          if (!line || !onComment) return;
          if (!canCommentAt(side, line)) {
            toast.show(noComment);
            return;
          }
          onComment(side, line);
        },
      }),
    ]);
    return () => {
      for (const disposable of disposables) disposable.dispose();
    };
  }, [addComment, addToChat, editor, monaco, noComment, toast]);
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

/** The classes and functions around the cursor, for the breadcrumbs; recomputed as it moves. */
function useBreadcrumbSymbols(
  models: DiffModels | null,
  cursor: EditorCursor,
  path: string,
): OutlineSymbol[] {
  const [symbols, setSymbols] = useState<OutlineSymbol[]>([]);
  useEffect(() => {
    if (!models) {
      setSymbols([]);
      return;
    }
    const model = cursor.side === "new" ? models.modified : models.original;
    const timer = setTimeout(() => {
      if (model.isDisposed()) return;
      const line = Math.min(cursor.line, model.getLineCount());
      const offset = model.getOffsetAt({ lineNumber: line, column: Math.max(1, cursor.column) });
      // EndOfLinePreference.LF, so offsets match the text the parser sees.
      setSymbols(enclosingSymbols(model.getValue(1), path, offset));
    }, 120);
    return () => clearTimeout(timer);
  }, [cursor.column, cursor.line, cursor.side, models, path]);
  return symbols;
}

interface DiffToolbarProps {
  path: string;
  oldPath: string | null;
  symbols: OutlineSymbol[];
  comparison: string;
  layout: "unified" | "split";
  wrapLines: boolean;
  hideWhitespace: boolean;
  collapseUnchanged: boolean;
  onRevealLine(line: number): void;
  onPrevious(direction: "previous"): void;
  onNext(direction: "next"): void;
  onToggleCollapse(): void;
  onToggleWrap(): void;
  onToggleWhitespace(): void;
  onToggleLayout(): void;
  onOpenFile(): void;
  onOpenChanges(): void;
}

/** VS Code's editor title: breadcrumbs on the left, the diff editor's actions on the right. */
const DiffToolbar = memo(function DiffToolbar(props: DiffToolbarProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const iconSize = paneContentToolbarIconSize(false);
  const { onPrevious, onNext, path } = props;
  const previous = useCallback(() => onPrevious("previous"), [onPrevious]);
  const next = useCallback(() => onNext("next"), [onNext]);
  const copyPath = useCallback(() => {
    void Clipboard.setStringAsync(path).then(() => toast.show(t("panels.fileDiff.pathCopied")));
  }, [path, t, toast]);
  return (
    <PaneContentToolbar style={styles.toolbar} testID="file-diff-toolbar">
      <Breadcrumbs
        path={props.path}
        oldPath={props.oldPath}
        symbols={props.symbols}
        onRevealLine={props.onRevealLine}
      />
      <Text style={styles.comparison} numberOfLines={1} testID="file-diff-comparison">
        {props.comparison}
      </Text>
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
            props.layout === "split"
              ? t("workspace.git.diff.switchToUnified")
              : t("workspace.git.diff.switchToSplit")
          }
          selected={props.layout === "split"}
          testID="file-diff-toggle-layout"
          onPress={props.onToggleLayout}
        >
          <ThemedColumns size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={t("panels.fileDiff.openFile")}
          testID="file-diff-open-file"
          onPress={props.onOpenFile}
        >
          <ThemedOpenFile size={iconSize} uniProps={extraMutedIconColorMapping} />
        </ToolbarButton>
        <DropdownMenu>
          <ToolbarButton kind="menu" label={t("panels.fileDiff.more")} testID="file-diff-more">
            <ThemedEllipsis size={iconSize} uniProps={extraMutedIconColorMapping} />
          </ToolbarButton>
          <DropdownMenuContent align="end" width={260} testID="file-diff-more-menu">
            <DropdownMenuItem
              showSelectedCheck
              selected={props.collapseUnchanged}
              onSelect={props.onToggleCollapse}
              testID="file-diff-collapse"
            >
              {t("panels.fileDiff.collapseUnchanged")}
            </DropdownMenuItem>
            <DropdownMenuItem
              showSelectedCheck
              selected={props.wrapLines}
              onSelect={props.onToggleWrap}
              testID="file-diff-wrap"
            >
              {t("panels.fileDiff.wrapLines")}
            </DropdownMenuItem>
            <DropdownMenuItem
              showSelectedCheck
              selected={props.hideWhitespace}
              onSelect={props.onToggleWhitespace}
              testID="file-diff-whitespace"
            >
              {t("panels.fileDiff.ignoreWhitespace")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={copyPath} testID="file-diff-copy-path">
              {t("panels.fileDiff.copyPath")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onOpenChanges} testID="file-diff-open-changes">
              {t("panels.fileDiff.openChanges")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolbarControls>
    </PaneContentToolbar>
  );
});

const PREVIOUS_SHORTCUT = [["Shift", "F7"]];
const NEXT_SHORTCUT = [["F7"]];

/** Material file icons carry their own colours; this only shows for unknown types. */
const FILE_ICON_FALLBACK_COLOR = "#8b8b8b";

/** VS Code's symbol icon colours: classes orange, functions purple, modules blue. */
const SYMBOL_GLYPH: Record<OutlineSymbol["kind"], { glyph: string; color: string }> = {
  class: { glyph: "◆", color: "#ee9d28" },
  function: { glyph: "ƒ", color: "#b180d7" },
  module: { glyph: "{}", color: "#75beff" },
};

function Breadcrumbs({
  path,
  oldPath,
  symbols,
  onRevealLine,
}: {
  path: string;
  oldPath: string | null;
  symbols: OutlineSymbol[];
  onRevealLine(line: number): void;
}) {
  const segments = path.split("/");
  const fileName = segments.pop() ?? path;
  const FileIcon = useMemo(() => createMaterialFileIcon(fileName), [fileName]);
  const renamedFrom = oldPath && oldPath !== path ? oldPath : null;
  return (
    <View style={styles.breadcrumbs} testID="file-diff-breadcrumbs">
      {segments.map((segment, index) => (
        <View key={segments.slice(0, index + 1).join("/")} style={styles.crumb}>
          <Text style={styles.crumbText} numberOfLines={1}>
            {segment}
          </Text>
          <ThemedChevronRight size={12} uniProps={extraMutedIconColorMapping} />
        </View>
      ))}
      <View style={styles.crumb}>
        <FileIcon size={14} color={FILE_ICON_FALLBACK_COLOR} />
        <Text style={styles.crumbFile} numberOfLines={1}>
          {fileName}
        </Text>
        {renamedFrom ? (
          <Text style={styles.crumbText} numberOfLines={1}>
            {`← ${renamedFrom}`}
          </Text>
        ) : null}
      </View>
      {symbols.map((symbol) => (
        <BreadcrumbSymbol
          key={`${symbol.line}:${symbol.name}`}
          symbol={symbol}
          onReveal={onRevealLine}
        />
      ))}
    </View>
  );
}

function BreadcrumbSymbol({
  symbol,
  onReveal,
}: {
  symbol: OutlineSymbol;
  onReveal(line: number): void;
}) {
  const reveal = useCallback(() => onReveal(symbol.line), [onReveal, symbol.line]);
  const glyph = SYMBOL_GLYPH[symbol.kind];
  const glyphStyle = useMemo(() => [styles.symbolGlyph, { color: glyph.color }], [glyph.color]);
  return (
    <View style={styles.crumb}>
      <ThemedChevronRight size={12} uniProps={extraMutedIconColorMapping} />
      <PressHighlight
        accessibilityRole="button"
        style={styles.symbol}
        onPress={reveal}
        testID="file-diff-breadcrumb-symbol"
      >
        <Text style={glyphStyle}>{glyph.glyph}</Text>
        <Text style={styles.crumbText} numberOfLines={1}>
          {symbol.name}
        </Text>
      </PressHighlight>
    </View>
  );
}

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

/** Problems on the shown file, from the language server's markers. */
function useProblemCounts(monaco: MonacoApi | null, models: DiffModels | null) {
  const [counts, setCounts] = useState({ errors: 0, warnings: 0 });
  useEffect(() => {
    if (!monaco || !models) {
      setCounts({ errors: 0, warnings: 0 });
      return;
    }
    const uri = models.modified.uri;
    const read = () => {
      const markers = monaco.editor.getModelMarkers({ resource: uri });
      setCounts({
        errors: markers.filter((marker) => marker.severity === monaco.MarkerSeverity.Error).length,
        warnings: markers.filter((marker) => marker.severity === monaco.MarkerSeverity.Warning)
          .length,
      });
    };
    read();
    const listener = monaco.editor.onDidChangeMarkers((uris) => {
      if (uris.some((changed) => changed.toString() === uri.toString())) read();
    });
    return () => listener.dispose();
  }, [models, monaco]);
  return counts;
}

/** VS Code's status bar for an editor: problems, position, indentation, encoding, EOL, language. */
function DiffStatusBar({
  monaco,
  editor,
  models,
  cursor,
  language,
  lspState,
  saveState,
}: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneDiffEditor | null;
  models: DiffModels | null;
  cursor: EditorCursor;
  language: string;
  lspState: LspState | null;
  saveState: FileEditorSnapshot | null;
}) {
  const { t } = useTranslation();
  const problems = useProblemCounts(monaco, models);
  const model = models && !models.modified.isDisposed() ? models.modified : null;
  const options = model?.getOptions() ?? null;
  const eol = model?.getEOL() === "\r\n" ? "CRLF" : "LF";
  const languageName =
    monaco?.languages.getLanguages().find((entry) => entry.id === language)?.aliases?.[0] ??
    language;
  const nextProblem = useCallback(() => {
    const modified = editor?.getModifiedEditor();
    modified?.focus();
    void modified?.getAction("editor.action.marker.next")?.run();
  }, [editor]);
  const selection =
    cursor.selected > 0 ? ` ${t("panels.fileDiff.selected", { count: cursor.selected })}` : "";
  return (
    <View style={styles.statusBar} testID="file-diff-status">
      {lspState ? (
        <PressHighlight
          accessibilityRole="button"
          style={styles.statusItem}
          onPress={nextProblem}
          testID="file-diff-problems"
        >
          <ThemedError size={12} uniProps={mutedIconColorMapping} />
          <Text style={styles.statusText}>{problems.errors}</Text>
          <ThemedWarning size={12} uniProps={mutedIconColorMapping} />
          <Text style={styles.statusText}>{problems.warnings}</Text>
        </PressHighlight>
      ) : null}
      {lspState ? (
        <Text style={styles.statusText} testID="file-diff-lsp-status">
          {lspStatusLabel(t, lspState)}
        </Text>
      ) : null}
      <View style={styles.statusSpacer} />
      <Text style={styles.statusText} testID="file-diff-position">
        {t("panels.fileDiff.cursor", { line: cursor.line, column: cursor.column })}
        {selection}
      </Text>
      {options ? (
        <Text style={styles.statusText}>
          {options.insertSpaces
            ? t("panels.fileDiff.spaces", { count: options.indentSize })
            : t("panels.fileDiff.tabSize", { count: options.tabSize })}
        </Text>
      ) : null}
      {model ? <Text style={styles.statusText}>UTF-8</Text> : null}
      {model ? <Text style={styles.statusText}>{eol}</Text> : null}
      <Text style={styles.statusText}>{languageName}</Text>
      <Text style={styles.statusText} testID="file-diff-save-status">
        {saveState ? saveStatusLabel(t, saveState) : t("panels.fileDiff.readOnly")}
      </Text>
    </View>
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

/** What the two sides are, like VS Code's tab description: "HEAD ↔ Working Tree". */
function comparisonLabel(t: Translate, comparison: IdeComparison): string {
  if (comparison.kind === "commit") {
    const sha = comparison.sha.slice(0, 7);
    return `${sha}^ ↔ ${sha}`;
  }
  const base = comparison.baseRef?.replace(/^refs\/(heads|remotes)\//, "") || "HEAD";
  const workingTree = t("panels.fileDiff.workingTree");
  if (comparison.mode === "uncommitted") return `HEAD ↔ ${workingTree}`;
  if (comparison.mode === "base") return `${base} ↔ HEAD`;
  return `${base} ↔ ${workingTree}`;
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
/** Laid out but not painted, so Monaco measures it while the first diff renders. */
const HIDDEN_HOST_STYLE = { ...HOST_STYLE, visibility: "hidden" } as const;

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: theme.spacing[3],
    paddingRight: theme.spacing[2],
  },
  breadcrumbs: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    overflow: "hidden",
  },
  crumb: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 },
  crumbText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, flexShrink: 1 },
  crumbFile: { color: theme.colors.foreground, fontSize: theme.fontSize.sm, flexShrink: 1 },
  symbol: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, flexShrink: 1 },
  symbolGlyph: { fontSize: theme.fontSize.sm, fontWeight: "600" },
  comparison: {
    flexShrink: 0,
    maxWidth: 260,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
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
    height: 22,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  statusItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  statusSpacer: { flex: 1 },
  statusText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm - 1 },
}));
