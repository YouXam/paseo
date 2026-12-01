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

export type IdeFormatResult =
  | { status: "formatted"; content: string; tool: string }
  | { status: "unavailable"; reason: string }
  | { status: "failed"; message: string };

/** One-based lines; columns count characters. */
export interface IdePosition {
  line: number;
  column: number;
}

export interface IdeLintDiagnostic {
  code: string | null;
  message: string;
  start: IdePosition;
  end: IdePosition;
  url: string | null;
  fix: {
    message: string | null;
    applicability: string;
    edits: { content: string; start: IdePosition; end: IdePosition }[];
  } | null;
}

export type IdeLintResult =
  | { status: "linted"; tool: string; diagnostics: IdeLintDiagnostic[] }
  | { status: "unavailable"; reason: string }
  | { status: "failed"; message: string };

export interface IdeProblem {
  path: string;
  severity: "error" | "warning" | "info";
  message: string;
  source: string;
  code: string | null;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export type IdeProblemsResult =
  | { status: "running"; startedAt: number }
  | {
      status: "done";
      root: string;
      checkedAt: number;
      problems: IdeProblem[];
      tools: { name: string; ran: boolean; note: string | null }[];
      truncated: boolean;
    };

export interface IdeSearchQuery {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  include: string;
  exclude: string;
  useIgnoreFiles: boolean;
}

export interface IdeSearchMatch {
  line: number;
  preview: string;
  previewStart: number;
  previewEnd: number;
  column: number;
  length: number;
}

export type IdeSearchResult =
  | {
      status: "done";
      root: string;
      files: { path: string; matches: IdeSearchMatch[] }[];
      matchCount: number;
      truncated: boolean;
    }
  | { status: "invalid"; message: string }
  | { status: "unavailable"; reason: string };

export interface IdeGitStatusEntry {
  path: string;
  oldPath: string | null;
  status: "M" | "A" | "D" | "R" | "U" | "C" | "T";
}

export interface IdeGitStatus {
  root: string;
  /** Absent from plugins before HEAD was reported. */
  head?: string | null;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: IdeGitStatusEntry[];
  unstaged: IdeGitStatusEntry[];
  conflicts: IdeGitStatusEntry[];
}

export interface IdeGitCommit {
  sha: string;
  shortSha: string;
  author: string;
  email: string;
  time: number;
  subject: string;
  parents: string[];
  path: string | null;
  change: string | null;
}

export type IdeGitBlame =
  | {
      status: "blamed";
      commits: { sha: string; author: string; time: number; subject: string }[];
      lines: number[];
    }
  | { status: "untracked" };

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
  format(input: {
    cwd: string;
    path: string;
    content: string;
    action: "format" | "organize_imports";
  }): Promise<IdeFormatResult>;
  lint(input: { cwd: string; path: string; content: string }): Promise<IdeLintResult>;
  problems(input: { cwd: string; refresh: boolean }): Promise<IdeProblemsResult>;
  search(input: { cwd: string; search: IdeSearchQuery }): Promise<IdeSearchResult>;
  replace(input: {
    cwd: string;
    search: IdeSearchQuery;
    replacement: string;
    targets: { path: string; matches?: { line: number; column: number }[] }[];
  }): Promise<{ replaced: number; files: number; failures: string[] }>;
  gitStatus(input: { cwd: string }): Promise<IdeGitStatus>;
  gitStage(input: { cwd: string; paths: string[]; stage: boolean }): Promise<{ ok: true }>;
  gitLog(input: {
    cwd: string;
    path: string | null;
    skip: number;
    limit: number;
  }): Promise<{ commits: IdeGitCommit[]; hasMore: boolean }>;
  gitBlame(input: { cwd: string; path: string; content: string | null }): Promise<IdeGitBlame>;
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
    format: (input) => invoke("ide.python.format", input) as Promise<IdeFormatResult>,
    lint: (input) => invoke("ide.python.lint", input) as Promise<IdeLintResult>,
    problems: (input) => invoke("ide.problems", input) as Promise<IdeProblemsResult>,
    search: (input) => invoke("ide.search", input) as Promise<IdeSearchResult>,
    replace: (input) =>
      invoke("ide.replace", input) as Promise<{
        replaced: number;
        files: number;
        failures: string[];
      }>,
    gitStatus: (input) => invoke("ide.git.status", input) as Promise<IdeGitStatus>,
    gitStage: (input) => invoke("ide.git.stage", input) as Promise<{ ok: true }>,
    gitLog: (input) =>
      invoke("ide.git.log", input) as Promise<{ commits: IdeGitCommit[]; hasMore: boolean }>,
    gitBlame: (input) => invoke("ide.git.blame", input) as Promise<IdeGitBlame>,
  };
}

/** The host's `paseo-ide` plugin, or null when it is not installed there. */
export function useIdePlugin(serverId: string): IdePlugin | null {
  const installed = useInstalledPlugin(serverId, IDE_PLUGIN_ID);
  const invoke = installed?.invoke;
  return useMemo(() => (invoke ? createIdePlugin(invoke) : null), [invoke]);
}
