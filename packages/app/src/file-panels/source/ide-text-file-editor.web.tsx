import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { useWorkspace } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { Ellipsis } from "lucide-react-native";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import {
  PaneContentToolbar,
  ToolbarButton,
  ToolbarControls,
  paneContentToolbarIconSize,
} from "@/components/ui/pane-content-toolbar";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useAppSettings } from "@/hooks/use-settings";
import {
  Breadcrumbs,
  EditorStatusBar,
  useBreadcrumbSymbols,
  type EditorCursor,
} from "@/ide/editor/chrome.web";
import {
  EDITOR_OPTIONS,
  EDITOR_THEME_NAME,
  SEMANTIC_HIGHLIGHTING,
  appearanceFromTheme,
  followEdits,
  fontOptions,
  useEditorTheme,
  useLanguageServer,
  useMonaco,
} from "@/ide/editor/monaco-editor";
import {
  EditorExtrasMenuItems,
  OutlineToggleButton,
  useEditorExtras,
  type EditorExtras,
} from "@/ide/editor/editor-extras.web";
import { OutlinePanel, useOutlineVisible } from "@/ide/editor/outline-panel.web";
import { useVimMode } from "@/ide/editor/vim.web";
import { acquireModel, languageForPath, setModelText } from "@/ide/monaco/models";
import { registerSemanticHighlighting } from "@/ide/monaco/semantic-provider";
import type { EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { useIdePlugin } from "@/ide/plugin";
import { useOptionalPaneContext } from "@/panels/pane-context";
import { FilePanelLoading } from "../loading";
import { FileConflictAlert } from "./conflict-alert";
import { FileEditorModel, type FileEditorSnapshot } from "./editor/model";
import {
  RetainedPreview,
  RetainedView,
  useTextFileView,
  type TextFilePanelProps,
} from "./retained";
import type { TextFileView } from "./toolbar";
import { useFileConflict } from "./use-file-conflict";

const ThemedEllipsis = withUnistyles(Ellipsis);

type IdeTextFileProps = TextFilePanelProps & { fallback: ComponentType<TextFilePanelProps> };

/**
 * A text file in the IDE editor, the one the editor diff uses: Monaco with VS Code's colours,
 * breadcrumbs and status bar, and the project's language server through the `paseo-ide` plugin.
 * Edits go to the same autosaving buffer as the CodeMirror editor, which shows when Monaco fails
 * to load.
 */
export const IdeTextFile = withUnistyles(IdeTextFileBody, appearanceFromTheme);

function IdeTextFileBody({
  fallback: Fallback,
  appearance,
  ...props
}: IdeTextFileProps & { appearance: EditorAppearance }) {
  const { i18n } = useTranslation();
  const { monaco, error } = useMonaco(i18n.language);
  if (error) return <Fallback {...props} />;
  if (!monaco) return <FilePanelLoading />;
  return <MonacoTextFile {...props} monaco={monaco} appearance={appearance} />;
}

function MonacoTextFile(
  props: TextFilePanelProps & { monaco: MonacoApi; appearance: EditorAppearance },
) {
  const { file, tab, params, revision, workspaceId, host, preview: Preview, monaco } = props;
  const { t } = useTranslation();
  const [buffer] = useState(() => new FileEditorModel({ file }));
  const snapshot = useSyncExternalStore(buffer.subscribe, buffer.getSnapshot, buffer.getSnapshot);
  const [view, setView] = useTextFileView(params, revision);
  const conflict = useFileConflict(buffer, snapshot);

  useEffect(() => {
    buffer.open();
    return () => buffer.dispose({ flush: true });
  }, [buffer]);
  useEffect(() => {
    tab.setModified(snapshot.modified);
  }, [snapshot.modified, tab]);
  const retry = useCallback(() => void buffer.reload(), [buffer]);

  if (snapshot.status === "loading") return <FilePanelLoading />;
  if (snapshot.status === "failed") {
    return (
      <View style={styles.centerState}>
        <Text style={styles.errorText}>{snapshot.error ?? t("panels.file.failedToLoad")}</Text>
        <Button variant="outline" onPress={retry}>
          {t("common.actions.retry")}
        </Button>
      </View>
    );
  }
  const showPreview = Preview !== undefined && view === "preview";
  return (
    <View style={styles.container}>
      <SourceEditor
        monaco={monaco}
        appearance={props.appearance}
        buffer={buffer}
        snapshot={snapshot}
        file={file}
        params={params}
        revision={revision}
        workspaceId={workspaceId}
        serverId={host.id}
        view={Preview ? view : undefined}
        onViewChange={Preview ? setView : undefined}
        active={!showPreview}
        conflict={conflict}
      >
        {Preview ? (
          <RetainedPreview
            active={showPreview}
            preview={Preview}
            text={snapshot.content}
            params={params}
            workspaceId={workspaceId}
            host={host}
          />
        ) : null}
      </SourceEditor>
    </View>
  );
}

/** Markdown is prose, so its paragraphs wrap; code keeps its lines. */
const WRAPPED_LANGUAGES = new Set(["markdown"]);

/**
 * The editor title (breadcrumbs, and Preview|Source for a panel with a preview), the conflict
 * alert, the editor or the preview passed as children, and the status bar under the editor.
 */
function SourceEditor(props: {
  monaco: MonacoApi;
  appearance: EditorAppearance;
  buffer: FileEditorModel;
  snapshot: FileEditorSnapshot;
  file: TextFilePanelProps["file"];
  params: TextFilePanelProps["params"];
  revision: number;
  workspaceId: string;
  serverId: string;
  view: TextFileView | undefined;
  onViewChange: ((view: TextFileView) => void) | undefined;
  /** The editor shows, not the preview. */
  active: boolean;
  conflict: ReturnType<typeof useFileConflict>;
  children: ReactNode;
}) {
  const { monaco, buffer, snapshot, file, params, revision, serverId } = props;
  const workspaceRoot = useWorkspace(props.workspaceId, (workspace) => workspace.directory) ?? null;
  const path = displayPath(params.path, workspaceRoot);
  const language = languageForPath(monaco, file.path);
  const editor = useStandaloneEditor(monaco, props.appearance, language);
  const model = useFileModel({ monaco, editor: editor.instance, buffer, snapshot, file, language });
  useRevealLocation(editor.instance, model, params, revision);

  const plugin = useIdePlugin(serverId);
  const openFile = useOpenWorkspaceFile();
  const lspState = useLanguageServer({
    serverId,
    cwd: workspaceRoot ?? "",
    plugin,
    monaco,
    model,
    language,
    enabled: workspaceRoot !== null,
    root: workspaceRoot,
    onOpenFile: openFile,
  });
  const symbols = useBreadcrumbSymbols(model, editor.cursor, path);
  const instance = editor.instance;
  const { settings } = useAppSettings();
  const [vimStatus, setVimStatus] = useState<HTMLDivElement | null>(null);
  const save = useCallback(() => void buffer.save(), [buffer]);
  useVimMode({ editor: instance, enabled: settings.vimKeybindings, statusNode: vimStatus, save });
  const navigation = useEditorNavigation();
  const extras = useEditorExtras({
    monaco,
    editor: instance,
    model,
    plugin,
    cwd: workspaceRoot,
    filePath: file.path,
    language,
    enabled: workspaceRoot !== null,
    onOpenCommit: navigation.openCommit,
    onOpenHistory: navigation.openHistory,
  });
  const outlineVisible = useOutlineVisible((state) => state.visible);
  const revealPosition = useCallback(
    (line: number, column = 1) => {
      instance?.revealLineInCenterIfOutsideViewport(line);
      instance?.setPosition({ lineNumber: line, column });
      instance?.focus();
    },
    [instance],
  );

  return (
    <>
      <EditorTitle
        path={path}
        symbols={props.active ? symbols : []}
        onRevealLine={revealPosition}
        view={props.view}
        onViewChange={props.onViewChange}
        extras={props.active ? extras : null}
      />
      {props.conflict ? <FileConflictAlert state={props.conflict} /> : null}
      {props.children}
      <RetainedView active={props.active}>
        <View style={styles.body}>
          <View style={styles.editor}>
            {/* A code surface: the app-wide UI font rule skips it, so Monaco keeps its fonts. */}
            <div
              ref={editor.setHost}
              data-pmono=""
              data-testid="file-source-editor"
              aria-label={`Source editor for ${params.path}`}
              style={HOST_STYLE}
            />
            {model ? null : <FilePanelLoading />}
          </View>
          {outlineVisible ? (
            <OutlinePanel
              model={model}
              path={path}
              cursorLine={editor.cursor.line}
              onReveal={revealPosition}
            />
          ) : null}
        </View>
        <EditorStatusBar
          monaco={monaco}
          editor={instance}
          model={model}
          cursor={editor.cursor}
          language={language}
          lspState={lspState}
          saveState={snapshot}
          vimStatusRef={settings.vimKeybindings ? setVimStatus : undefined}
          testIDPrefix="file-editor"
        />
      </RetainedView>
    </>
  );
}

function EditorTitle({
  path,
  symbols,
  onRevealLine,
  view,
  onViewChange,
  extras,
}: {
  path: string;
  symbols: ReturnType<typeof useBreadcrumbSymbols>;
  onRevealLine(line: number): void;
  view: TextFileView | undefined;
  onViewChange: ((view: TextFileView) => void) | undefined;
  extras: EditorExtras | null;
}) {
  const { t } = useTranslation();
  const iconSize = paneContentToolbarIconSize(false);
  const views = useMemo(
    () => [
      {
        value: "preview" as const,
        label: t("panels.file.editor.preview"),
        testID: "file-mode-preview",
      },
      {
        value: "source" as const,
        label: t("panels.file.editor.source"),
        testID: "file-mode-source",
      },
    ],
    [t],
  );
  return (
    <PaneContentToolbar style={styles.title} testID="file-panel-bar">
      <Breadcrumbs
        path={path}
        symbols={symbols}
        onRevealLine={onRevealLine}
        testIDPrefix="file-editor"
      />
      {view && onViewChange ? (
        <SegmentedControl
          size="sm"
          value={view}
          onValueChange={onViewChange}
          testID="file-preview-mode"
          options={views}
        />
      ) : null}
      {extras ? (
        <ToolbarControls>
          <OutlineToggleButton iconSize={iconSize} testID="file-editor-outline" />
          <DropdownMenu>
            <ToolbarButton kind="menu" label={t("panels.fileDiff.more")} testID="file-editor-more">
              <ThemedEllipsis size={iconSize} uniProps={extraMutedIconColorMapping} />
            </ToolbarButton>
            <DropdownMenuContent align="end" width={260} testID="file-editor-more-menu">
              <EditorExtrasMenuItems extras={extras} testIDPrefix="file-editor" />
            </DropdownMenuContent>
          </DropdownMenu>
        </ToolbarControls>
      ) : null}
    </PaneContentToolbar>
  );
}

/** A standalone Monaco editor in a host div, with the cursor for the status bar. */
function useStandaloneEditor(monaco: MonacoApi, appearance: EditorAppearance, language: string) {
  const { settings } = useAppSettings();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [instance, setInstance] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [cursor, setCursor] = useState<EditorCursor>({ line: 1, column: 1, selected: 0 });
  useEditorTheme(monaco, appearance);

  useEffect(() => {
    if (!host) return;
    registerSemanticHighlighting(monaco);
    const created = monaco.editor.create(host, {
      ...EDITOR_OPTIONS,
      theme: EDITOR_THEME_NAME,
      model: null,
      ...SEMANTIC_HIGHLIGHTING,
    });
    const listener = created.onDidChangeCursorSelection((event) => {
      const model = created.getModel();
      const selection = event.selection;
      setCursor({
        line: selection.positionLineNumber,
        column: selection.positionColumn,
        selected: model && !selection.isEmpty() ? model.getValueLengthInRange(selection) : 0,
      });
    });
    setInstance(created);
    return () => {
      listener.dispose();
      setInstance(null);
      created.setModel(null);
      created.dispose();
    };
  }, [host, monaco]);

  const fontFamily = settings.monoFontFamily.trim() || appearance.monoFont;
  const fontSize = settings.codeFontSize || appearance.codeFontSize;
  useEffect(() => {
    instance?.updateOptions({
      ...fontOptions({ fontFamily, fontSize }),
      wordWrap: WRAPPED_LANGUAGES.has(language) ? "on" : "off",
    });
  }, [fontFamily, fontSize, instance, language]);

  return { instance, setHost, cursor };
}

/**
 * The file's Monaco model, at its `file://` URI so the language server knows it. The buffer owns
 * the text: edits go to it, and changes on disk come from it.
 */
function useFileModel(input: {
  monaco: MonacoApi;
  editor: Monaco.editor.IStandaloneCodeEditor | null;
  buffer: FileEditorModel;
  snapshot: FileEditorSnapshot;
  file: TextFilePanelProps["file"];
  language: string;
}): Monaco.editor.ITextModel | null {
  const { monaco, editor, buffer, file, language } = input;
  const { t } = useTranslation();
  const saveLabel = t("panels.fileDiff.save");
  const [model, setModel] = useState<Monaco.editor.ITextModel | null>(null);
  const content = useRef(input.snapshot.content);
  content.current = input.snapshot.content;

  useEffect(() => {
    if (!editor) return;
    const handle = acquireModel(monaco, monaco.Uri.file(file.path), content.current, language);
    setModelText(handle.model, content.current);
    editor.setModel(handle.model);
    setModel(handle.model);
    const stopEdits = followEdits(handle.model, editor, buffer);
    const save = editor.addAction({
      id: "paseo.save",
      label: saveLabel,
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => void buffer.save(),
    });
    return () => {
      save.dispose();
      stopEdits();
      setModel(null);
      editor.setModel(null);
      handle.release();
    };
  }, [buffer, editor, file.path, language, monaco, saveLabel]);

  // The file changed on disk (an agent's edit) or reloaded: follow it in place.
  const text = input.snapshot.content;
  useEffect(() => {
    if (model && !model.isDisposed()) setModelText(model, text);
  }, [model, text]);

  return model && !model.isDisposed() ? model : null;
}

/** Selects and centres the target lines when the tab opens or is navigated to again. */
function useRevealLocation(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
  model: Monaco.editor.ITextModel | null,
  params: TextFilePanelProps["params"],
  revision: number,
) {
  const { lineStart, lineEnd } = params;
  useEffect(() => {
    if (!editor || !model || !lineStart) return;
    const last = model.getLineCount();
    const start = Math.min(lineStart, last);
    const end = Math.max(start, Math.min(lineEnd ?? start, last));
    editor.setSelection(
      end > start
        ? {
            startLineNumber: start,
            startColumn: 1,
            endLineNumber: end,
            endColumn: model.getLineMaxColumn(end),
          }
        : { startLineNumber: start, startColumn: 1, endLineNumber: start, endColumn: 1 },
    );
    editor.revealLinesInCenter(start, end);
  }, [editor, lineEnd, lineStart, model, revision]);
}

/** Commits and file histories open in tabs of the pane. */
function useEditorNavigation() {
  const pane = useOptionalPaneContext();
  const openTab = pane?.openTab;
  const openCommit = useCallback(
    (sha: string) => openTab?.({ kind: "commit_diff", sha }),
    [openTab],
  );
  const openHistoryTab = useCallback(
    (path: string) => openTab?.({ kind: "git_history", path }),
    [openTab],
  );
  return { openCommit, openHistory: openTab ? openHistoryTab : null };
}

/** Go to Definition and references into other project files open them in a tab. */
function useOpenWorkspaceFile() {
  const pane = useOptionalPaneContext();
  const openFileInWorkspace = pane?.openFileInWorkspace;
  return useCallback(
    (path: string, line?: number) =>
      openFileInWorkspace?.({
        location: line ? { path, lineStart: line } : { path },
        disposition: "preferred",
      }),
    [openFileInWorkspace],
  );
}

/** The path the breadcrumbs show: relative to the workspace when the file is in it. */
function displayPath(path: string, workspaceRoot: string | null): string {
  if (!workspaceRoot) return path;
  const prefix = `${workspaceRoot.replace(/\/$/, "")}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

const HOST_STYLE = { position: "absolute", inset: 0 } as const;

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  title: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: theme.spacing[3],
    paddingRight: theme.spacing[2],
  },
  body: { flex: 1, minHeight: 0, flexDirection: "row" },
  editor: { flex: 1, minHeight: 0, minWidth: 0, position: "relative" },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
