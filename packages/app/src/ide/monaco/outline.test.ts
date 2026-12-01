import { describe, expect, it } from "vitest";
import { documentOutline, type OutlineNode } from "./outline";

function summarize(node: OutlineNode) {
  return {
    name: node.name,
    kind: node.kind,
    line: node.line,
    column: node.column,
    span: [node.startLine, node.endLine],
    children: node.children.map((child) => `${child.name}@${child.line}`),
  };
}

describe("documentOutline", () => {
  it("nests methods under their class with name positions and spans", () => {
    const code = [
      "import os",
      "",
      "class Shape:",
      "    def area(self):",
      "        return 0",
      "",
      "    def perimeter(self):",
      "        return 0",
      "",
      "def describe(shape):",
      "    return str(shape)",
      "",
    ].join("\n");
    const outline = documentOutline(code, "shapes.py");
    expect(outline.map(summarize)).toEqual([
      {
        name: "Shape",
        kind: "class",
        line: 3,
        column: 7,
        span: [3, 8],
        children: ["area@4", "perimeter@7"],
      },
      { name: "describe", kind: "function", line: 10, column: 5, span: [10, 11], children: [] },
    ]);
  });

  it("returns nothing for a language without a parser", () => {
    expect(documentOutline("hello", "notes.unknownext")).toEqual([]);
  });
});
