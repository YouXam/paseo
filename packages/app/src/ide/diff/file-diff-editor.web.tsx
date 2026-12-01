import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  ChevronDown,
  ChevronsDown,
  ChevronUp,
  Columns2,
  Ellipsis,
  FileSymlink,
  History,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { Button } from "@/components/ui/button";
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
import { useToast } from "@/contexts/toast-context";
import type { FileEditorModel, FileEditorSnapshot } from "@/file-panels/source/editor/model";
import { diffTreeFileOrder } from "@/git/diff-tree";
import { viewedSnapshotKey, type ViewedFiles } from "@/git/use-viewed-files";
import { usePublishWorkingDiffAttachment, useWorkingDiff } from "@/git/use-working-diff";
import { nextUnviewedPath } from "@/git/viewed-files";
import { ViewedToggle, viewedToggleState, type ViewedToggleState } from "@/git/viewed-toggle";
import { useChangesPreferences } from "@/hooks/use-changes-preferences";
import { useAppSettings } from "@/hooks/use-settings";
import { Breadcrumbs, EditorStatusBar, useBreadcrumbSymbols } from "@/ide/editor/chrome.web";
import { appearanceFromTheme, useLanguageServer, useMonaco } from "@/ide/editor/monaco-editor";
import {
  EditorExtrasMenuItems,
  OutlineToggleButton,
  type EditorExtras,
} from "@/ide/editor/editor-extras.web";
import { OutlinePanel, useOutlineVisible } from "@/ide/editor/outline-panel.web";
import { useVimMode } from "@/ide/editor/vim.web";
import { useDiffExtras } from "./diff-extras.web";
import { useSinceViewedKey, useSinceViewedState, type SinceViewed } from "./since-viewed";
import { languageForPath } from "@/ide/monaco/models";
import type { OutlineSymbol } from "@/ide/monaco/outline";
import type { EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { useIdePlugin, type IdeComparison, type IdeFileSide } from "@/ide/plugin";
import { ReviewFeedbackAction } from "@/review";
import { selectedLines, useAddLinesToChat, type DiffSelection } from "./chat.web";
import { buildReviewTargets, useMonacoReview, type DiffSide } from "./review.web";
import type { FileDiffViewProps } from "./types";
import {
  useDiffEditor,
  useDiffModels,
  useEditorActions,
  type DiffEditorOptions,
  type DiffModels,
} from "./use-diff-editor";
import { useDiffSources } from "./use-diff-sources";

const ThemedChevronUp = withUnistyles(ChevronUp);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedColumns = withUnistyles(Columns2);
const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedOpenFile = withUnistyles(FileSymlink);
const ThemedNextFile = withUnistyles(ChevronsDown);
const ThemedSinceViewed = withUnistyles(History);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

type Translate = ReturnType<typeof useTranslation>["t"];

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
  const since = useSinceViewedState();
  const sinceViewed = since.value;
  const { models, shown } = useDiffModels({
    monaco,
    editor,
    data: sources.data,
    path: target.path,
    oldPath: sources.oldPath,
    language,
    editable: sources.editable,
    newText: sources.newText,
    ...oldSide(sinceViewed, since.key, sources.oldText),
  });
  const modifiedModel = sideModel(models, "new");
  const modifiedEditor = useMemo(() => editor?.getModifiedEditor() ?? null, [editor]);
  const actionLabels = useMemo(
    () => ({
      save: t("panels.fileDiff.save"),
      nextChange: t("panels.fileDiff.nextChange"),
      previousChange: t("panels.fileDiff.previousChange"),
    }),
    [t],
  );
  useEditorActions({ monaco, editor, models, buffer: sources.buffer, labels: actionLabels });
  const vim = useDiffVim(modifiedEditor, sources, settings.vimKeybindings);
  const lspState = useLanguageServer({
    serverId,
    cwd,
    plugin,
    monaco,
    model: modifiedModel,
    language,
    enabled: sources.editable,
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
    // The review quotes the comparison's hunks, which the since-viewed view does not show.
    commentable: !sinceViewed.active,
  });
  useSinceViewedKey(since, review.viewed?.sinceViewedKey ?? null);
  const extras = useDiffExtras({
    monaco,
    editor: modifiedEditor,
    model: modifiedModel,
    plugin,
    cwd,
    root: sources.data?.root ?? null,
    path: target.path,
    language,
    editable: sources.editable,
  });
  const outlineVisible = useOutlineVisible((state) => state.visible);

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
  const symbols = useBreadcrumbSymbols(sideModel(models, cursor.side), cursor, target.path);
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
        comparison={diffComparisonLabel(t, sinceViewed, sources.comparison)}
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
        viewed={review.viewed}
        onOpenFileDiff={props.onOpenFileDiff}
        sinceViewed={sinceViewed}
        extras={extras}
      />
      {sources.buffer && sources.bufferSnapshot?.status === "conflict" ? (
        <ConflictBanner buffer={sources.buffer} snapshot={sources.bufferSnapshot} />
      ) : null}
      <View style={styles.row}>
        <View style={styles.body}>
          {/* A code surface: the app-wide UI font rule skips it, so Monaco keeps its code and icon fonts. */}
          <div
            ref={hostRef}
            data-pmono=""
            data-testid="file-diff-editor"
            style={shown ? HOST_STYLE : HIDDEN_HOST_STYLE}
          />
          {review.zones}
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
        {outlineVisible ? (
          <OutlinePanel
            model={modifiedModel}
            path={target.path}
            cursorLine={cursor.side === "new" ? cursor.line : 0}
            onReveal={extras.revealModified}
          />
        ) : null}
      </View>
      <EditorStatusBar
        monaco={monaco}
        editor={modifiedEditor}
        model={modifiedModel}
        cursor={cursor}
        language={language}
        lspState={lspState}
        saveState={sources.bufferSnapshot}
        vimStatusRef={vim}
        testIDPrefix="file-diff"
      />
    </View>
  );
}

