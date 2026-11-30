import { randomUUID } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentPromptContentBlock } from "./agent-sdk-types.js";
import { renderPromptAttachmentAsText } from "./prompt-attachments.js";

/** What a provider accepts besides text; everything else reaches it as text. */
export interface PromptContentSupport {
  images: boolean;
  /** Structured attachments (reviews, issues, uploaded files). */
  attachments: boolean;
}

/** Saved images live as long as the daemon's temp directory; agents read them after the turn starts. */
const IMAGE_DIRECTORY = path.join(os.tmpdir(), "paseo-prompt-images");

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/heic": "heic",
};

async function saveImage(block: { data: string; mimeType: string }): Promise<string> {
  await mkdir(IMAGE_DIRECTORY, { recursive: true, mode: 0o700 });
  await chmod(IMAGE_DIRECTORY, 0o700);
  const extension = IMAGE_EXTENSIONS[block.mimeType.toLowerCase()] ?? "bin";
  const file = path.join(IMAGE_DIRECTORY, `${randomUUID()}.${extension}`);
  await writeFile(file, Buffer.from(block.data, "base64"), { flag: "wx", mode: 0o600 });
  return file;
}

/**
 * Rewrites prompt content a provider cannot take natively into text it can: attachments into
 * their text rendering, images into a saved file the agent can open by path. Content it accepts
 * passes through unchanged, so nothing the user attached is lost or refused.
 */
export async function adaptPromptContent(
  blocks: readonly AgentPromptContentBlock[],
  support: PromptContentSupport,
): Promise<AgentPromptContentBlock[]> {
  const adapted: AgentPromptContentBlock[] = [];
  for (const block of blocks) {
    if (isImage(block)) {
      adapted.push(support.images ? block : { type: "text", text: await imageAsText(block) });
    } else if (isPlainText(block) || support.attachments) {
      adapted.push(block);
    } else {
      adapted.push({ type: "text", text: renderPromptAttachmentAsText(block) });
    }
  }
  return adapted;
}

interface ImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

interface PlainTextBlock {
  type: "text";
  text: string;
}

function isImage(block: AgentPromptContentBlock): block is ImageBlock {
  return block.type === "image";
}

/** A text block the user typed, as opposed to a text attachment (which carries a MIME type). */
function isPlainText(block: AgentPromptContentBlock): block is PlainTextBlock {
  return block.type === "text" && !("mimeType" in block);
}

async function imageAsText(block: ImageBlock): Promise<string> {
  const file = await saveImage(block);
  return `Attached image (${block.mimeType}), saved at: ${file}\nOpen that file to see it.`;
}
