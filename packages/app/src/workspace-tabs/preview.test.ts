import { afterEach, describe, expect, it } from "vitest";
import {
  isPreviewTab,
  pinWorkspaceTab,
  recordPreviewOpen,
  resetPreviewTabs,
  setPreviewTab,
} from "./preview";

describe("preview tabs", () => {
  afterEach(resetPreviewTabs);

  it("marks and pins tabs per workspace", () => {
    setPreviewTab("ws", "file_a.py", true);
    expect(isPreviewTab("ws", "file_a.py")).toBe(true);
    expect(isPreviewTab("other", "file_a.py")).toBe(false);
    pinWorkspaceTab("ws", "file_a.py");
    expect(isPreviewTab("ws", "file_a.py")).toBe(false);
  });

  it("reads a quick second open of the same tab as a double-click", () => {
    expect(recordPreviewOpen("ws", "tab", 1_000)).toBe(false);
    expect(recordPreviewOpen("ws", "tab", 1_300)).toBe(true);
    // The pair is consumed; a third click starts over.
    expect(recordPreviewOpen("ws", "tab", 1_400)).toBe(false);
    expect(recordPreviewOpen("ws", "other", 1_500)).toBe(false);
    expect(recordPreviewOpen("ws", "tab", 1_600)).toBe(false);
    expect(recordPreviewOpen("ws", "tab", 2_400)).toBe(false);
  });
});
