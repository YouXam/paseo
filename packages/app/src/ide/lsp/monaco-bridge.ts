import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import { acquireModel } from "@/ide/monaco/models";
import {
  normalizeUri,
  type LspConnection,
  type LspDiagnostic,
  type LspPosition,
  type LspRange,
} from "./connection";

/**
 * Which connection serves each attached model, by its normalized URI, and how many editors attached
 * it: a file open in its diff and in its own tab shares one model.
 */
const attached = new Map<string, { connection: LspConnection; references: number }>();
const registered = new WeakSet<object>();

/** What happens when a navigation leaves the editor, such as Go to Definition in another file. */
type OpenLocation = (uri: string, range: LspRange | null) => boolean;
const openers = new Map<string, OpenLocation>();

/** A language server serves the model, so its own outline and fixes apply. */
export function isLspAttached(model: Monaco.editor.ITextModel): boolean {
  return attached.has(normalizeUri(model.uri.toString()));
}

function connectionFor(model: Monaco.editor.ITextModel): LspConnection | null {
  const connection = attached.get(normalizeUri(model.uri.toString()))?.connection;
  return connection && connection.getState().status === "ready" ? connection : null;
}

function toLspPosition(position: Monaco.IPosition): LspPosition {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

function toRange(range: LspRange): Monaco.IRange {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  };
}

function textDocumentPosition(model: Monaco.editor.ITextModel, position: Monaco.IPosition) {
  return {
    textDocument: { uri: normalizeUri(model.uri.toString()) },
    position: toLspPosition(position),
  };
}

function abortOn(token: Monaco.CancellationToken): AbortSignal {
  const controller = new AbortController();
  token.onCancellationRequested(() => controller.abort());
  return controller.signal;
}

type MarkupLike = string | { kind?: string; language?: string; value: string };

