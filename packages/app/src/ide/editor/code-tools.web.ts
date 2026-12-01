import { useEffect, useRef } from "react";
import { isLspAttached } from "@/ide/lsp/monaco-bridge";
import { setModelText } from "@/ide/monaco/models";
import { documentOutline, type OutlineNode } from "@/ide/monaco/outline";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import type { IdeLintDiagnostic, IdePlugin } from "@/ide/plugin";

/** Languages the `paseo-ide` plugin has a formatter and linter for. */
const TOOL_LANGUAGES = new Set(["python"]);
const LINT_DELAY_MS = 700;
const RUFF = "ruff";

interface ModelTools {
  plugin: IdePlugin;
  cwd: string;
  /** Absolute, so the tools find the project's configuration. */
  path: string;
  /** The last lint's diagnostics, for their fixes. */
  diagnostics: IdeLintDiagnostic[];
  notify(message: string): void;
}

/** The tools serving each model, by URI; providers answer only for these. */
const tools = new Map<string, ModelTools>();
const registered = new WeakSet<object>();

const toRange = (diagnostic: {
  start: { line: number; column: number };
  end: { line: number; column: number };
}) => ({
  startLineNumber: diagnostic.start.line,
  startColumn: diagnostic.start.column,
  endLineNumber: diagnostic.end.line,
  endColumn: diagnostic.end.column,
});

function markerKey(marker: {
  code?: string | { value: string };
  startLineNumber: number;
  startColumn: number;
}) {
  const code = typeof marker.code === "object" ? marker.code.value : marker.code;
  return `${code ?? ""}@${marker.startLineNumber}:${marker.startColumn}`;
}

function kindGlyph(monaco: MonacoApi, kind: OutlineNode["kind"]): Monaco.languages.SymbolKind {
  if (kind === "class") return monaco.languages.SymbolKind.Class;
  if (kind === "module") return monaco.languages.SymbolKind.Module;
  return monaco.languages.SymbolKind.Function;
}

function toDocumentSymbol(
  monaco: MonacoApi,
  model: Monaco.editor.ITextModel,
  node: OutlineNode,
): Monaco.languages.DocumentSymbol {
  return {
    name: node.name,
    detail: "",
    kind: kindGlyph(monaco, node.kind),
    tags: [],
    range: {
      startLineNumber: node.startLine,
      startColumn: 1,
      endLineNumber: node.endLine,
      endColumn: model.getLineMaxColumn(Math.min(node.endLine, model.getLineCount())),
    },
    selectionRange: {
      startLineNumber: node.line,
      startColumn: node.column,
      endLineNumber: node.line,
      endColumn: node.column + node.name.length,
    },
    children: node.children.map((child) => toDocumentSymbol(monaco, model, child)),
  };
}

/** Registers the formatter, the ruff quick fixes and the Lezer outline once per Monaco. */
export function registerCodeTools(monaco: MonacoApi): void {
  if (registered.has(monaco)) return;
  registered.add(monaco);

  for (const language of TOOL_LANGUAGES) {
    monaco.languages.registerDocumentFormattingEditProvider(language, {
      async provideDocumentFormattingEdits(model) {
        const entry = tools.get(model.uri.toString());
        if (!entry) return [];
        const content = model.getValue();
        const result = await entry.plugin
          .format({ cwd: entry.cwd, path: entry.path, content, action: "format" })
          .catch((error: unknown) => ({ status: "failed" as const, message: String(error) }));
        if (result.status !== "formatted") {
          entry.notify(result.status === "unavailable" ? result.reason : result.message);
          return [];
        }
        if (model.getValue() !== content || result.content === content) return [];
        return [{ range: model.getFullModelRange(), text: result.content }];
      },
    });

    monaco.languages.registerCodeActionProvider(language, {
      provideCodeActions(model, _range, context) {
        const entry = tools.get(model.uri.toString());
        if (!entry) return { actions: [], dispose: () => {} };
        const byKey = new Map(
          entry.diagnostics.map((diagnostic) => [
            `${diagnostic.code ?? ""}@${diagnostic.start.line}:${diagnostic.start.column}`,
            diagnostic,
          ]),
        );
        const actions = context.markers.flatMap((marker) => {
          if (marker.source !== RUFF) return [];
          const diagnostic = byKey.get(markerKey(marker));
          if (!diagnostic?.fix) return [];
          return [
            {
              title:
                `${diagnostic.fix.message ?? diagnostic.message} (${RUFF} ${diagnostic.code ?? ""})`.trim(),
              kind: "quickfix",
              diagnostics: [marker],
              isPreferred: diagnostic.fix.applicability === "safe",
              edit: {
                edits: diagnostic.fix.edits.map((edit) => ({
                  resource: model.uri,
                  textEdit: { range: toRange(edit), text: edit.content },
                  versionId: model.getVersionId(),
                })),
              },
            },
          ];
        });
        return { actions, dispose: () => {} };
      },
    });
  }

  // Go to Symbol, sticky scroll and the outline for languages without a language server.
  monaco.languages.registerDocumentSymbolProvider("*", {
    displayName: "Paseo",
    provideDocumentSymbols(model) {
      if (isLspAttached(model)) return [];
      return documentOutline(model.getValue(1), model.uri.path).map((node) =>
        toDocumentSymbol(monaco, model, node),
      );
    },
  });
}

