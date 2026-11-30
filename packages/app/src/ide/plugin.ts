import { useMemo } from "react";
import { useInstalledPlugin } from "@/plugins/registry";

/**
 * The `paseo-ide` plugin serves file versions from git and runs language servers. It is a plugin,
 * not a daemon RPC, so hosts get it without upgrading their daemon. These types mirror its
 * contracts (`paseo-ide/shared/contracts.ts`).
 */
export const IDE_PLUGIN_ID = "paseo-ide";

export type IdeComparison =
  | { kind: "working"; mode: "uncommitted" | "base" | "all"; baseRef: string | null }
  | { kind: "commit"; sha: string };

export type IdeFileSide =
  | { status: "text"; content: string }
  | { status: "missing" }
  | { status: "binary" }
  | { status: "too_large"; size: number };

export const WORKTREE = "WORKTREE";

export interface IdeDiffSides {
  root: string;
  oldRev: string | null;
  newRev: string;
  old: IdeFileSide;
  new: IdeFileSide | null;
}

export type IdeLspOpen =
  | {
      status: "started";
      sessionId: string;
      root: string;
      server: string;
      pythonPath: string | null;
    }
  | { status: "unavailable"; reason: string };

export interface IdeLspPoll {
  messages: unknown[];
  cursor: number;
  alive: boolean;
  exit: { code: number | null; stderr: string } | null;
}

export interface IdePlugin {
  diffSides(input: {
    cwd: string;
    path: string;
    oldPath: string | null;
    comparison: IdeComparison;
    includeWorktree: boolean;
  }): Promise<IdeDiffSides>;
  fileAtRev(input: { cwd: string; rev: string; path: string }): Promise<IdeFileSide>;
  lspOpen(input: { cwd: string; language: "python" }): Promise<IdeLspOpen>;
  lspSend(input: { sessionId: string; messages: unknown[] }): Promise<{ alive: boolean }>;
  lspPoll(input: { sessionId: string; cursor: number }): Promise<IdeLspPoll>;
  lspClose(input: { sessionId: string }): Promise<{ ok: true }>;
}

export function createIdePlugin(
  invoke: (method: string, input: unknown) => Promise<unknown>,
): IdePlugin {
  return {
    diffSides: (input) => invoke("ide.diff.sides", input) as Promise<IdeDiffSides>,
    fileAtRev: (input) => invoke("ide.file.at_rev", input) as Promise<IdeFileSide>,
    lspOpen: (input) => invoke("ide.lsp.open", input) as Promise<IdeLspOpen>,
    lspSend: (input) => invoke("ide.lsp.send", input) as Promise<{ alive: boolean }>,
    lspPoll: (input) => invoke("ide.lsp.poll", input) as Promise<IdeLspPoll>,
    lspClose: (input) => invoke("ide.lsp.close", input) as Promise<{ ok: true }>,
  };
}

/** The host's `paseo-ide` plugin, or null when it is not installed there. */
export function useIdePlugin(serverId: string): IdePlugin | null {
  const installed = useInstalledPlugin(serverId, IDE_PLUGIN_ID);
  const invoke = installed?.invoke;
  return useMemo(() => (invoke ? createIdePlugin(invoke) : null), [invoke]);
}
