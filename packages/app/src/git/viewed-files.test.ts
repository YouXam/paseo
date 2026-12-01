import { describe, expect, it } from "vitest";
import type { ParsedDiffFile } from "@getpaseo/protocol/messages";
import {
  deriveViewedState,
  diffFingerprint,
  pruneViewedMarks,
  viewedCollapseChanges,
} from "./viewed-files";

function file(path: string, lines: [string, string][], newStart = 1): ParsedDiffFile {
  return {
    path,
    isNew: false,
    isDeleted: false,
    additions: lines.filter(([type]) => type === "add").length,
    deletions: lines.filter(([type]) => type === "remove").length,
    hunks: [
      {
        oldStart: newStart,
        oldCount: lines.length,
        newStart,
        newCount: lines.length,
        lines: [
          { type: "header", content: `@@ -${newStart} +${newStart} @@` },
          ...lines.map(([type, content]) => ({
            type: type as "add" | "remove" | "context",
            content,
          })),
        ],
      },
    ],
  };
}

const prints = (files: ParsedDiffFile[]) =>
  new Map(files.map((entry) => [entry.path, diffFingerprint(entry)]));

describe("viewed files", () => {
  const a = file("a.py", [
    ["context", "def f():"],
    ["remove", "    return 1"],
    ["add", "    return 2"],
  ]);

  it("keeps a file viewed while its diff is the one marked", () => {
    const marks = { "a.py": diffFingerprint(a) };
    const state = deriveViewedState([a], marks, prints([a]));
    expect([...state.viewed]).toEqual(["a.py"]);
    expect(state.changed.size).toBe(0);
  });

  it("reports a file changed since viewed when its diff differs", () => {
    const marks = { "a.py": diffFingerprint(a) };
    const edited = file("a.py", [
      ["context", "def f():"],
      ["remove", "    return 1"],
      ["add", "    return 3"],
    ]);
    const state = deriveViewedState([edited], marks, prints([edited]));
    expect(state.viewed.size).toBe(0);
    expect([...state.changed]).toEqual(["a.py"]);
  });

  it("ignores hunk positions, so an edit elsewhere that only moves the hunk keeps it viewed", () => {
    const moved = file(
      "a.py",
      [
        ["context", "def f():"],
        ["remove", "    return 1"],
        ["add", "    return 2"],
      ],
      40,
    );
    expect(diffFingerprint(moved)).toBe(diffFingerprint(a));
  });

  it("tells a rename and a new file apart from the same text", () => {
    expect(diffFingerprint({ ...a, oldPath: "old.py" })).not.toBe(diffFingerprint(a));
    expect(diffFingerprint({ ...a, isNew: true })).not.toBe(diffFingerprint(a));
  });

  it("drops the marks of files no longer in the diff", () => {
    const marks = { "a.py": "x", "gone.py": "y" };
    expect(pruneViewedMarks(marks, [a])).toEqual({ "a.py": "x" });
    expect(pruneViewedMarks({ "a.py": "x" }, [a])).toBeNull();
    expect(pruneViewedMarks(undefined, [a])).toBeNull();
  });

  describe("folding in the Changes view", () => {
    const snapshot = (viewed: string[], changed: string[] = []) => ({
      viewed: new Set(viewed),
      changed: new Set(changed),
    });

    it("collapses every viewed file and expands every changed one when the view opens", () => {
      const result = viewedCollapseChanges(null, snapshot(["a"], ["b"]));
      expect([...result.collapse]).toEqual(["a"]);
      expect([...result.expand]).toEqual(["b"]);
    });

    it("collapses a newly viewed file and leaves the others alone", () => {
      const result = viewedCollapseChanges(snapshot(["a"]), snapshot(["a", "b"]));
      expect([...result.collapse]).toEqual(["b"]);
      expect(result.expand.size).toBe(0);
    });

    it("expands a file that changed since viewed, or was unmarked", () => {
      const changed = viewedCollapseChanges(snapshot(["a", "b"]), snapshot(["b"], ["a"]));
      expect([...changed.expand]).toEqual(["a"]);
      const unmarked = viewedCollapseChanges(snapshot(["a"]), snapshot([]));
      expect([...unmarked.expand]).toEqual(["a"]);
    });
  });
});