/** The old side the models show: the comparison's, or the file as it was when viewed. */
function oldSide(sinceViewed: SinceViewed, key: string | null, comparisonText: string | null) {
  if (!sinceViewed.active) return { oldText: comparisonText };
  return { oldText: sinceViewed.text, originalRevision: `viewed-${key?.split("\0").pop()}` };
}

function diffComparisonLabel(t: Translate, sinceViewed: SinceViewed, comparison: IdeComparison) {
  return sinceViewed.active
    ? t("panels.fileDiff.sinceViewedComparison")
    : comparisonLabel(t, comparison);
}

/** Vim on the new side while it is the working tree; the status bar's slot for its mode. */
function useDiffVim(
  editor: Monaco.editor.ICodeEditor | null,
  sources: ReturnType<typeof useDiffSources>,
  vimKeybindings: boolean,
) {
  const [statusNode, setStatusNode] = useState<HTMLDivElement | null>(null);
  const enabled = vimKeybindings && sources.editable;
  const buffer = sources.buffer;
  const save = useCallback(() => void buffer?.save(), [buffer]);
  useVimMode({ editor, enabled, statusNode, save });
  return enabled ? setStatusNode : undefined;
}

function sideModel(models: DiffModels | null, side: "old" | "new") {
  if (!models) return null;
  return side === "new" ? models.modified : models.original;
}

