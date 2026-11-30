import type { SyntaxNode, Tree } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { getParserForFile } from "@getpaseo/highlight";

/**
 * Semantic token types the editor colours, in legend order. Monaco's Monarch grammars only tell
 * keywords from identifiers; these come from Paseo's Lezer parsers, so functions, classes,
 * properties and control flow get VS Code's colours.
 */
export const SEMANTIC_TOKEN_TYPES = [
  "comment",
  "keyword",
  "control",
  "string",
  "number",
  "regexp",
  "escape",
  "constant",
  "function",
  "class",
  "namespace",
  "variable",
  "property",
  "decorator",
  "tag",
  "attribute",
  "heading",
] as const;
export type SemanticTokenType = (typeof SEMANTIC_TOKEN_TYPES)[number];

const TYPE_INDEX = new Map<string, number>(
  SEMANTIC_TOKEN_TYPES.map((type, index) => [type, index]),
);

/** Larger documents keep Monarch's colours; a full parse per edit would lag typing. */
export const MAX_SEMANTIC_SOURCE_LENGTH = 400_000;

// More specific tags win, so `function(variableName)` beats `variableName`.
const highlighter = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "comment" },
  {
    tag: [t.keyword, t.definitionKeyword, t.moduleKeyword, t.modifier, t.operatorKeyword, t.self],
    class: "keyword",
  },
  { tag: t.controlKeyword, class: "control" },
  { tag: [t.bool, t.null, t.atom], class: "keyword" },
  {
    tag: [t.string, t.special(t.string), t.docString, t.character, t.attributeValue],
    class: "string",
  },
  { tag: [t.number, t.integer, t.float], class: "number" },
  { tag: t.regexp, class: "regexp" },
  { tag: t.escape, class: "escape" },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], class: "constant" },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.macroName,
    ],
    class: "function",
  },
  {
    tag: [t.className, t.definition(t.className), t.typeName, t.standard(t.typeName)],
    class: "class",
  },
  { tag: t.namespace, class: "namespace" },
  {
    tag: [t.variableName, t.definition(t.variableName), t.local(t.variableName), t.labelName],
    class: "variable",
  },
  { tag: [t.special(t.variableName)], class: "variable" },
  { tag: [t.propertyName, t.definition(t.propertyName)], class: "property" },
  { tag: [t.meta, t.annotation], class: "decorator" },
  { tag: t.tagName, class: "tag" },
  { tag: t.attributeName, class: "attribute" },
  { tag: t.heading, class: "heading" },
]);

export interface SemanticToken {
  line: number;
  start: number;
  length: number;
  type: SemanticTokenType;
}

/** Built-in types Pylance colours as classes. */
const PYTHON_BUILTIN_CLASSES = new Set([
  "int",
  "float",
  "complex",
  "str",
  "bytes",
  "bytearray",
  "bool",
  "list",
  "dict",
  "set",
  "frozenset",
  "tuple",
  "object",
  "type",
  "range",
  "slice",
  "memoryview",
  "Exception",
  "BaseException",
]);

const CAP_WORDS = /^_?[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)*$/;
const ALL_CAPS = /^_?[A-Z][A-Z0-9_]+$/;

/**
 * What Pylance would know without a type checker: imported modules are namespaces, classes are
 * classes wherever they appear, ALL_CAPS names are constants and decorators are decorators.
 */
function pythonRefiner(tree: Tree, code: string) {
  const modules = new Set<string>();
  const classes = new Set<string>(PYTHON_BUILTIN_CLASSES);
  const decorators: [number, number][] = [];
  const text = (node: SyntaxNode) => code.slice(node.from, node.to);
  tree.iterate({
    enter(ref) {
      if (ref.name === "ImportStatement") {
        // Every name in `import a.b as c` is a module; in `from a.b import x`, those before `import`.
        let isFrom = false;
        let beforeImport = true;
        for (let child = ref.node.firstChild; child; child = child.nextSibling) {
          if (child.name === "from") isFrom = true;
          else if (child.name === "import") beforeImport = false;
          else if (child.name === "VariableName" && (!isFrom || beforeImport))
            modules.add(text(child));
        }
        return false;
      }
      if (ref.name === "ClassDefinition") {
        const name = ref.node.getChild("VariableName");
        if (name) classes.add(text(name));
      }
      if (ref.name === "Decorator") {
        decorators.push([ref.from, ref.to]);
        return false;
      }
      return undefined;
    },
  });
  return (from: number, to: number, type: SemanticTokenType): SemanticTokenType => {
    if (decorators.some(([start, end]) => from >= start && to <= end)) {
      return type === "variable" ||
        type === "function" ||
        type === "property" ||
        type === "decorator"
        ? "decorator"
        : type;
    }
    if (type !== "variable" && type !== "function") return type;
    const name = code.slice(from, to);
    if (modules.has(name)) return "namespace";
    if (classes.has(name) || CAP_WORDS.test(name)) return "class";
    if (type === "variable" && ALL_CAPS.test(name) && name.length > 1) return "constant";
    return type;
  };
}

function lineStarts(code: string): number[] {
  const starts = [0];
  for (let index = code.indexOf("\n"); index >= 0; index = code.indexOf("\n", index + 1)) {
    starts.push(index + 1);
  }
  return starts;
}

/** Semantic tokens for `code`, one per line segment, in document order; `[]` without a parser. */
export function computeSemanticTokens(code: string, filename: string): SemanticToken[] {
  if (code.length > MAX_SEMANTIC_SOURCE_LENGTH) return [];
  const parser = getParserForFile(filename);
  if (!parser) return [];
  const tree = parser.parse(code);
  const refine = /\.pyi?$/i.test(filename) ? pythonRefiner(tree, code) : null;
  const starts = lineStarts(code);
  const tokens: SemanticToken[] = [];
  let line = 0;
  highlightTree(tree, highlighter, (from, to, classes) => {
    const first = classes.split(" ")[0] as SemanticTokenType;
    if (!TYPE_INDEX.has(first)) return;
    const type = refine ? refine(from, to, first) : first;
    // Tokens arrive in order; split those spanning lines (docstrings, block comments).
    while (line + 1 < starts.length && starts[line + 1]! <= from) line += 1;
    let segmentStart = from;
    let segmentLine = line;
    while (segmentStart < to) {
      const lineEnd = segmentLine + 1 < starts.length ? starts[segmentLine + 1]! - 1 : code.length;
      const segmentEnd = Math.min(to, lineEnd);
      if (segmentEnd > segmentStart) {
        tokens.push({
          line: segmentLine,
          start: segmentStart - starts[segmentLine]!,
          length: segmentEnd - segmentStart,
          type,
        });
      }
      if (segmentEnd >= to) break;
      segmentLine += 1;
      segmentStart = starts[segmentLine] ?? to;
    }
  });
  return tokens;
}

/** The protocol's relative encoding Monaco reads: line delta, start delta, length, type, modifiers. */
export function encodeSemanticTokens(tokens: readonly SemanticToken[]): Uint32Array {
  const data = new Uint32Array(tokens.length * 5);
  let previousLine = 0;
  let previousStart = 0;
  tokens.forEach((token, index) => {
    const lineDelta = token.line - previousLine;
    data[index * 5] = lineDelta;
    data[index * 5 + 1] = lineDelta === 0 ? token.start - previousStart : token.start;
    data[index * 5 + 2] = token.length;
    data[index * 5 + 3] = TYPE_INDEX.get(token.type)!;
    data[index * 5 + 4] = 0;
    previousLine = token.line;
    previousStart = token.start;
  });
  return data;
}