function toMarkdown(
  content: MarkupLike | MarkupLike[] | null | undefined,
): Monaco.IMarkdownString[] {
  if (!content) return [];
  const list = Array.isArray(content) ? content : [content];
  return list.flatMap((entry) => {
    if (typeof entry === "string") return entry ? [{ value: entry }] : [];
    if (!entry.value) return [];
    if (entry.language) return [{ value: `\`\`\`${entry.language}\n${entry.value}\n\`\`\`` }];
    // Plain text must not be read as Markdown.
    if (entry.kind === "plaintext")
      return [{ value: entry.value.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&") }];
    return [{ value: entry.value }];
  });
}

interface LspTextEdit {
  range: LspRange;
  newText: string;
}

interface LspWorkspaceEdit {
  changes?: Record<string, LspTextEdit[]>;
  documentChanges?: { textDocument?: { uri: string }; edits?: LspTextEdit[] }[];
}

interface LspCodeAction {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  edit?: LspWorkspaceEdit;
}

/** The edits a workspace edit makes to `uri`, or null when it also edits other files. */
function editsFor(edit: LspWorkspaceEdit, uri: string): LspTextEdit[] | null {
  const byUri = new Map<string, LspTextEdit[]>();
  for (const [target, edits] of Object.entries(edit.changes ?? {}))
    byUri.set(normalizeUri(target), edits);
  for (const change of edit.documentChanges ?? []) {
    if (!change.textDocument || !change.edits) return null;
    const target = normalizeUri(change.textDocument.uri);
    byUri.set(target, [...(byUri.get(target) ?? []), ...change.edits]);
  }
  if ([...byUri.keys()].some((target) => target !== uri)) return null;
  return byUri.get(uri) ?? [];
}

interface LspLocation {
  uri: string;
  range: LspRange;
}

interface LspLocationLink {
  targetUri: string;
  targetRange: LspRange;
  targetSelectionRange: LspRange;
}

function toLocations(
  monaco: MonacoApi,
  result: LspLocation | LspLocation[] | LspLocationLink[] | null,
) {
  if (!result) return [];
  const list = Array.isArray(result) ? result : [result];
  return list.map((entry) =>
    "targetUri" in entry
      ? { uri: monaco.Uri.parse(entry.targetUri), range: toRange(entry.targetSelectionRange) }
      : { uri: monaco.Uri.parse(entry.uri), range: toRange(entry.range) },
  );
}

/** Kept-alive models of files that references point into, so the peek view can show them. */
const previewModels: { key: string; release(): void }[] = [];
const MAX_PREVIEW_MODELS = 40;

async function ensurePreviewModels(
  monaco: MonacoApi,
  connection: LspConnection,
  locations: { uri: Monaco.Uri }[],
): Promise<void> {
  const missing = [...new Set(locations.map((location) => location.uri.toString()))].filter(
    (uri) => !monaco.editor.getModel(monaco.Uri.parse(uri)),
  );
  await Promise.all(
    missing.slice(0, 20).map(async (uri) => {
      const content = await connection.readWorktreeFile(uri).catch(() => null);
      if (content === null) return;
      const parsed = monaco.Uri.parse(uri);
      if (monaco.editor.getModel(parsed)) return;
      const handle = acquireModel(monaco, parsed, content, "python");
      previewModels.push({ key: uri, release: handle.release });
      while (previewModels.length > MAX_PREVIEW_MODELS) previewModels.shift()!.release();
    }),
  );
}

const COMPLETION_KINDS = [
  "Text",
  "Method",
  "Function",
  "Constructor",
  "Field",
  "Variable",
  "Class",
  "Interface",
  "Module",
  "Property",
  "Unit",
  "Value",
  "Enum",
  "Keyword",
  "Snippet",
  "Color",
  "File",
  "Reference",
  "Folder",
  "EnumMember",
  "Constant",
  "Struct",
  "Event",
  "Operator",
  "TypeParameter",
] as const;

interface LspCompletionItem {
  label: string;
  labelDetails?: { detail?: string; description?: string };
  kind?: number;
  tags?: number[];
  detail?: string;
  documentation?: MarkupLike;
  deprecated?: boolean;
  sortText?: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: 1 | 2;
  textEdit?:
    | { range: LspRange; newText: string }
    | { insert: LspRange; replace: LspRange; newText: string };
  additionalTextEdits?: { range: LspRange; newText: string }[];
  commitCharacters?: string[];
}

type PaseoCompletionItem = Monaco.languages.CompletionItem & { lspItem?: LspCompletionItem };

function toCompletionItem(
  monaco: MonacoApi,
  item: LspCompletionItem,
  defaultRange: Monaco.IRange,
): PaseoCompletionItem {
  const kindName = COMPLETION_KINDS[(item.kind ?? 1) - 1] ?? "Text";
  const edit = item.textEdit;
  let range: Monaco.IRange | { insert: Monaco.IRange; replace: Monaco.IRange } = defaultRange;
  if (edit && "range" in edit) range = toRange(edit.range);
  else if (edit) range = { insert: toRange(edit.insert), replace: toRange(edit.replace) };
  return {
    label: item.labelDetails
      ? {
          label: item.label,
          detail: item.labelDetails.detail,
          description: item.labelDetails.description,
        }
      : item.label,
    kind: monaco.languages.CompletionItemKind[kindName],
    tags:
      item.deprecated || item.tags?.includes(1)
        ? [monaco.languages.CompletionItemTag.Deprecated]
        : [],
    detail: item.detail,
    documentation: toMarkdown(item.documentation)[0],
    sortText: item.sortText,
    filterText: item.filterText,
    insertText: edit?.newText ?? item.insertText ?? item.label,
    insertTextRules:
      item.insertTextFormat === 2
        ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        : undefined,
    range,
    additionalTextEdits: item.additionalTextEdits?.map((textEdit) => ({
      range: toRange(textEdit.range),
      text: textEdit.newText,
    })),
    commitCharacters: item.commitCharacters,
    lspItem: item,
  };
}

interface LspDocumentSymbol {
  name: string;
  detail?: string;
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
}

interface LspSymbolInformation {
  name: string;
  kind: number;
  location: LspLocation;
  containerName?: string;
}

function toDocumentSymbol(symbol: LspDocumentSymbol): Monaco.languages.DocumentSymbol {
  return {
    name: symbol.name,
    detail: symbol.detail ?? "",
    // Monaco numbers symbol kinds from 0, the protocol from 1, in the same order.
    kind: Math.max(0, symbol.kind - 1),
    tags: [],
    range: toRange(symbol.range),
    selectionRange: toRange(symbol.selectionRange),
    children: symbol.children?.map(toDocumentSymbol),
  };
}

function toMarker(monaco: MonacoApi, diagnostic: LspDiagnostic): Monaco.editor.IMarkerData {
  const severities = [
    monaco.MarkerSeverity.Error,
    monaco.MarkerSeverity.Warning,
    monaco.MarkerSeverity.Info,
    monaco.MarkerSeverity.Hint,
  ];
  return {
    ...toRange(diagnostic.range),
    severity: severities[(diagnostic.severity ?? 4) - 1] ?? monaco.MarkerSeverity.Hint,
    message: diagnostic.message,
    source: diagnostic.source,
    code: diagnostic.code === undefined ? undefined : String(diagnostic.code),
    tags: diagnostic.tags?.map((tag) =>
      tag === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated,
    ),
  };
}

/** Registers the language features once per Monaco instance; they answer only for attached models. */
export function registerLspProviders(monaco: MonacoApi, language: string): void {
  if (registered.has(monaco)) return;
  registered.add(monaco);

  monaco.languages.registerHoverProvider(language, {
    async provideHover(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<{ contents: MarkupLike | MarkupLike[]; range?: LspRange } | null>(
          "textDocument/hover",
          textDocumentPosition(model, position),
          abortOn(token),
        )
        .catch(() => null);
      if (!result) return null;
      return {
        contents: toMarkdown(result.contents),
        range: result.range ? toRange(result.range) : undefined,
      };
    },
  });

  for (const [method, register] of [
    ["textDocument/definition", monaco.languages.registerDefinitionProvider],
    ["textDocument/declaration", monaco.languages.registerDeclarationProvider],
    ["textDocument/typeDefinition", monaco.languages.registerTypeDefinitionProvider],
  ] as const) {
    const provide = async (
      model: Monaco.editor.ITextModel,
      position: Monaco.Position,
      token: Monaco.CancellationToken,
    ) => {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<LspLocation | LspLocation[] | LspLocationLink[] | null>(
          method,
          textDocumentPosition(model, position),
          abortOn(token),
        )
        .catch(() => null);
      const locations = toLocations(monaco, result);
      // The definition preview on Cmd+hover reads the target's model.
      await ensurePreviewModels(monaco, connection, locations);
      // Monaco throws for a target it has no model of: a definition outside the project, such as
      // a standard library stub, which this editor cannot open.
      return locations.filter((location) => monaco.editor.getModel(location.uri) !== null);
    };
    if (method === "textDocument/definition")
      register(language, { provideDefinition: provide } as never);
    else if (method === "textDocument/declaration")
      register(language, { provideDeclaration: provide } as never);
    else register(language, { provideTypeDefinition: provide } as never);
  }

  monaco.languages.registerReferenceProvider(language, {
    async provideReferences(model, position, context, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<LspLocation[] | null>(
          "textDocument/references",
          { ...textDocumentPosition(model, position), context },
          abortOn(token),
        )
        .catch(() => null);
      const locations = toLocations(monaco, result);
      await ensurePreviewModels(monaco, connection, locations);
      return locations.filter((location) => monaco.editor.getModel(location.uri) !== null);
    },
  });

  monaco.languages.registerDocumentHighlightProvider(language, {
    async provideDocumentHighlights(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<{ range: LspRange; kind?: 1 | 2 | 3 }[] | null>(
          "textDocument/documentHighlight",
          textDocumentPosition(model, position),
          abortOn(token),
        )
        .catch(() => null);
      return (result ?? []).map((highlight) => ({
        range: toRange(highlight.range),
        kind: (highlight.kind ?? 1) - 1,
      }));
    },
  });

  monaco.languages.registerDocumentSymbolProvider(language, {
    displayName: "Language server",
    async provideDocumentSymbols(model, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<(LspDocumentSymbol | LspSymbolInformation)[] | null>(
          "textDocument/documentSymbol",
          { textDocument: { uri: normalizeUri(model.uri.toString()) } },
          abortOn(token),
        )
        .catch(() => null);
      return (result ?? []).map((symbol) =>
        "location" in symbol
          ? toDocumentSymbol({
              name: symbol.name,
              kind: symbol.kind,
              range: symbol.location.range,
              selectionRange: symbol.location.range,
            })
          : toDocumentSymbol(symbol),
      );
    },
  });

  monaco.languages.registerCompletionItemProvider(language, {
    triggerCharacters: [".", "[", '"', "'", "(", ","],
    async provideCompletionItems(model, position, context, token) {
      const connection = connectionFor(model);
      if (!connection) return { suggestions: [] };
      const result = await connection
        .request<
          LspCompletionItem[] | { isIncomplete: boolean; items: LspCompletionItem[] } | null
        >(
          "textDocument/completion",
          {
            ...textDocumentPosition(model, position),
            context: {
              triggerKind: context.triggerKind + 1,
              triggerCharacter: context.triggerCharacter,
            },
          },
          abortOn(token),
        )
        .catch(() => null);
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn,
      };
      const items = Array.isArray(result) ? result : (result?.items ?? []);
      return {
        suggestions: items.map((item) => toCompletionItem(monaco, item, range)),
        incomplete: !Array.isArray(result) && result?.isIncomplete === true,
      };
    },
    async resolveCompletionItem(item: PaseoCompletionItem, token) {
      const lspItem = item.lspItem;
      if (!lspItem) return item;
      const model = monaco.editor.getModels().find((candidate) => connectionFor(candidate));
      const connection = model ? connectionFor(model) : null;
      if (!connection) return item;
      const resolved = await connection
        .request<LspCompletionItem | null>("completionItem/resolve", lspItem, abortOn(token))
        .catch(() => null);
      if (!resolved) return item;
      return {
        ...item,
        detail: resolved.detail ?? item.detail,
        documentation: toMarkdown(resolved.documentation)[0] ?? item.documentation,
      };
    },
  });

  monaco.languages.registerSignatureHelpProvider(language, {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [")"],
    async provideSignatureHelp(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<{
          signatures: {
            label: string;
            documentation?: MarkupLike;
            parameters?: { label: string | [number, number]; documentation?: MarkupLike }[];
            activeParameter?: number;
          }[];
          activeSignature?: number;
          activeParameter?: number;
        } | null>(
          "textDocument/signatureHelp",
          textDocumentPosition(model, position),
          abortOn(token),
        )
        .catch(() => null);
      if (!result?.signatures.length) return null;
      return {
        value: {
          signatures: result.signatures.map((signature) => ({
            label: signature.label,
            documentation: toMarkdown(signature.documentation)[0],
            parameters: (signature.parameters ?? []).map((parameter) => ({
              label: parameter.label,
              documentation: toMarkdown(parameter.documentation)[0],
            })),
            activeParameter: signature.activeParameter,
          })),
          activeSignature: result.activeSignature ?? 0,
          activeParameter: result.activeParameter ?? 0,
        },
        dispose() {},
      };
    },
  });

  monaco.languages.registerRenameProvider(language, {
    async provideRenameEdits(model, position, newName, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      const result = await connection
        .request<{
          changes?: Record<string, { range: LspRange; newText: string }[]>;
          documentChanges?: {
            textDocument: { uri: string; version: number | null };
            edits: { range: LspRange; newText: string }[];
          }[];
        } | null>(
          "textDocument/rename",
          { ...textDocumentPosition(model, position), newName },
          abortOn(token),
        )
        .catch((error: unknown) => ({
          rejectReason: error instanceof Error ? error.message : String(error),
        }));
      if (!result) return null;
      if ("rejectReason" in result) return { edits: [], rejectReason: result.rejectReason };
      const byUri = new Map<string, { range: LspRange; newText: string }[]>(
        Object.entries(result.changes ?? {}),
      );
      for (const change of result.documentChanges ?? [])
        byUri.set(change.textDocument.uri, change.edits);
      const current = normalizeUri(model.uri.toString());
      const others = [...byUri.keys()].filter((uri) => normalizeUri(uri) !== current);
      // Only the open file can be edited here; a rename reaching other files would leave them stale.
      if (others.length)
        return {
          edits: [],
          rejectReason: `Renaming here would also change ${others.length} other file(s); rename it in an agent instead.`,
        };
      return {
        edits: (byUri.get(model.uri.toString()) ?? [...byUri.values()][0] ?? []).map((edit) => ({
          resource: model.uri,
          versionId: undefined,
          textEdit: { range: toRange(edit.range), text: edit.newText },
        })),
      };
    },
  });

  monaco.languages.registerCodeActionProvider(language, {
    async provideCodeActions(model, range, context, token) {
      const connection = connectionFor(model);
      if (!connection) return { actions: [], dispose: () => {} };
      const uri = normalizeUri(model.uri.toString());
      const result = await connection
        .request<LspCodeAction[] | null>(
          "textDocument/codeAction",
          {
            textDocument: { uri },
            range: {
              start: toLspPosition({
                lineNumber: range.startLineNumber,
                column: range.startColumn,
              }),
              end: toLspPosition({ lineNumber: range.endLineNumber, column: range.endColumn }),
            },
            context: {
              diagnostics: context.markers
                .filter((marker) => marker.source !== "ruff")
                .map((marker) => ({
                  range: {
                    start: toLspPosition({
                      lineNumber: marker.startLineNumber,
                      column: marker.startColumn,
                    }),
                    end: toLspPosition({
                      lineNumber: marker.endLineNumber,
                      column: marker.endColumn,
                    }),
                  },
                  message: marker.message,
                  source: marker.source,
                  code: marker.code,
                })),
              only: context.only ? [context.only] : undefined,
            },
          },
          abortOn(token),
        )
        .catch(() => null);
      // Only actions that carry their edit for this file: commands would need the server to
      // edit the workspace through the client, which this editor does not take.
      const actions = (result ?? []).flatMap((action) => {
        const edits = action.edit ? editsFor(action.edit, uri) : null;
        if (!edits?.length) return [];
        return [
          {
            title: action.title,
            kind: action.kind,
            isPreferred: action.isPreferred,
            edit: {
              edits: edits.map((edit) => ({
                resource: model.uri,
                textEdit: { range: toRange(edit.range), text: edit.newText },
                versionId: model.getVersionId(),
              })),
            },
          },
        ];
      });
      return { actions, dispose: () => {} };
    },
  });

  monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, selectionOrPosition) {
      const uri = normalizeUri(resource.toString());
      // A location in the file being shown: Monaco moves there itself.
      const shown = source.getModel()?.uri.toString();
      if (shown && normalizeUri(shown) === uri) return false;
      const opener = [...openers.entries()].find(([root]) => uri.startsWith(root))?.[1];
      if (!opener) return false;
      let range: LspRange | null = null;
      if (selectionOrPosition && "lineNumber" in selectionOrPosition) {
        const position = toLspPosition(selectionOrPosition);
        range = { start: position, end: position };
      } else if (selectionOrPosition) {
        range = {
          start: {
            line: selectionOrPosition.startLineNumber - 1,
            character: selectionOrPosition.startColumn - 1,
          },
          end: {
            line: selectionOrPosition.endLineNumber - 1,
            character: selectionOrPosition.endColumn - 1,
          },
        };
      }
      return opener(uri, range);
    },
  });
}

