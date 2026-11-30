import type { Monaco } from "@/ide/monaco/types";
import type { DiffSide } from "./review-targets";

/** Which lines of the selection the diff changed, for a `diff` fence the agent can read. */
export function changedLines(
  side: DiffSide,
  changes: readonly Monaco.editor.ILineChange[],
): (line: number) => boolean {
  return (line) =>
    changes.some((change) => {
      const start =
        side === "new" ? change.modifiedStartLineNumber : change.originalStartLineNumber;
      const end = side === "new" ? change.modifiedEndLineNumber : change.originalEndLineNumber;
      return end !== 0 && line >= start && line <= end;
    });
}

/** Text for the agent: where the lines are, and the lines themselves, marked as in the diff. */
export function formatSelectionForChat(input: {
  path: string;
  sideLabel: string;
  language: string;
  side: DiffSide;
  startLine: number;
  endLine: number;
  lines: readonly string[];
  isChanged: (line: number) => boolean;
}): { title: string; text: string } {
  const range =
    input.startLine === input.endLine
      ? `${input.startLine}`
      : `${input.startLine}-${input.endLine}`;
  const name = input.path.split("/").pop() ?? input.path;
  const anyChanged = input.lines.some((_, index) => input.isChanged(input.startLine + index));
  const marker = input.side === "new" ? "+" : "-";
  const body = anyChanged
    ? input.lines
        .map((line, index) => `${input.isChanged(input.startLine + index) ? marker : " "}${line}`)
        .join("\n")
    : input.lines.join("\n");
  const fence = anyChanged ? "diff" : input.language;
  return {
    title: `${name}:${range}`,
    text: `${input.path}, lines ${range} (${input.sideLabel})\n\`\`\`${fence}\n${body}\n\`\`\``,
  };
}
