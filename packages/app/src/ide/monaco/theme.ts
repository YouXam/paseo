import type { Monaco } from "./types";
import type { SemanticTokenType } from "./semantic-tokens";

/** The app surfaces the editor sits on; syntax and diff colours follow VS Code instead. */
export interface EditorAppearance {
  colorScheme: "light" | "dark";
  background: string;
  surface: string;
  border: string;
  accent: string;
  monoFont: string;
  codeFontSize: number;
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
  const alpha = rgb[4] === undefined ? "" : channel(String(Number(rgb[4]) * 255));
  return `#${channel(rgb[1]!)}${channel(rgb[2]!)}${channel(rgb[3]!)}${alpha}`;
}

function withAlpha(color: string, alpha: number): string {
  const hex = toHexColor(color) ?? "#808080";
  return `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** VS Code's Dark Modern and Light Modern syntax colours (the Dark+ and Light+ token rules). */
export const VSCODE_SYNTAX: Record<"dark" | "light", Record<SemanticTokenType | "text", string>> = {
  dark: {
    text: "cccccc",
    comment: "6a9955",
    keyword: "569cd6",
    control: "c586c0",
    string: "ce9178",
    number: "b5cea8",
    regexp: "d16969",
    escape: "d7ba7d",
    constant: "4fc1ff",
    function: "dcdcaa",
    class: "4ec9b0",
    namespace: "4ec9b0",
    variable: "9cdcfe",
    property: "9cdcfe",
    decorator: "dcdcaa",
    tag: "569cd6",
    attribute: "9cdcfe",
    heading: "569cd6",
  },
  light: {
    text: "3b3b3b",
    comment: "008000",
    keyword: "0000ff",
    control: "af00db",
    string: "a31515",
    number: "098658",
    regexp: "811f3f",
    escape: "ee0000",
    constant: "0070c1",
    function: "795e26",
    class: "267f99",
    namespace: "267f99",
    variable: "001080",
    property: "001080",
    decorator: "795e26",
    tag: "800000",
    attribute: "e50000",
    heading: "800000",
  },
};

/**
 * Monaco theme over VS Code's built-in `vs`/`vs-dark` (whose Monarch token colours are Dark+ and
 * Light+). Rules named after semantic token types colour the Lezer tokens; diff colours are
 * VS Code's defaults. Only the surfaces come from Paseo's theme, so the editor sits in the app.
 */
export function monacoTheme(appearance: EditorAppearance): Monaco.editor.IStandaloneThemeData {
  const dark = appearance.colorScheme === "dark";
  const syntax = VSCODE_SYNTAX[dark ? "dark" : "light"];
  const color = (value: string, fallback = "#808080") => toHexColor(value) ?? fallback;
  const rules: Monaco.editor.ITokenThemeRule[] = (
    Object.keys(syntax) as (SemanticTokenType | "text")[]
  )
    .filter((type) => type !== "text")
    .map((type) =>
      type === "heading"
        ? { token: type, foreground: syntax[type], fontStyle: "bold" }
        : { token: type, foreground: syntax[type] },
    );
  return {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [{ token: "", foreground: syntax.text }, ...rules],
    colors: {
      "editor.background": color(appearance.background),
      "editor.foreground": `#${syntax.text}`,
      "editorGutter.background": color(appearance.background),
      "editorLineNumber.foreground": "#6e7681",
      "editorLineNumber.activeForeground": dark ? "#cccccc" : "#171184",
      "editor.lineHighlightBackground": dark ? "#ffffff0a" : "#0000000a",
      "editor.lineHighlightBorder": "#00000000",
      "editorStickyScroll.background": color(appearance.background),
      "editorStickyScroll.shadow": dark ? "#00000066" : "#00000022",
      "editorStickyScrollHover.background": color(appearance.surface),
      "editorWidget.background": color(appearance.surface),
      "editorWidget.border": color(appearance.border),
      "editorHoverWidget.background": color(appearance.surface),
      "editorHoverWidget.border": color(appearance.border),
      "editorSuggestWidget.background": color(appearance.surface),
      "editorSuggestWidget.border": color(appearance.border),
      "menu.background": color(appearance.surface),
      "menu.border": color(appearance.border),
      "peekViewEditor.background": color(appearance.surface),
      "peekViewResult.background": color(appearance.background),
      "peekViewTitle.background": color(appearance.surface),
      // VS Code's diff colours, with the whole-line tint lowered on dark surfaces so the changed
      // words stand out from their lines.
      ...(dark
        ? {
            "diffEditor.insertedLineBackground": "#9bb95526",
            "diffEditor.removedLineBackground": "#ff000026",
          }
        : {}),
      "diffEditor.unchangedRegionBackground": color(appearance.surface),
      "diffEditor.unchangedRegionShadow": dark ? "#000000" : "#00000022",
      "diffEditor.border": color(appearance.border),
      "editorOverviewRuler.border": "#00000000",
      focusBorder: withAlpha(appearance.accent, 0.6),
      "scrollbar.shadow": "#00000000",
    },
  };
}
