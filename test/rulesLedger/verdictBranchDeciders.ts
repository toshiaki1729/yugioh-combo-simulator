import ts from 'typescript';
import { producerKey, sourcePath } from './verdictProgram.ts';

// 条件式に書かれた参照と、その参照が指す宣言だけを照合する。
export function readBranchDeciders(program: ts.Program, sites: ReadonlyMap<string, {
  key: string; role: string;
}>) {
  const checker = program.getTypeChecker();
  const indexed = new Map([...sites].map(([id, s]) => [s.key, { id, role: s.role }]));
  const byRow = new Map<string, string[]>();
  function referenced(node: ts.Node, found: Set<string>) {
    const row = indexed.get(producerKey(node.getSourceFile(), node));
    if (row?.role === 'decider') found.add(row.id);
    if (ts.isIdentifier(node)) {
      let symbol = checker.getSymbolAtLocation(node);
      if (symbol && (symbol.flags & ts.SymbolFlags.Alias)) symbol = checker.getAliasedSymbol(symbol);
      const decl = symbol?.valueDeclaration;
      if (decl) {
        const target = indexed.get(producerKey(decl.getSourceFile(), decl));
        if (target?.role === 'decider') found.add(target.id);
      }
    }
    ts.forEachChild(node, child => referenced(child, found));
  }
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile || !sourcePath(source.fileName).startsWith('src/')) continue;
    function visit(n: ts.Node) {
      const row = indexed.get(producerKey(source, n));
      if (row) {
        const found = new Set<string>();
        for (let part = n; part.parent && !ts.isFunctionLike(part.parent); part = part.parent) {
          const p = part.parent;
          if (ts.isIfStatement(p) && part !== p.expression) referenced(p.expression, found);
          if (ts.isConditionalExpression(p) && part !== p.condition) referenced(p.condition, found);
          if (ts.isCaseClause(p)) referenced(p.expression, found);
        }
        if (found.size) byRow.set(row.id, [...found].sort());
      }
      ts.forEachChild(n, visit);
    }
    visit(source);
  }
  return byRow;
}
