import {
  computeSemanticTokens,
  encodeSemanticTokens,
  SEMANTIC_TOKEN_TYPES,
} from "./semantic-tokens";
import type { MonacoApi } from "./types";

const registered = new WeakSet<object>();

/**
 * Colours every model from Paseo's Lezer parsers, chosen by file extension, as semantic tokens
 * over Monaco's Monarch colours. Models of languages without a parser keep Monarch's.
 */
export function registerSemanticHighlighting(monaco: MonacoApi): void {
  if (registered.has(monaco)) return;
  registered.add(monaco);
  const legend = { tokenTypes: [...SEMANTIC_TOKEN_TYPES], tokenModifiers: [] };
  monaco.languages.registerDocumentSemanticTokensProvider("*", {
    getLegend: () => legend,
    provideDocumentSemanticTokens(model) {
      const text = model.getValue(monaco.editor.EndOfLinePreference.LF);
      const tokens = computeSemanticTokens(text, model.uri.path);
      return tokens.length ? { data: encodeSemanticTokens(tokens) } : null;
    },
    releaseDocumentSemanticTokens() {},
  });
}
