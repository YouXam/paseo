import { describe, expect, it } from "vitest";
import { formatSelectionForChat } from "./chat-format";
import { buildReviewTargets, inlineAnchorForOldLine } from "./review-targets";

describe("editor diff review", () => {
  it("offers comments on removed lines (old side) and on added and context lines (new side)", () => {
    const targets = buildReviewTargets({
      path: "a.py",
      isNew: false,
      isDeleted: false,
      additions: 1,
      deletions: 1,
      hunks: [
        {
          oldStart: 10,
          oldCount: 2,
          newStart: 10,
          newCount: 2,
          lines: [
            { type: "header", content: "@@ -10,2 +10,2 @@" },
            { type: "context", content: "a" },
            { type: "remove", content: "b" },
            { type: "add", content: "c" },
          ],
        },
      ],
    });
    expect([...targets.old.keys()]).toEqual([11]);
    expect([...targets.new.keys()]).toEqual([10, 11]);
    expect(targets.new.get(10)).toMatchObject({ side: "new", lineNumber: 10, filePath: "a.py" });
  });

  it("anchors an old-side thread in the inline view", () => {
    const changes = [
      // Lines 3-4 replaced by 3-5, line 9 deleted (after modified line 9), nothing else.
      {
        originalStartLineNumber: 3,
        originalEndLineNumber: 4,
        modifiedStartLineNumber: 3,
        modifiedEndLineNumber: 5,
      },
      {
        originalStartLineNumber: 9,
        originalEndLineNumber: 9,
        modifiedStartLineNumber: 9,
        modifiedEndLineNumber: 0,
      },
    ] as never;
    expect(inlineAnchorForOldLine(4, changes)).toBe(2);
    expect(inlineAnchorForOldLine(9, changes)).toBe(9);
    // An unchanged old line after the first change is one further down on the new side.
    expect(inlineAnchorForOldLine(6, changes)).toBe(7);
  });

  it("formats selected lines for the chat, marking changed ones", () => {
    const { title, text } = formatSelectionForChat({
      path: "pkg/a.py",
      sideLabel: "after",
      language: "python",
      side: "new",
      startLine: 3,
      endLine: 4,
      lines: ["x = 1", "y = 2"],
      isChanged: (line) => line === 4,
    });
    expect(title).toBe("a.py:3-4");
    expect(text).toBe("pkg/a.py, lines 3-4 (after)\n```diff\n x = 1\n+y = 2\n```");
  });
});
