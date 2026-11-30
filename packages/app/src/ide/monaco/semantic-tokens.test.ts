import { describe, expect, it } from "vitest";
import { computeSemanticTokens, encodeSemanticTokens } from "./semantic-tokens";
import { enclosingSymbols } from "./outline";

const PYTHON = [
  '"""Shapes."""',
  "import math",
  "import numpy as np",
  "from dataclasses import dataclass",
  "LIMIT = 10",
  "",
  "@dataclass",
  "class Circle(Base):",
  "    radius: float",
  "",
  "    def area(self) -> float:",
  "        # the area",
  "        if self.radius > 0:",
  "            return math.pi * self.radius**2",
  "        return np.zeros(3)",
].join("\n");

function typesOf(code: string, filename: string): Record<string, string> {
  const lines = code.split("\n");
  const result: Record<string, string> = {};
  for (const token of computeSemanticTokens(code, filename)) {
    const text = lines[token.line]!.slice(token.start, token.start + token.length);
    result[`${token.line}:${text}`] = token.type;
  }
  return result;
}

describe("semantic tokens from Lezer", () => {
  it("colours Python like Pylance does", () => {
    const types = typesOf(PYTHON, "pkg/shapes.py");
    expect(types).toMatchObject({
      '0:"""Shapes."""': "string",
      "1:import": "keyword",
      "1:math": "namespace",
      "2:numpy": "namespace",
      "2:np": "namespace",
      "3:dataclasses": "namespace",
      "4:LIMIT": "constant",
      "6:dataclass": "decorator",
      "7:class": "keyword",
      "7:Circle": "class",
      "7:Base": "class",
      "8:float": "class",
      "10:def": "keyword",
      "10:area": "function",
      "11:# the area": "comment",
      "12:if": "control",
      "12:radius": "property",
      "13:return": "control",
      "13:math": "namespace",
      "14:zeros": "function",
    });
  });

  it("splits multi-line tokens per line and encodes them relatively", () => {
    const tokens = computeSemanticTokens('x = """a\nbc"""\n', "a.py");
    const strings = tokens.filter((token) => token.type === "string");
    expect(strings).toEqual([
      { line: 0, start: 4, length: 4, type: "string" },
      { line: 1, start: 0, length: 5, type: "string" },
    ]);
    const data = encodeSemanticTokens(tokens);
    expect(data.length).toBe(tokens.length * 5);
    // The second string token starts a new line, so its start is absolute.
    const index = tokens.indexOf(strings[1]!);
    expect(Array.from(data.slice(index * 5, index * 5 + 3))).toEqual([1, 0, 5]);
  });

  it("leaves files without a parser to Monaco", () => {
    expect(computeSemanticTokens("anything", "notes.unknownext")).toEqual([]);
  });

  it("finds the classes and functions around a position", () => {
    const offset = PYTHON.indexOf("math.pi");
    expect(enclosingSymbols(PYTHON, "a.py", offset)).toEqual([
      { name: "Circle", kind: "class", line: 8 },
      { name: "area", kind: "function", line: 11 },
    ]);
  });
});
