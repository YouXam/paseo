import { describe, expect, it } from "vitest";
import { darkTheme, lightTheme } from "@/styles/theme";
import { SEMANTIC_TOKEN_TYPES } from "./semantic-tokens";
import { VSCODE_SYNTAX, monacoTheme, toHexColor } from "./theme";

describe("Monaco theme", () => {
  it.each([
    ["#abc", "#aabbcc"],
    ["#A1B2C3", "#a1b2c3"],
    ["#a1b2c3d4", "#a1b2c3d4"],
    ["rgb(255, 0, 16)", "#ff0010"],
    ["rgba(0, 0, 0, 0.15)", "#00000026"],
    ["ui-monospace", null],
  ])("reads %s as %s", (input, expected) => {
    expect(toHexColor(input)).toBe(expected);
  });

  it.each([
    ["dark", darkTheme],
    ["light", lightTheme],
  ])("gives Monaco only hex colours in the %s theme", (_name, theme) => {
    const data = monacoTheme({
      colorScheme: theme.colorScheme,
      background: theme.colors.surface0,
      surface: theme.colors.surface1,
      border: theme.colors.border,
      accent: theme.colors.accentBright,
      monoFont: theme.fontFamily.mono,
      codeFontSize: theme.fontSize.code,
    });
    // Monaco rejects anything else when it parses a theme.
    for (const value of Object.values(data.colors))
      expect(value).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
    for (const rule of data.rules)
      if (rule.foreground) expect(rule.foreground).toMatch(/^[0-9a-f]{6}$/);
  });

  it("colours every semantic token type in both schemes", () => {
    // Monaco paints a semantic token with no rule in the default colour, over Monarch's.
    for (const scheme of ["dark", "light"] as const)
      for (const type of SEMANTIC_TOKEN_TYPES) expect(VSCODE_SYNTAX[scheme][type]).toBeTruthy();
  });
});
