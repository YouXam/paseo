import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { AgentPromptContentBlock } from "./agent-sdk-types.js";
import { adaptPromptContent } from "./prompt-content-fallback.js";

const PNG = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");

const review: AgentPromptContentBlock = {
  type: "review",
  mimeType: "application/paseo-review",
  cwd: "/repo",
  mode: "uncommitted",
  comments: [
    {
      filePath: "a.py",
      side: "new",
      lineNumber: 3,
      body: "Use a generator",
      context: {
        hunkHeader: "@@ -1,3 +1,3 @@",
        targetLine: { oldLineNumber: null, newLineNumber: 3, type: "add", content: "x = 1" },
        lines: [{ oldLineNumber: null, newLineNumber: 3, type: "add", content: "x = 1" }],
      },
    },
  ],
};

const upload: AgentPromptContentBlock = {
  type: "uploaded_file",
  mimeType: "application/pdf",
  id: "u1",
  fileName: "spec.pdf",
  size: 10,
  path: "/tmp/uploads/spec.pdf",
};

describe("prompt content for providers that read text only", () => {
  it("keeps what the provider supports", async () => {
    const blocks: AgentPromptContentBlock[] = [
      { type: "text", text: "hi" },
      { type: "image", data: PNG, mimeType: "image/png" },
      review,
    ];
    expect(await adaptPromptContent(blocks, { images: true, attachments: true })).toEqual(blocks);
  });

  it("renders attachments as text, with paths for uploaded files", async () => {
    const adapted = await adaptPromptContent([{ type: "text", text: "hi" }, review, upload], {
      images: true,
      attachments: false,
    });
    expect(adapted.every((block) => block.type === "text" && !("mimeType" in block))).toBe(true);
    const text = adapted.map((block) => ("text" in block ? block.text : "")).join("\n");
    expect(text).toContain("Use a generator");
    expect(text).toContain("a.py:new:3");
    expect(text).toContain("Path: /tmp/uploads/spec.pdf");
  });

  it("saves images to a file the agent can open, and says where", async () => {
    const [block] = await adaptPromptContent(
      [{ type: "image", data: PNG, mimeType: "image/png" }],
      {
        images: false,
        attachments: false,
      },
    );
    expect(block?.type).toBe("text");
    const file = /saved at: (\S+)/.exec((block as { text: string }).text)?.[1];
    expect(file).toMatch(/\.png$/);
    expect((await readFile(file!)).toString("base64")).toBe(PNG);
  });
});
