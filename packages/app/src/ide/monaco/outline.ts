import type { SyntaxNode, Tree } from "@lezer/common";
import { getParserForFile } from "@getpaseo/highlight";

export type OutlineKind = "class" | "function" | "module";

export interface OutlineSymbol {
  name: string;
  kind: OutlineKind;
  /** 1-based line of the symbol's name, for going to it. */
  line: number;
}

/** Nodes that VS Code's breadcrumbs show, across the Lezer grammars Paseo ships. */
const CONTAINER =
  /^(Class|Struct|Impl|Trait|Interface|Enum|Object|Type)(Definition|Declaration|Decl|Item|Spec)$/;
const FUNCTION = /^(Function|Method|Arrow)(Definition|Declaration|Decl|Item)$/;
const MODULE = /^(Module|Mod|Namespace)(Definition|Declaration|Decl|Item)$/;
const NAME = new Set([
  "VariableName",
  "VariableDefinition",
  "PropertyDefinition",
  "PropertyName",
  "TypeName",
  "TypeDefinition",
  "TypeIdentifier",
  "Identifier",
  "BoundIdentifier",
  "DefName",
  "FieldIdentifier",
  "Name",
]);

function kindOf(node: SyntaxNode): OutlineKind | null {
  if (CONTAINER.test(node.name)) return "class";
  if (FUNCTION.test(node.name)) return "function";
  if (MODULE.test(node.name)) return "module";
  return null;
}

let cache: { code: string; filename: string; tree: Tree } | null = null;

function parse(code: string, filename: string): Tree | null {
  if (cache && cache.code === code && cache.filename === filename) return cache.tree;
  const parser = getParserForFile(filename);
  if (!parser || code.length > 400_000) return null;
  const tree = parser.parse(code);
  cache = { code, filename, tree };
  return tree;
}

function lineOf(code: string, offset: number): number {
  let line = 1;
  for (
    let index = code.indexOf("\n");
    index >= 0 && index < offset;
    index = code.indexOf("\n", index + 1)
  )
    line += 1;
  return line;
}

export interface OutlineNode extends OutlineSymbol {
  /** 1-based column of the name. */
  column: number;
  /** 1-based lines the symbol spans. */
  startLine: number;
  endLine: number;
  children: OutlineNode[];
}

function nameOf(node: SyntaxNode): SyntaxNode | null {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (NAME.has(child.name)) return child;
  }
  return null;
}

/** Offsets of each line's start, for 1-based positions. */
function lineStarts(code: string): number[] {
  const starts = [0];
  for (let index = code.indexOf("\n"); index >= 0; index = code.indexOf("\n", index + 1))
    starts.push(index + 1);
  return starts;
}

function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (starts[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** Every class, function and module of the file, nested, like VS Code's Outline. */
export function documentOutline(code: string, filename: string): OutlineNode[] {
  const tree = parse(code, filename);
  if (!tree) return [];
  const starts = lineStarts(code);
  const roots: OutlineNode[] = [];
  const stack: { node: OutlineNode; to: number }[] = [];
  tree.iterate({
    enter: (ref) => {
      const kind = kindOf(ref.node);
      if (!kind) return;
      const name = nameOf(ref.node);
      if (!name) return;
      while (stack.length && stack[stack.length - 1]!.to <= ref.from) stack.pop();
      const line = lineAt(starts, name.from);
      const entry: OutlineNode = {
        name: code.slice(name.from, name.to),
        kind,
        line,
        column: name.from - starts[line - 1]! + 1,
        startLine: lineAt(starts, ref.from),
        endLine: lineAt(starts, Math.max(ref.from, ref.to - 1)),
        children: [],
      };
      (stack.length ? stack[stack.length - 1]!.node.children : roots).push(entry);
      stack.push({ node: entry, to: ref.to });
    },
  });
  return roots;
}

/** The classes and functions enclosing `offset`, outermost first, like VS Code's breadcrumbs. */
export function enclosingSymbols(code: string, filename: string, offset: number): OutlineSymbol[] {
  const tree = parse(code, filename);
  if (!tree) return [];
  const symbols: OutlineSymbol[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    const kind = kindOf(node);
    if (!kind) continue;
    const name = nameOf(node);
    if (!name) continue;
    symbols.unshift({ name: code.slice(name.from, name.to), kind, line: lineOf(code, name.from) });
  }
  return symbols;
}
