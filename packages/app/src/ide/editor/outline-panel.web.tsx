import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { create } from "zustand";
import { PressHighlight } from "@/components/ui/press-highlight";
import { documentOutline, type OutlineNode } from "@/ide/monaco/outline";
import type { Monaco } from "@/ide/monaco/types";

/** Whether editors show the outline beside the code; one switch for every editor, like VS Code's view. */
export const useOutlineVisible = create<{ visible: boolean; toggle(): void }>((set) => ({
  visible: false,
  toggle: () => set((state) => ({ visible: !state.visible })),
}));

/** VS Code's symbol icon colours: classes orange, functions purple, modules blue. */
const GLYPHS: Record<OutlineNode["kind"], { glyph: string; color: string }> = {
  class: { glyph: "◆", color: "#ee9d28" },
  function: { glyph: "ƒ", color: "#b180d7" },
  module: { glyph: "{}", color: "#75beff" },
};

const OUTLINE_DELAY_MS = 250;

/** The model's symbols, recomputed shortly after it changes. */
function useOutline(model: Monaco.editor.ITextModel | null, path: string): OutlineNode[] {
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  useEffect(() => {
    if (!model) {
      setOutline([]);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      timer = null;
      if (!model.isDisposed()) setOutline(documentOutline(model.getValue(1), path));
    };
    read();
    const listener = model.onDidChangeContent(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(read, OUTLINE_DELAY_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      listener.dispose();
    };
  }, [model, path]);
  return outline;
}

/** The innermost symbol whose lines hold `line`. */
function activeSymbol(nodes: OutlineNode[], line: number): OutlineNode | null {
  for (const node of nodes) {
    if (line < node.startLine || line > node.endLine) continue;
    return activeSymbol(node.children, line) ?? node;
  }
  return null;
}

interface Row {
  node: OutlineNode;
  depth: number;
}

function flatten(nodes: OutlineNode[], depth: number, rows: Row[]): Row[] {
  for (const node of nodes) {
    rows.push({ node, depth });
    flatten(node.children, depth + 1, rows);
  }
  return rows;
}

/** VS Code's Outline: the file's classes and functions; the cursor's symbol is highlighted. */
export function OutlinePanel({
  model,
  path,
  cursorLine,
  onReveal,
}: {
  model: Monaco.editor.ITextModel | null;
  path: string;
  cursorLine: number;
  onReveal(line: number, column: number): void;
}) {
  const { t } = useTranslation();
  const outline = useOutline(model, path);
  const rows = useMemo(() => flatten(outline, 0, []), [outline]);
  const active = useMemo(() => activeSymbol(outline, cursorLine), [cursorLine, outline]);
  return (
    <View style={styles.panel} testID="editor-outline">
      <Text style={styles.title}>{t("panels.fileDiff.outline")}</Text>
      {rows.length === 0 ? (
        <Text style={styles.empty}>{t("panels.fileDiff.outlineEmpty")}</Text>
      ) : (
        <ScrollView style={styles.list}>
          {rows.map((row) => (
            <OutlineRow
              key={`${row.node.line}:${row.node.column}:${row.node.name}`}
              row={row}
              active={row.node === active}
              onReveal={onReveal}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const OutlineRow = memo(function OutlineRow({
  row,
  active,
  onReveal,
}: {
  row: Row;
  active: boolean;
  onReveal(line: number, column: number): void;
}) {
  const { node, depth } = row;
  const reveal = useCallback(() => onReveal(node.line, node.column), [node, onReveal]);
  const glyph = GLYPHS[node.kind];
  const rowStyle = useMemo(
    () => [styles.row, { paddingLeft: 8 + depth * 12 }, active ? styles.rowActive : null],
    [active, depth],
  );
  const glyphStyle = useMemo(() => [styles.glyph, { color: glyph.color }], [glyph.color]);
  return (
    <PressHighlight
      accessibilityRole="button"
      style={rowStyle}
      onPress={reveal}
      testID="editor-outline-row"
    >
      <Text style={glyphStyle}>{glyph.glyph}</Text>
      <Text style={styles.name} numberOfLines={1}>
        {node.name}
      </Text>
    </PressHighlight>
  );
});

const styles = StyleSheet.create((theme) => ({
  panel: {
    width: 220,
    flexShrink: 0,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  title: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm - 1,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  empty: {
    paddingHorizontal: theme.spacing[3],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  list: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 6, height: 22, paddingRight: 8 },
  rowActive: { backgroundColor: theme.colors.surface2 },
  glyph: { width: 14, fontSize: theme.fontSize.sm, fontWeight: "600", textAlign: "center" },
  name: { flex: 1, color: theme.colors.foreground, fontSize: theme.fontSize.sm },
}));
