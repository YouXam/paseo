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

/** The classes and functions enclosing `offset`, outermost first, like VS Code's breadcrumbs. */
export function enclosingSymbols(code: string, filename: string, offset: number): OutlineSymbol[] {
  const tree = parse(code, filename);
  if (!tree) return [];
  const symbols: OutlineSymbol[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    const kind = kindOf(node);
    if (!kind) continue;
    let name: SyntaxNode | null = null;
    for (let child = node.firstChild; child && !name; child = child.nextSibling) {
      if (NAME.has(child.name)) name = child;
    }
    if (!name) continue;
    symbols.unshift({ name: code.slice(name.from, name.to), kind, line: lineOf(code, name.from) });
  }
  return symbols;
}
