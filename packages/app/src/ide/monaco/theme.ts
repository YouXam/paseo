import type { HighlightStyle } from "@getpaseo/highlight";
import type { Monaco } from "./types";

export interface EditorAppearance {
  colorScheme: "light" | "dark";
  background: string;
  surface: string;
  foreground: string;
  foregroundMuted: string;
  border: string;
  accent: string;
  selection: string;
  cursor: string;
  addition: string;
  deletion: string;
  warning: string;
  monoFont: string;
  codeFontSize: number;
  syntax: Record<HighlightStyle, string>;
}

/** CSS colours Paseo's themes use (`#rgb`, `#rrggbb(aa)`, `rgb()`, `rgba()`) as `#rrggbb(aa)`. */
export function toHexColor(color: string): string | null {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (hex) {
    const digits = hex[1]!;
    return digits.length === 3
      ? `#${[...digits].map((digit) => digit + digit).join("")}`.toLowerCase()
      : `#${digits.toLowerCase()}`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(
    value,
  );
  if (!rgb) return null;
  const channel = (text: string) =>
    Math.max(0, Math.min(255, Math.round(Number(text))))
      .toString(16)
      .padStart(2, "0");
  const alpha =
    rgb[4] === undefined
      ? ""
      : Math.max(0, Math.min(255, Math.round(Number(rgb[4]) * 255)))
          .toString(16)
          .padStart(2, "0");
  return `#${channel(rgb[1]!)}${channel(rgb[2]!)}${channel(rgb[3]!)}${alpha}`;
}

function withAlpha(color: string, alpha: number): string {
  const hex = toHexColor(color) ?? "#808080";
  return `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** Monarch token scopes mapped to the syntax roles Paseo's highlighter colours. */
const TOKEN_ROLES: [string, HighlightStyle][] = [
  ["comment", "comment"],
  ["keyword", "keyword"],
  ["string", "string"],
  ["string.escape", "escape"],
  ["number", "number"],
  ["regexp", "regexp"],
  ["type", "type"],
  ["type.identifier", "type"],
  ["constant", "literal"],
  ["tag", "tag"],
  ["metatag", "meta"],
  ["annotation", "meta"],
  ["attribute.name", "attribute"],
  ["attribute.value", "string"],
  ["variable", "variable"],
  ["variable.predefined", "literal"],
  ["predefined", "function"],
  ["operator", "operator"],
  ["delimiter", "punctuation"],
  ["key", "property"],
  ["string.key", "property"],
  ["keyword.json", "literal"],
];

export function monacoTheme(appearance: EditorAppearance): Monaco.editor.IStandaloneThemeData {
  const color = (value: string, fallback = "#808080") => toHexColor(value) ?? fallback;
  // Light backgrounds show a tint more strongly; VS Code's light theme uses fainter diff colours.
  const tint = appearance.colorScheme === "dark" ? 1 : 0.7;
  const rules = TOKEN_ROLES.flatMap(([token, role]) => {
    const foreground = toHexColor(appearance.syntax[role] ?? "");
    return foreground ? [{ token, foreground: foreground.slice(1, 7) }] : [];
  });
  return {
    base: appearance.colorScheme === "dark" ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      { token: "", foreground: color(appearance.foreground).slice(1, 7) },
      {
        token: "comment",
        foreground: color(appearance.syntax.comment).slice(1, 7),
        fontStyle: "italic",
      },
      ...rules,
    ],
    colors: {
      "editor.background": color(appearance.background),
      "editor.foreground": color(appearance.foreground),
      "editorLineNumber.foreground": withAlpha(appearance.foregroundMuted, 0.7),
      "editorLineNumber.activeForeground": color(appearance.foreground),
      "editorCursor.foreground": color(appearance.cursor),
      "editor.selectionBackground": withAlpha(appearance.selection, 0.35),
      "editor.inactiveSelectionBackground": withAlpha(appearance.selection, 0.2),
      "editor.lineHighlightBackground": withAlpha(appearance.foreground, 0.04),
      "editor.lineHighlightBorder": "#00000000",
      "editorGutter.background": color(appearance.background),
      "editorWidget.background": color(appearance.surface),
      "editorWidget.border": color(appearance.border),
      "editorHoverWidget.background": color(appearance.surface),
      "editorHoverWidget.border": color(appearance.border),
      "editorSuggestWidget.background": color(appearance.surface),
      "editorSuggestWidget.border": color(appearance.border),
      "editorStickyScroll.background": color(appearance.background),
      "editorStickyScroll.border": color(appearance.border),
      "editorStickyScrollHover.background": color(appearance.surface),
      "input.background": color(appearance.background),
      "input.border": color(appearance.border),
      focusBorder: withAlpha(appearance.accent, 0.6),
      "scrollbarSlider.background": withAlpha(appearance.foregroundMuted, 0.2),
      "scrollbarSlider.hoverBackground": withAlpha(appearance.foregroundMuted, 0.3),
      "scrollbarSlider.activeBackground": withAlpha(appearance.foregroundMuted, 0.4),
      "diffEditor.insertedLineBackground": withAlpha(appearance.addition, 0.14 * tint),
      "diffEditor.insertedTextBackground": withAlpha(appearance.addition, 0.28 * tint),
      "diffEditor.removedLineBackground": withAlpha(appearance.deletion, 0.12 * tint),
      "diffEditor.removedTextBackground": withAlpha(appearance.deletion, 0.26 * tint),
      "diffEditorGutter.insertedLineBackground": withAlpha(appearance.addition, 0.2 * tint),
      "diffEditorGutter.removedLineBackground": withAlpha(appearance.deletion, 0.18 * tint),
      "diffEditorOverview.insertedForeground": withAlpha(appearance.addition, 0.6),
      "diffEditorOverview.removedForeground": withAlpha(appearance.deletion, 0.6),
      "diffEditor.unchangedRegionBackground": color(appearance.surface),
      "diffEditor.unchangedRegionForeground": color(appearance.foregroundMuted),
      "diffEditor.unchangedCodeBackground": "#00000000",
      "diffEditor.border": color(appearance.border),
      "diffEditor.move.border": withAlpha(appearance.foregroundMuted, 0.5),
      "editorError.foreground": color(appearance.deletion),
      "editorWarning.foreground": color(appearance.warning),
      "editorOverviewRuler.border": "#00000000",
      "peekViewEditor.background": color(appearance.surface),
      "peekViewResult.background": color(appearance.background),
      "peekViewTitle.background": color(appearance.surface),
      "peekView.border": withAlpha(appearance.accent, 0.6),
    },
  };
}