/** Review comments, the floating Send review action, and selections to the chat, from the context menu. */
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
  /** Comments go on the comparison's lines; off while the old side is something else. */
  commentable: boolean;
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
    () => buildReviewTargets(reviewable && input.commentable ? input.file : null),
    [input.commentable, input.file, reviewable],
  );
  const actions = reviewable ? working.reviewActions : null;
  const modelsKey = models
    ? `${models.original.uri.toString()}\0${models.modified.uri.toString()}`
    : null;
  const zones = useMonacoReview({
    diffEditor: editor,
    modelsKey,
    targets,
    actions,
    split: input.split,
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
  const viewed = useFileViewed({
    viewedFiles: reviewable ? working.viewedFiles : null,
    files: working.files,
    path,
    scope: working.reviewDraftKey,
  });
  return { zones, feedback, viewed };
}

/** The file's Viewed checkbox and the next file nobody marked viewed, in the Changes tree order. */
function useFileViewed(input: {
  viewedFiles: ViewedFiles | null;
  files: ReturnType<typeof useWorkingDiff>["files"];
  path: string;
  scope: string;
}) {
  const { viewedFiles, files, path, scope } = input;
  const order = useMemo(() => diffTreeFileOrder(files), [files]);
  const setViewed = viewedFiles?.setViewed;
  const state = viewedFiles?.ready ? viewedToggleState(viewedFiles, path) : null;
  const toggle = useCallback(() => setViewed?.(path, state !== "viewed"), [path, setViewed, state]);
  const next = viewedFiles?.ready ? nextUnviewedPath(order, path, viewedFiles.viewed) : null;
  const mark = state === "changed" ? viewedFiles?.markOf(path) : undefined;
  // What the file looked like when it was viewed, for "Changes since viewed".
  const sinceViewedKey = mark ? viewedSnapshotKey(scope, path, mark) : null;
  return state ? { state, toggle, next, sinceViewedKey } : null;
}

/**
 * Right-click and keyboard, at the top of the context menu: Add Comment on the cursor's line, Add
 * to Chat (Cmd/Ctrl+L).
 */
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
        contextMenuGroupId: "navigation",
        contextMenuOrder: 0.2,
        run: () => {
          const lines = selectedLines(sideEditor);
          if (lines) latest.current.onAddToChat({ side, ...lines });
        },
      }),
      sideEditor.addAction({
        id: "paseo.addComment",
        label: addComment,
        contextMenuGroupId: "navigation",
        contextMenuOrder: 0.1,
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
  /** The file's Viewed checkbox, in the working comparisons. */
  viewed: { state: ViewedToggleState; toggle(): void; next: string | null } | null;
  onOpenFileDiff(path: string): void;
  sinceViewed: SinceViewed;
  extras: EditorExtras;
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
        testIDPrefix="file-diff"
      />
      <Text style={styles.comparison} numberOfLines={1} testID="file-diff-comparison">
        {props.comparison}
      </Text>
      <ToolbarControls>
        {props.viewed ? (
          <ViewedControls
            path={path}
            viewed={props.viewed}
            onOpenFileDiff={props.onOpenFileDiff}
            iconSize={iconSize}
          />
        ) : null}
        {props.viewed?.state === "changed" && props.sinceViewed.available ? (
          <ToolbarButton
            label={t("panels.fileDiff.sinceViewed")}
            selected={props.sinceViewed.active}
            testID="file-diff-since-viewed"
            onPress={props.sinceViewed.toggle}
          >
            <ThemedSinceViewed size={iconSize} uniProps={extraMutedIconColorMapping} />
          </ToolbarButton>
        ) : null}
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
        <OutlineToggleButton iconSize={iconSize} testID="file-diff-outline" />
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
            <EditorExtrasMenuItems extras={props.extras} testIDPrefix="file-diff" />
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolbarControls>
    </PaneContentToolbar>
  );
});

function ViewedControls({
  path,
  viewed,
  onOpenFileDiff,
  iconSize,
}: {
  path: string;
  viewed: NonNullable<DiffToolbarProps["viewed"]>;
  onOpenFileDiff(path: string): void;
  iconSize: number;
}) {
  const { t } = useTranslation();
  const { next, toggle } = viewed;
  const openNext = useCallback(() => {
    if (next) onOpenFileDiff(next);
  }, [next, onOpenFileDiff]);
  return (
    <>
      <ViewedToggle
        path={path}
        state={viewed.state}
        onToggle={toggle}
        labelled
        testID="file-diff-viewed"
      />
      <ToolbarButton
        label={t("panels.fileDiff.nextUnviewed")}
        disabled={!next}
        testID="file-diff-next-unviewed"
        onPress={openNext}
      >
        <ThemedNextFile size={iconSize} uniProps={extraMutedIconColorMapping} />
      </ToolbarButton>
    </>
  );
}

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
  row: { flex: 1, minHeight: 0, flexDirection: "row" },
  body: { flex: 1, minHeight: 0, minWidth: 0, position: "relative" },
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
}));