/**
 * Serves `model` from `connection`: opens it on the server, follows its edits, and shows the
 * server's diagnostics as markers. Returns the detach.
 */
export function attachModel(
  monaco: MonacoApi,
  model: Monaco.editor.ITextModel,
  connection: LspConnection,
  languageId: string,
): () => void {
  const uri = normalizeUri(model.uri.toString());
  const entry = attached.get(uri);
  if (entry?.connection === connection) entry.references += 1;
  else attached.set(uri, { connection, references: 1 });
  connection.openDocument(uri, languageId, model.getValue());
  const changes = model.onDidChangeContent(() => connection.updateDocument(uri, model.getValue()));
  const stopDiagnostics = connection.onDiagnostics(uri, (diagnostics) => {
    if (!model.isDisposed())
      monaco.editor.setModelMarkers(
        model,
        "lsp",
        diagnostics.map((diagnostic) => toMarker(monaco, diagnostic)),
      );
  });
  return () => {
    changes.dispose();
    stopDiagnostics();
    connection.closeDocument(uri);
    const current = attached.get(uri);
    if (current?.connection === connection && --current.references === 0) attached.delete(uri);
    // Another editor on the model still shows the server's diagnostics.
    if (!model.isDisposed() && !attached.has(uri)) monaco.editor.setModelMarkers(model, "lsp", []);
  };
}

/** Navigations into files under `root` go to `open`; the last registration for a root wins. */
export function registerLocationOpener(root: string, open: OpenLocation): () => void {
  const key = normalizeUri(`file://${root.endsWith("/") ? root : `${root}/`}`);
  openers.set(key, open);
  return () => {
    if (openers.get(key) === open) openers.delete(key);
  };
}
