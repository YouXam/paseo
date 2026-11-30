import type { Monaco, MonacoApi } from "./types";

/** Paths Monaco's language registry does not know by extension. */
const LANGUAGE_BY_NAME: Record<string, string> = {
  Dockerfile: "dockerfile",
  Makefile: "makefile",
  "CMakeLists.txt": "cmake",
};

export function languageForPath(monaco: MonacoApi, path: string): string {
  const name = path.split("/").pop() ?? path;
  if (LANGUAGE_BY_NAME[name]) return LANGUAGE_BY_NAME[name]!;
  const lower = name.toLowerCase();
  for (const language of monaco.languages.getLanguages()) {
    if (language.filenames?.some((filename) => filename.toLowerCase() === lower))
      return language.id;
    if (language.extensions?.some((extension) => lower.endsWith(extension.toLowerCase())))
      return language.id;
  }
  return "plaintext";
}

interface Entry {
  model: Monaco.editor.ITextModel;
  references: number;
}

const entries = new Map<string, Entry>();

/**
 * Shares one model per URI: Monaco allows only one, and two tabs can show the same file. The last
 * release disposes it. `content` seeds a new model and is ignored for an existing one.
 */
export function acquireModel(
  monaco: MonacoApi,
  uri: Monaco.Uri,
  content: string,
  language: string,
): { model: Monaco.editor.ITextModel; release(): void } {
  const key = uri.toString();
  let entry = entries.get(key);
  if (!entry || entry.model.isDisposed()) {
    const existing = monaco.editor.getModel(uri);
    entry = {
      model: existing ?? monaco.editor.createModel(content, language, uri),
      references: 0,
    };
    entries.set(key, entry);
  }
  entry.references += 1;
  const current = entry;
  let released = false;
  return {
    model: current.model,
    release() {
      if (released) return;
      released = true;
      current.references -= 1;
      if (current.references > 0) return;
      if (entries.get(key) === current) entries.delete(key);
      current.model.dispose();
    },
  };
}

/**
 * Replaces a model's text with one undoable edit over only the part that differs, so a change made
 * on disk (an agent's edit) keeps the cursor, the scroll position and the undo history.
 */
export function setModelText(model: Monaco.editor.ITextModel, text: string): void {
  const current = model.getValue();
  if (current === text) return;
  let start = 0;
  const shorter = Math.min(current.length, text.length);
  while (start < shorter && current.charCodeAt(start) === text.charCodeAt(start)) start += 1;
  let end = 0;
  while (
    end < shorter - start &&
    current.charCodeAt(current.length - 1 - end) === text.charCodeAt(text.length - 1 - end)
  )
    end += 1;
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(current.length - end);
  model.pushEditOperations(
    [],
    [
      {
        range: {
          startLineNumber: from.lineNumber,
          startColumn: from.column,
          endLineNumber: to.lineNumber,
          endColumn: to.column,
        },
        text: text.slice(start, text.length - end),
      },
    ],
    () => null,
  );
}
