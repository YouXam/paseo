import { describe, expect, it } from "vitest";
import { darkTheme, lightTheme } from "@/styles/theme";
import { monacoTheme, toHexColor } from "./theme";

describe("Monaco theme from Paseo's theme", () => {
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
      foreground: theme.colors.foreground,
      foregroundMuted: theme.colors.foregroundMuted,
      border: theme.colors.border,
      accent: theme.colors.accentBright,
      selection: theme.colors.terminal.blue,
      cursor: theme.colors.terminal.cursor,
      addition: theme.colors.statusSuccess,
      deletion: theme.colors.statusDanger,
      warning: theme.colors.statusWarning,
      monoFont: theme.fontFamily.mono,
      codeFontSize: theme.fontSize.code,
      syntax: theme.colors.syntax,
    });
    // Monaco rejects anything else when it parses a theme.
    for (const value of Object.values(data.colors))
      expect(value).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
    for (const rule of data.rules)
      if (rule.foreground) expect(rule.foreground).toMatch(/^[0-9a-f]{6}$/);
  });
});
