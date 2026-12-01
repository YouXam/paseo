import { useEffect } from "react";
import { MONACO_VERSION } from "@/ide/monaco/version";
import type { Monaco } from "@/ide/monaco/types";

/** The slice of monaco-vim's API the editors use. */
interface VimAdapter {
  dispose(): void;
}

interface MonacoVim {
  initVimMode(editor: Monaco.editor.ICodeEditor, statusNode: HTMLElement): VimAdapter;
  VimMode: {
    Vim: {
      defineEx(
        name: string,
        prefix: string,
        run: (adapter: { editor: Monaco.editor.ICodeEditor }) => void,
      ): void;
    };
  };
}

let loading: Promise<MonacoVim> | null = null;

/** What `:w` and `:x` save, per editor. */
const savers = new WeakMap<Monaco.editor.ICodeEditor, () => void>();

/**
 * Loads monaco-vim's UMD build, which `scripts/copy-monaco.mjs` puts beside Monaco. Loaded as a
 * plain script after Monaco, with `define.amd` already hidden, it reads the global `monaco`.
 * Through Metro it would bundle Monaco's ESM build instead.
 */
function loadMonacoVim(): Promise<MonacoVim> {
  loading ??= new Promise<MonacoVim>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL(`/monaco/${MONACO_VERSION}/monaco-vim.js`, window.location.href).href;
    script.addEventListener("load", () => {
      const vim = (window as unknown as { MonacoVim?: MonacoVim }).MonacoVim;
      if (!vim) {
        reject(new Error("Could not load Vim keybindings"));
        return;
      }
      vim.VimMode.Vim.defineEx("write", "w", ({ editor }) => savers.get(editor)?.());
      vim.VimMode.Vim.defineEx("xit", "x", ({ editor }) => savers.get(editor)?.());
      resolve(vim);
    });
    script.addEventListener("error", () => reject(new Error("Could not load Vim keybindings")));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

const STYLE_ID = "paseo-vim-status";

/** monaco-vim writes its mode and `:` command line into the node; size them like the status bar. */
function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.paseo-vim-status { font-family: var(--paseo-mono, monospace); white-space: nowrap; overflow: hidden; min-width: 0; }
.paseo-vim-status input { font: inherit; color: inherit; background: transparent; border: none; outline: none; padding: 0; width: 24em; }
.paseo-vim-status .vim-notification { margin-left: 8px; opacity: 0.8; }
.paseo-vim-status span[style*="float: right"] { float: none !important; margin-left: 8px; opacity: 0.7; }
`;
  document.head.appendChild(style);
}

/**
 * Vim keybindings on `editor` while `enabled`; monaco-vim shows the mode (`--INSERT--`) and the
 * `:` command line in `statusNode`. `:w` saves through `save`.
 */
export function useVimMode(input: {
  editor: Monaco.editor.ICodeEditor | null;
  enabled: boolean;
  statusNode: HTMLElement | null;
  save: () => void;
}): void {
  const { editor, enabled, statusNode, save } = input;

  useEffect(() => {
    if (!editor) return;
    savers.set(editor, save);
    return () => {
      if (savers.get(editor) === save) savers.delete(editor);
    };
  }, [editor, save]);

  useEffect(() => {
    if (!editor || !enabled || !statusNode) return;
    let adapter: VimAdapter | null = null;
    let active = true;
    injectStyles();
    void loadMonacoVim().then((vim) => {
      if (!active) return;
      adapter = vim.initVimMode(editor, statusNode);
      return undefined;
    });
    return () => {
      active = false;
      adapter?.dispose();
      statusNode.replaceChildren();
    };
  }, [editor, enabled, statusNode]);
}
