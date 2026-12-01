import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import type { IdeGitBlame, IdePlugin } from "@/ide/plugin";

const BLAME_DELAY_MS = 800;
const STYLE_ID = "paseo-blame";
const COMMIT_SCHEME = "paseo-commit";

/** Current-line blame, like GitLens; one switch for every editor. */
export const useLineBlameEnabled = create<{ enabled: boolean; toggle(): void }>((set) => ({
  enabled: true,
  toggle: () => set((state) => ({ enabled: !state.enabled })),
}));

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.monaco-editor .paseo-blame { color: var(--vscode-editorCodeLens-foreground, #999999); font-style: italic; opacity: 0.75; margin-left: 3em; }
`;
  document.head.appendChild(style);
}

/** Commits open through whichever editor last showed one; Monaco's link opener is global. */
let openCommit: ((sha: string) => void) | null = null;
const openerRegistered = new WeakSet<object>();

function registerCommitOpener(monaco: MonacoApi): void {
  if (openerRegistered.has(monaco)) return;
  openerRegistered.add(monaco);
  monaco.editor.registerLinkOpener({
    open(resource) {
      if (resource.scheme !== COMMIT_SCHEME) return false;
      openCommit?.(resource.path.replace(/^\//, ""));
      return true;
    },
  });
}

export interface BlameLabels {
  you: string;
  uncommitted: string;
  openCommit: string;
}

function relativeTime(seconds: number, language: string): string {
  const format = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const elapsed = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(elapsed) >= size) return format.format(Math.round(elapsed / size), unit);
  }
  return format.format(0, "minute");
}

function decorationFor(
  blame: Extract<IdeGitBlame, { status: "blamed" }>,
  line: number,
  input: { labels: BlameLabels; language: string; maxColumn: number },
): Monaco.editor.IModelDeltaDecoration | null {
  const index = blame.lines[line - 1];
  if (index === undefined) return null;
  const commit = index >= 0 ? blame.commits[index] : null;
  const text = commit
    ? `${commit.author}, ${relativeTime(commit.time, input.language)} • ${commit.subject}`
    : `${input.labels.you} • ${input.labels.uncommitted}`;
  return {
    range: {
      startLineNumber: line,
      startColumn: input.maxColumn,
      endLineNumber: line,
      endColumn: input.maxColumn,
    },
    options: {
      after: { content: text, inlineClassName: "paseo-blame" },
      hoverMessage: commit
        ? {
            value: `**${commit.author}**, ${new Date(commit.time * 1000).toLocaleString(input.language)}\n\n${commit.subject}\n\n[${commit.sha.slice(0, 8)} · ${input.labels.openCommit}](${COMMIT_SCHEME}:/${commit.sha})`,
            isTrusted: true,
          }
        : undefined,
      showIfCollapsed: true,
    },
  };
}

/**
 * GitLens' current-line blame on a working-tree file: who last changed the cursor's line, when,
 * and in which commit, after the line's end. The blame reads the editor's text, so unsaved edits
 * line up; while an edit is newer than the blame, nothing shows.
 */
export function useLineBlame(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.ICodeEditor | null;
  model: Monaco.editor.ITextModel | null;
  plugin: IdePlugin | null;
  cwd: string;
  /** Absolute, or relative to the repository root. */
  path: string;
  enabled: boolean;
  language: string;
  labels: BlameLabels;
  onOpenCommit(sha: string): void;
}): void {
  const { monaco, editor, model, plugin, cwd, path, language } = input;
  const globallyEnabled = useLineBlameEnabled((state) => state.enabled);
  const enabled = input.enabled && globallyEnabled;
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    if (!monaco || !editor || !model || !plugin || !enabled || model.isDisposed()) return;
    injectStyles();
    registerCommitOpener(monaco);
    const collection = editor.createDecorationsCollection([]);
    let blame: { version: number; result: Extract<IdeGitBlame, { status: "blamed" }> } | null =
      null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const show = () => {
      const position = editor.getPosition();
      if (
        !blame ||
        !position ||
        editor.getModel() !== model ||
        model.getVersionId() !== blame.version
      ) {
        collection.clear();
        return;
      }
      const decoration = decorationFor(blame.result, position.lineNumber, {
        labels: latest.current.labels,
        language,
        maxColumn: model.getLineMaxColumn(position.lineNumber),
      });
      collection.set(decoration ? [decoration] : []);
    };
    const fetchBlame = () => {
      timer = null;
      const version = model.getVersionId();
      void plugin
        .gitBlame({ cwd, path, content: model.getValue() })
        .then((result) => {
          if (disposed || model.isDisposed()) return;
          blame = result.status === "blamed" ? { version, result } : null;
          show();
          return undefined;
        })
        .catch(() => undefined);
    };
    fetchBlame();
    const listeners = [
      editor.onDidChangeCursorPosition(show),
      editor.onDidFocusEditorText(() => {
        openCommit = (sha) => latest.current.onOpenCommit(sha);
      }),
      model.onDidChangeContent(() => {
        collection.clear();
        if (timer) clearTimeout(timer);
        timer = setTimeout(fetchBlame, BLAME_DELAY_MS);
      }),
    ];
    openCommit = (sha) => latest.current.onOpenCommit(sha);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      for (const listener of listeners) listener.dispose();
      collection.clear();
    };
  }, [cwd, editor, enabled, language, model, monaco, path, plugin]);
}
