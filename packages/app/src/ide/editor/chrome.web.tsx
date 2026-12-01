import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronRight, CircleX, TriangleAlert } from "lucide-react-native";
import { PressHighlight } from "@/components/ui/press-highlight";
import { extraMutedIconColorMapping, mutedIconColorMapping } from "@/components/ui/icon-color";
import { createMaterialFileIcon } from "@/components/material-file-icon";
import type { FileEditorSnapshot } from "@/file-panels/source/editor/model";
import type { LspState } from "@/ide/lsp/connection";
import { enclosingSymbols, type OutlineSymbol } from "@/ide/monaco/outline";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";

/** VS Code's editor title and status bar, shared by the file editor and the diff editor. */

const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedError = withUnistyles(CircleX);
const ThemedWarning = withUnistyles(TriangleAlert);

type Translate = ReturnType<typeof useTranslation>["t"];

export interface EditorCursor {
  line: number;
  column: number;
  /** Characters selected, 0 without a selection. */
  selected: number;
}

/** The classes and functions around the cursor, for the breadcrumbs; recomputed as it moves. */
export function useBreadcrumbSymbols(
  model: Monaco.editor.ITextModel | null,
  cursor: EditorCursor,
  path: string,
): OutlineSymbol[] {
  const [symbols, setSymbols] = useState<OutlineSymbol[]>([]);
  useEffect(() => {
    if (!model) {
      setSymbols([]);
      return;
    }
    const timer = setTimeout(() => {
      if (model.isDisposed()) return;
      const line = Math.min(cursor.line, model.getLineCount());
      const offset = model.getOffsetAt({ lineNumber: line, column: Math.max(1, cursor.column) });
      // EndOfLinePreference.LF, so offsets match the text the parser sees.
      setSymbols(enclosingSymbols(model.getValue(1), path, offset));
    }, 120);
    return () => clearTimeout(timer);
  }, [cursor.column, cursor.line, model, path]);
  return symbols;
}

/** Material file icons carry their own colours; this only shows for unknown types. */
const FILE_ICON_FALLBACK_COLOR = "#8b8b8b";

/** VS Code's symbol icon colours: classes orange, functions purple, modules blue. */
const SYMBOL_GLYPH: Record<OutlineSymbol["kind"], { glyph: string; color: string }> = {
  class: { glyph: "◆", color: "#ee9d28" },
  function: { glyph: "ƒ", color: "#b180d7" },
  module: { glyph: "{}", color: "#75beff" },
};

export function Breadcrumbs({
  path,
  oldPath,
  symbols,
  onRevealLine,
  testIDPrefix,
}: {
  path: string;
  oldPath?: string | null;
  symbols: OutlineSymbol[];
  onRevealLine(line: number): void;
  /** "file-diff" gives file-diff-breadcrumbs and file-diff-breadcrumb-symbol. */
  testIDPrefix: string;
}) {
  const segments = path.split("/");
  const fileName = segments.pop() ?? path;
  const FileIcon = useMemo(() => createMaterialFileIcon(fileName), [fileName]);
  const renamedFrom = oldPath && oldPath !== path ? oldPath : null;
  return (
    <View style={styles.breadcrumbs} testID={`${testIDPrefix}-breadcrumbs`}>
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
          testID={`${testIDPrefix}-breadcrumb-symbol`}
        />
      ))}
    </View>
  );
}

function BreadcrumbSymbol({
  symbol,
  onReveal,
  testID,
}: {
  symbol: OutlineSymbol;
  onReveal(line: number): void;
  testID: string;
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
        testID={testID}
      >
        <Text style={glyphStyle}>{glyph.glyph}</Text>
        <Text style={styles.crumbText} numberOfLines={1}>
          {symbol.name}
        </Text>
      </PressHighlight>
    </View>
  );
}

/** Problems on the shown file, from the language server's markers. */
function useProblemCounts(monaco: MonacoApi | null, model: Monaco.editor.ITextModel | null) {
  const [counts, setCounts] = useState({ errors: 0, warnings: 0 });
  useEffect(() => {
    if (!monaco || !model) {
      setCounts({ errors: 0, warnings: 0 });
      return;
    }
    const uri = model.uri;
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
  }, [model, monaco]);
  return counts;
}

/** VS Code's status bar for an editor: problems, position, indentation, encoding, EOL, language. */
export function EditorStatusBar({
  monaco,
  editor,
  model,
  cursor,
  language,
  lspState,
  saveState,
  vimStatusRef,
  testIDPrefix,
}: {
  monaco: MonacoApi | null;
  /** The editor the problems button moves through. */
  editor: Monaco.editor.ICodeEditor | null;
  model: Monaco.editor.ITextModel | null;
  cursor: EditorCursor;
  language: string;
  lspState: LspState | null;
  /** The buffer's state, or null for a read-only editor. */
  saveState: FileEditorSnapshot | null;
  /** With Vim keybindings, the node monaco-vim shows its mode and `:` command line in. */
  vimStatusRef?: (node: HTMLDivElement | null) => void;
  /** "file-diff" gives file-diff-status, file-diff-problems, file-diff-lsp-status, … */
  testIDPrefix: string;
}) {
  const { t } = useTranslation();
  const live = model && !model.isDisposed() ? model : null;
  const problems = useProblemCounts(monaco, live);
  const options = live?.getOptions() ?? null;
  const eol = live?.getEOL() === "\r\n" ? "CRLF" : "LF";
  const languageName =
    monaco?.languages.getLanguages().find((entry) => entry.id === language)?.aliases?.[0] ??
    language;
  const nextProblem = useCallback(() => {
    editor?.focus();
    void editor?.getAction("editor.action.marker.next")?.run();
  }, [editor]);
  const selection =
    cursor.selected > 0 ? ` ${t("panels.fileDiff.selected", { count: cursor.selected })}` : "";
  return (
    <View style={styles.statusBar} testID={`${testIDPrefix}-status`}>
      {vimStatusRef ? (
        <Text style={styles.statusText} numberOfLines={1}>
          <div
            ref={vimStatusRef}
            className="paseo-vim-status"
            data-testid={`${testIDPrefix}-vim-status`}
          />
        </Text>
      ) : null}
      {lspState ? (
        <PressHighlight
          accessibilityRole="button"
          style={styles.statusItem}
          onPress={nextProblem}
          testID={`${testIDPrefix}-problems`}
        >
          <ThemedError size={12} uniProps={mutedIconColorMapping} />
          <Text style={styles.statusText}>{problems.errors}</Text>
          <ThemedWarning size={12} uniProps={mutedIconColorMapping} />
          <Text style={styles.statusText}>{problems.warnings}</Text>
        </PressHighlight>
      ) : null}
      {lspState ? (
        <Text style={styles.statusText} testID={`${testIDPrefix}-lsp-status`}>
          {lspStatusLabel(t, lspState)}
        </Text>
      ) : null}
      <View style={styles.statusSpacer} />
      <Text style={styles.statusText} testID={`${testIDPrefix}-position`}>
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
      {live ? <Text style={styles.statusText}>UTF-8</Text> : null}
      {live ? <Text style={styles.statusText}>{eol}</Text> : null}
      <Text style={styles.statusText}>{languageName}</Text>
      <Text style={styles.statusText} testID={`${testIDPrefix}-save-status`}>
        {saveState ? saveStatusLabel(t, saveState) : t("panels.fileDiff.readOnly")}
      </Text>
    </View>
  );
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

const styles = StyleSheet.create((theme) => ({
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
