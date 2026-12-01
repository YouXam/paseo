import { useEffect, useState, useSyncExternalStore } from "react";
import type { FileEditorModel } from "@/file-panels/source/editor/model";
import { acquireLspConnection, type LspConnection, type LspState } from "@/ide/lsp/connection";
import { attachModel, registerLocationOpener, registerLspProviders } from "@/ide/lsp/monaco-bridge";
import { loadMonaco } from "@/ide/monaco/load";
import { monacoTheme, type EditorAppearance } from "@/ide/monaco/theme";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import type { IdePlugin } from "@/ide/plugin";
import type { Theme } from "@/styles/theme";

/** What the file editor and the diff editor share: options, theme, buffers, language servers. */

export const EDITOR_THEME_NAME = "paseo";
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

/** Editor options, set to VS Code's defaults where Monaco's differ. */
export const EDITOR_OPTIONS: Monaco.editor.IEditorOptions = {
  automaticLayout: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontLigatures: false,
  smoothScrolling: false,
  padding: { top: 6, bottom: 6 },
  fixedOverflowWidgets: true,
  glyphMargin: false,
  lineDecorationsWidth: 10,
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

/**
 * A global option: only the standalone constructors pass it to the configuration service, which
 * the semantic tokens feature reads (an editor's updateOptions does not).
 */
export const SEMANTIC_HIGHLIGHTING = { "semanticHighlighting.enabled": true } as object;

export function fontOptions(input: { fontFamily: string; fontSize: number }) {
  return {
    fontFamily: input.fontFamily,
    fontSize: input.fontSize,
    // VS Code's default line height for its default 14px font is 19px.
    lineHeight: Math.round(input.fontSize * 1.4),
  };
}

/** The editor's surfaces from Paseo's theme, as `withUnistyles` props; syntax follows VS Code. */
export const appearanceFromTheme = (theme: Theme) => ({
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

/** Monaco has one theme for every editor on the page. */
export function useEditorTheme(monaco: MonacoApi | null, appearance: EditorAppearance): void {
  useEffect(() => {
    if (!monaco) return;
    monaco.editor.defineTheme(EDITOR_THEME_NAME, monacoTheme(appearance));
    monaco.editor.setTheme(EDITOR_THEME_NAME);
  }, [appearance, monaco]);
}

/** The editor that last took focus on each model. */
const editOwners = new Map<string, Monaco.editor.ICodeEditor>();

/**
 * Writes `editor`'s edits of `model` to `buffer`, which autosaves. A file open in two tabs (its
 * diff and the file) shares one model, while each tab has its own buffer over the file: only the
 * editor last focused on the model writes, so an edit is saved once and the other buffer follows
 * the disk. Returns the stop.
 */
export function followEdits(
  model: Monaco.editor.ITextModel,
  editor: Monaco.editor.ICodeEditor,
  buffer: FileEditorModel,
): () => void {
  const key = model.uri.toString();
  if (!editOwners.has(key)) editOwners.set(key, editor);
  const focus = editor.onDidFocusEditorText(() => {
    if (editor.getModel() === model) editOwners.set(key, editor);
  });
  const changes = model.onDidChangeContent(() => {
    if (editOwners.get(key) === editor) buffer.edit(model.getValue());
  });
  return () => {
    focus.dispose();
    changes.dispose();
    if (editOwners.get(key) === editor) editOwners.delete(key);
  };
}

const subscribeNothing = () => () => {};
const noLspState = (): LspState | null => null;

/** Completions, hovers, definitions and diagnostics from the project's language server. */
export function useLanguageServer(input: {
  serverId: string;
  cwd: string;
  plugin: IdePlugin | null;
  monaco: MonacoApi | null;
  model: Monaco.editor.ITextModel | null;
  language: string;
  /** Only an editable working tree file is the project's file the server knows. */
  enabled: boolean;
  root: string | null;
  onOpenFile(path: string, line?: number): void;
}): LspState | null {
  const { serverId, cwd, plugin, monaco, model, enabled, root, onOpenFile } = input;
  const language = LSP_LANGUAGES.has(input.language) ? (input.language as "python") : null;
  const [connection, setConnection] = useState<LspConnection | null>(null);

  useEffect(() => {
    if (!plugin || !monaco || !language || !enabled) return;
    registerLspProviders(monaco, language);
    const handle = acquireLspConnection({ serverId, cwd, language, plugin });
    setConnection(handle.connection);
    return () => {
      setConnection(null);
      handle.release();
    };
  }, [cwd, enabled, language, monaco, plugin, serverId]);

  useEffect(() => {
    if (!monaco || !connection || !model || model.isDisposed() || !language) return;
    return attachModel(monaco, model, connection, language);
  }, [connection, language, model, monaco]);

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