function toMarker(monaco: MonacoApi, diagnostic: IdeLintDiagnostic): Monaco.editor.IMarkerData {
  return {
    ...toRange(diagnostic),
    severity:
      diagnostic.code === null ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    message: diagnostic.message,
    source: RUFF,
    code:
      diagnostic.url && diagnostic.code
        ? { value: diagnostic.code, target: monaco.Uri.parse(diagnostic.url) }
        : (diagnostic.code ?? undefined),
  };
}

/**
 * The project's formatter and ruff's diagnostics and fixes on `model`, through the plugin, while
 * the model is a project file. Organize Imports (Shift+Alt+O) sorts them with ruff.
 */
export function useCodeTools(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneCodeEditor | null;
  model: Monaco.editor.ITextModel | null;
  plugin: IdePlugin | null;
  cwd: string;
  language: string;
  enabled: boolean;
  labels: { organizeImports: string };
  notify(message: string): void;
}): void {
  const { monaco, editor, model, plugin, cwd, language, enabled } = input;
  const notify = useRef(input.notify);
  notify.current = input.notify;
  const active = Boolean(monaco && model && plugin && enabled && TOOL_LANGUAGES.has(language));

  useEffect(() => {
    if (!active || !monaco || !model || !plugin || model.isDisposed()) return;
    registerCodeTools(monaco);
    const key = model.uri.toString();
    const entry: ModelTools = {
      plugin,
      cwd,
      path: model.uri.path,
      diagnostics: [],
      notify: (message) => notify.current(message),
    };
    tools.set(key, entry);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    const lint = () => {
      const content = model.getValue();
      const version = model.getVersionId();
      void plugin
        .lint({ cwd, path: entry.path, content })
        .then((result) => {
          if (disposed || model.isDisposed() || model.getVersionId() !== version) return;
          entry.diagnostics = result.status === "linted" ? result.diagnostics : [];
          monaco.editor.setModelMarkers(
            model,
            RUFF,
            entry.diagnostics.map((diagnostic) => toMarker(monaco, diagnostic)),
          );
          return undefined;
        })
        .catch(() => undefined);
    };
    lint();
    const changes = model.onDidChangeContent(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(lint, LINT_DELAY_MS);
    });
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      changes.dispose();
      if (tools.get(key) === entry) tools.delete(key);
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, RUFF, []);
    };
  }, [active, cwd, model, monaco, plugin]);

  const organizeLabel = input.labels.organizeImports;
  useEffect(() => {
    if (!active || !monaco || !editor || !model || !plugin) return;
    const action = editor.addAction({
      id: "paseo.organizeImports",
      label: organizeLabel,
      keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyO],
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 2,
      run: async () => {
        if (editor.getModel() !== model) return;
        const content = model.getValue();
        const result = await plugin
          .format({ cwd, path: model.uri.path, content, action: "organize_imports" })
          .catch((error: unknown) => ({ status: "failed" as const, message: String(error) }));
        if (result.status !== "formatted") {
          notify.current(result.status === "unavailable" ? result.reason : result.message);
          return;
        }
        if (model.isDisposed() || model.getValue() !== content) return;
        editor.pushUndoStop();
        setModelText(model, result.content);
        editor.pushUndoStop();
      },
    });
    return () => action.dispose();
  }, [active, cwd, editor, model, monaco, organizeLabel, plugin]);
}
