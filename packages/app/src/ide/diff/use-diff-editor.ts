import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { FileEditorModel } from "@/file-panels/source/editor/model";
import { acquireLspConnection, type LspConnection, type LspState } from "@/ide/lsp/connection";
import { attachModel, registerLocationOpener, registerLspProviders } from "@/ide/lsp/monaco-bridge";
import { loadMonaco } from "@/ide/monaco/load";
import { acquireModel, setModelText } from "@/ide/monaco/models";
import { registerSemanticHighlighting } from "@/ide/monaco/semantic-provider";
import { monacoTheme, type EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { WORKTREE, type IdeDiffSides, type IdePlugin } from "@/ide/plugin";

const THEME_NAME = "paseo";
const SHOW_DIFF_TIMEOUT_MS = 1500;
/** Languages the `paseo-ide` plugin runs a language server for. */
const LSP_LANGUAGES = new Set(["python"]);

export function useMonaco(language: string) {
  const [state, setState] = useState<{ monaco: MonacoApi | null; error: string | null }>({
    monaco: null,
    error: null,
  });
  useEffect(() => {
    let active = true;
    loadMonaco(language).then(
      (monaco) => {
        if (active) setState({ monaco, error: null });
        return undefined;
      },
      (error: unknown) => {
        if (active)
          setState({ monaco: null, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [language]);
  return state;
}

export interface DiffEditorOptions {
  layout: "unified" | "split";
  hideWhitespace: boolean;
  wrapLines: boolean;
  collapseUnchanged: boolean;
  fontFamily: string;
  fontSize: number;
  editable: boolean;
}

export interface EditorCursor {
  line: number;
  column: number;
  /** Characters selected, 0 without a selection. */
  selected: number;
  /** The editor holding the cursor: the new side, or the old side in the split view. */
  side: "old" | "new";
}

/** Editor options shared by both sides, set to VS Code's defaults where Monaco's differ. */
const EDITOR_OPTIONS: Monaco.editor.IEditorOptions = {
  automaticLayout: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontLigatures: false,
  smoothScrolling: true,
  padding: { top: 6, bottom: 6 },
  fixedOverflowWidgets: true,
  // Kept empty. In the inline view the old side's line numbers sit just left of the new side's
  // gutter; this margin is the gap between the two columns, as in VS Code.
  glyphMargin: true,
  // A gap between the +/- signs and the code.
  lineDecorationsWidth: 20,
  lineNumbersMinChars: 3,
  folding: true,
  showFoldingControls: "mouseover",
  renderLineHighlight: "line",
  renderWhitespace: "selection",
  stickyScroll: { enabled: true, defaultModel: "outlineModel", maxLineCount: 5 },
  bracketPairColorization: { enabled: true },
  guides: { indentation: true, bracketPairs: false },
  scrollbar: {
    verticalScrollbarSize: 10,
    horizontalScrollbarSize: 10,
    useShadows: false,
  },
  overviewRulerBorder: false,
  mouseWheelZoom: false,
  contextmenu: true,
  links: true,
};

/** VS Code's diff editor, the way VS Code opens a changed file from Source Control. */
export function useDiffEditor(
  monaco: MonacoApi | null,
  hostRef: RefObject<HTMLDivElement | null>,
  appearance: EditorAppearance,
  options: DiffEditorOptions,
) {
  const [editor, setEditor] = useState<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const [cursor, setCursor] = useState<EditorCursor>({
    line: 1,
    column: 1,
    selected: 0,
    side: "new",
  });

  useEffect(() => {
    if (!monaco) return;
    monaco.editor.defineTheme(THEME_NAME, monacoTheme(appearance));
    monaco.editor.setTheme(THEME_NAME);
  }, [appearance, monaco]);

  useEffect(() => {
    const host = hostRef.current;
    if (!monaco || !host) return;
    registerSemanticHighlighting(monaco);
    const created = monaco.editor.createDiffEditor(host, {
      ...EDITOR_OPTIONS,
      theme: THEME_NAME,
      renderSideBySide: false,
      useInlineViewWhenSpaceIsLimited: true,
      renderSideBySideInlineBreakpoint: 700,
      originalEditable: false,
      readOnly: true,
      hideUnchangedRegions: {
        enabled: true,
        contextLineCount: 3,
        minimumLineCount: 4,
        revealLineCount: 20,
      },
      // VS Code's diff gutter: Revert Block (an arrow between the sides, a discard icon inline)
      // and Revert Selection, shown while the new side is editable.
      renderGutterMenu: true,
      renderMarginRevertIcon: false,
      enableSplitViewResizing: true,
      renderIndicators: true,
      renderOverviewRuler: true,
      diffAlgorithm: "advanced",
      experimental: { showMoves: true, showEmptyDecorations: true },
      // A global option: only the standalone constructors pass it to the configuration service,
      // which the semantic tokens feature reads (the inner editors' updateOptions do not).
      ...({ "semanticHighlighting.enabled": true } as object),
    });
    setEditor(created);
    const follow = (side: "old" | "new", target: Monaco.editor.ICodeEditor) =>
      target.onDidChangeCursorSelection((event) => {
        const model = target.getModel();
        const selection = event.selection;
        setCursor({
          line: selection.positionLineNumber,
          column: selection.positionColumn,
          selected: model && !selection.isEmpty() ? model.getValueLengthInRange(selection) : 0,
          side,
        });
      });
    const listeners = [
      follow("new", created.getModifiedEditor()),
      follow("old", created.getOriginalEditor()),
    ];
    return () => {
      for (const listener of listeners) listener.dispose();
      setEditor(null);
      created.setModel(null);
      created.dispose();
    };
  }, [hostRef, monaco]);

  useEffect(() => {
    if (!editor) return;
    const wordWrap = options.wrapLines ? "on" : "off";
    const shared = {
      fontFamily: options.fontFamily,
      fontSize: options.fontSize,
      // VS Code's default line height for its default 14px font is 19px.
      lineHeight: Math.round(options.fontSize * 1.4),
      wordWrap,
    } as const;
    editor.updateOptions({
      renderSideBySide: options.layout === "split",
      ignoreTrimWhitespace: options.hideWhitespace,
      hideUnchangedRegions: { enabled: options.collapseUnchanged },
      readOnly: !options.editable,
      ...shared,
    });
    editor.getOriginalEditor().updateOptions(shared);
    editor.getModifiedEditor().updateOptions(shared);
  }, [editor, options]);

  return { editor, cursor };
}

export interface DiffModels {
  original: Monaco.editor.ITextModel;
  modified: Monaco.editor.ITextModel;
}

/**
 * The editor's two models. The old side is a git object, addressed by revision; the new side is
 * the working tree file (a `file://` URI the language server knows) or a git object too.
 */
export function useDiffModels(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneDiffEditor | null;
  data: IdeDiffSides | undefined;
  path: string;
  oldPath: string | null;
  language: string;
  editable: boolean;
  oldText: string | null;
  newText: string | null;
}): { models: DiffModels | null; shown: boolean } {
  const { monaco, editor, data, path, oldPath, language, editable } = input;
  const [models, setModels] = useState<DiffModels | null>(null);
  /** The first diff of the models has rendered. */
  const [shown, setShown] = useState(false);
  const texts = useRef({ oldText: input.oldText, newText: input.newText });
  texts.current = { oldText: input.oldText, newText: input.newText };
  const ready = input.oldText !== null && input.newText !== null;
  const newRev = editable ? WORKTREE : data?.newRev;
  const root = data?.root;
  const oldRev = data?.oldRev ?? "empty";

  useEffect(() => {
    if (!monaco || !editor || !root || !newRev || !ready) return;
    const originalUri = monaco.Uri.from({
      scheme: "paseo-git",
      path: `/${oldRev}/${oldPath ?? path}`,
    });
    const modifiedUri =
      newRev === WORKTREE
        ? monaco.Uri.file(`${root.replace(/\/$/, "")}/${path}`)
        : monaco.Uri.from({ scheme: "paseo-git", path: `/${newRev}/${path}` });
    const original = acquireModel(monaco, originalUri, texts.current.oldText ?? "", language);
    const modified = acquireModel(monaco, modifiedUri, texts.current.newText ?? "", language);
    setModelText(modified.model, texts.current.newText ?? "");
    editor.setModel({ original: original.model, modified: modified.model });
    setModels({ original: original.model, modified: modified.model });
    // Until the first diff is computed the editor shows the whole new file, unfolded; keep it
    // covered until the diff has rendered. Like VS Code, a newly shown diff starts at its first
    // change.
    let frame = 0;
    // A diff that takes long to compute shows unfolded rather than not at all.
    const fallback = setTimeout(() => setShown(true), SHOW_DIFF_TIMEOUT_MS);
    const show = () => {
      clearTimeout(fallback);
      setShown(true);
    };
    const firstDiff = editor.onDidUpdateDiff(() => {
      firstDiff.dispose();
      editor.revealFirstDiff();
      // The folds and the scroll render on the next animation frame.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(show);
      });
    });
    return () => {
      firstDiff.dispose();
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
      setShown(false);
      setModels(null);
      editor.setModel(null);
      original.release();
      modified.release();
    };
  }, [editor, language, monaco, newRev, oldPath, oldRev, path, ready, root]);

  // The working tree changed on disk (an agent's edit): follow it in place.
  const newText = input.newText;
  useEffect(() => {
    if (areLive(models) && editable && newText !== null) setModelText(models.modified, newText);
  }, [editable, models, newText]);

  // Effects of the render that replaced the models still see the old ones, now disposed.
  const live = areLive(models) ? models : null;
  return { models: live, shown: live !== null && shown };
}

/** False for models a newer render already replaced; their effects must not touch them. */
export function areLive(models: DiffModels | null): models is DiffModels {
  return Boolean(models && !models.original.isDisposed() && !models.modified.isDisposed());
}

/** Edits go to the working tree buffer, which autosaves; Cmd+S saves now. F7 moves between changes. */
export function useEditorActions(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneDiffEditor | null;
  models: DiffModels | null;
  buffer: FileEditorModel | null;
  labels: { save: string; nextChange: string; previousChange: string };
}) {
  const { monaco, editor, models, buffer, labels } = input;
  useEffect(() => {
    if (!areLive(models) || !buffer) return;
    const listener = models.modified.onDidChangeContent(() =>
      buffer.edit(models.modified.getValue()),
    );
    return () => listener.dispose();
  }, [buffer, models]);

  useEffect(() => {
    if (!monaco || !editor) return;
    const modified = editor.getModifiedEditor();
    const actions = [
      modified.addAction({
        id: "paseo.save",
        label: labels.save,
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
        run: () => void buffer?.save(),
      }),
      modified.addAction({
        id: "paseo.nextChange",
        label: labels.nextChange,
        keybindings: [monaco.KeyCode.F7, monaco.KeyMod.Alt | monaco.KeyCode.F5],
        run: () => editor.goToDiff("next"),
      }),
      modified.addAction({
        id: "paseo.previousChange",
        label: labels.previousChange,
        keybindings: [
          monaco.KeyMod.Shift | monaco.KeyCode.F7,
          monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.F5,
        ],
        run: () => editor.goToDiff("previous"),
      }),
    ];
    return () => {
      for (const action of actions) action.dispose();
    };
  }, [buffer, editor, labels, monaco]);
}

const subscribeNothing = () => () => {};
const noLspState = (): LspState | null => null;

/** Completions, hovers, definitions and diagnostics from the project's language server. */
export function useDiffLanguageServer(input: {
  serverId: string;
  cwd: string;
  plugin: IdePlugin | null;
  monaco: MonacoApi | null;
  models: DiffModels | null;
  language: string;
  editable: boolean;
  root: string | null;
  onOpenFile(path: string, line?: number): void;
}): LspState | null {
  const { serverId, cwd, plugin, monaco, models, editable, root, onOpenFile } = input;
  const language = LSP_LANGUAGES.has(input.language) ? (input.language as "python") : null;
  const [connection, setConnection] = useState<LspConnection | null>(null);

  useEffect(() => {
    if (!plugin || !monaco || !language || !editable) return;
    registerLspProviders(monaco, language);
    const handle = acquireLspConnection({ serverId, cwd, language, plugin });
    setConnection(handle.connection);
    return () => {
      setConnection(null);
      handle.release();
    };
  }, [cwd, editable, language, monaco, plugin, serverId]);

  useEffect(() => {
    if (!monaco || !connection || !areLive(models) || !language) return;
    return attachModel(monaco, models.modified, connection, language);
  }, [connection, language, models, monaco]);

  useEffect(() => {
    if (!root) return;
    const prefix = `${root.replace(/\/$/, "")}/`;
    return registerLocationOpener(root, (uri, range) => {
      const path = decodeURIComponent(new URL(uri).pathname);
      if (!path.startsWith(prefix)) return false;
      onOpenFile(path.slice(prefix.length), range ? range.start.line + 1 : undefined);
      return true;
    });
  }, [onOpenFile, root]);

  return useSyncExternalStore(
    connection?.subscribe ?? subscribeNothing,
    connection?.getState ?? noLspState,
    connection?.getState ?? noLspState,
  );
}
