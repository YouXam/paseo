import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { FileEditorModel } from "@/file-panels/source/editor/model";
import { acquireLspConnection, type LspConnection, type LspState } from "@/ide/lsp/connection";
import { attachModel, registerLocationOpener, registerLspProviders } from "@/ide/lsp/monaco-bridge";
import { loadMonaco } from "@/ide/monaco/load";
import { acquireModel, setModelText } from "@/ide/monaco/models";
import { monacoTheme, type EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { WORKTREE, type IdeDiffSides, type IdePlugin } from "@/ide/plugin";

const THEME_NAME = "paseo";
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

/** VS Code's diff editor, the way VS Code opens a changed file from Source Control. */
export function useDiffEditor(
  monaco: MonacoApi | null,
  hostRef: RefObject<HTMLDivElement | null>,
  appearance: EditorAppearance,
  options: DiffEditorOptions,
) {
  const [editor, setEditor] = useState<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });

  useEffect(() => {
    if (!monaco) return;
    monaco.editor.defineTheme(THEME_NAME, monacoTheme(appearance));
    monaco.editor.setTheme(THEME_NAME);
  }, [appearance, monaco]);

  useEffect(() => {
    const host = hostRef.current;
    if (!monaco || !host) return;
    const created = monaco.editor.createDiffEditor(host, {
      theme: THEME_NAME,
      automaticLayout: true,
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
      renderMarginRevertIcon: true,
      renderOverviewRuler: true,
      diffAlgorithm: "advanced",
      experimental: { showMoves: true, showEmptyDecorations: true },
      stickyScroll: { enabled: true, defaultModel: "outlineModel" },
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontLigatures: false,
      smoothScrolling: true,
      padding: { top: 8, bottom: 8 },
      fixedOverflowWidgets: true,
      lineNumbersMinChars: 4,
    });
    setEditor(created);
    const cursorListener = created
      .getModifiedEditor()
      .onDidChangeCursorPosition((event) =>
        setCursor({ line: event.position.lineNumber, column: event.position.column }),
      );
    return () => {
      cursorListener.dispose();
      setEditor(null);
      created.setModel(null);
      created.dispose();
    };
  }, [hostRef, monaco]);

  useEffect(() => {
    if (!editor) return;
    const wordWrap = options.wrapLines ? "on" : "off";
    editor.updateOptions({
      renderSideBySide: options.layout === "split",
      ignoreTrimWhitespace: options.hideWhitespace,
      hideUnchangedRegions: { enabled: options.collapseUnchanged },
      fontFamily: options.fontFamily,
      fontSize: options.fontSize,
      lineHeight: Math.round(options.fontSize * 1.5),
      readOnly: !options.editable,
    });
    editor.getOriginalEditor().updateOptions({ wordWrap });
    editor.getModifiedEditor().updateOptions({ wordWrap });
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
}): DiffModels | null {
  const { monaco, editor, data, path, oldPath, language, editable } = input;
  const [models, setModels] = useState<DiffModels | null>(null);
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
    return () => {
      setModels(null);
      editor.setModel(null);
      original.release();
      modified.release();
    };
  }, [editor, language, monaco, newRev, oldPath, oldRev, path, ready, root]);

  // The working tree changed on disk (an agent's edit): follow it in place.
  const newText = input.newText;
  useEffect(() => {
    if (models && editable && newText !== null) setModelText(models.modified, newText);
  }, [editable, models, newText]);

  return models;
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
    if (!models || !buffer) return;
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
    if (!monaco || !connection || !models || !language) return;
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
