import ts from 'typescript';
import { isBody, type SourceIndex } from './verdictFlow.ts';
import { addEdge, type Edges } from './verdictRelations.ts';

// 関数を使う側の識別子・値から、その参照が実行される位置を求める。
export function readReferenceCalls(index: SourceIndex) {
  const byUse: Edges = new Map();
  const { checker } = index;
  function follow(value: ts.Node, at: ts.Node) {
    const pending = new Set([value]);
    for (const n of pending) {
      if (isBody(n)) { addEdge(byUse, at, n); continue; }
      if (ts.isParameter(n)) for (const arg of index.inputs.get(n) ?? []) pending.add(arg);
      if (ts.isConditionalExpression(n)) { pending.add(n.whenTrue); pending.add(n.whenFalse); }
      else if ('initializer' in n && n.initializer) pending.add(n.initializer as ts.Node);
      else if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) pending.add(n.expression);
      else if (ts.isCallExpression(n)) {
        const factory = checker.getResolvedSignature(n)?.declaration;
        if (factory) for (const result of index.outputs.get(factory) ?? []) pending.add(result);
      } else if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) {
        const decl = index.declaration(n);
        if (decl) pending.add(decl);
      }
    }
  }
  for (const ref of index.nodes) {
    const use = ref.parent;
    if (!use || !ts.isExpression(ref)) continue;
    if (ts.isCallLikeExpression(use) && (('expression' in use && use.expression === ref)
      || ('tag' in use && use.tag === ref))) {
      const signature = checker.getResolvedSignature(use)?.declaration;
      if (signature && isBody(signature)) addEdge(byUse, use, signature);
      else follow(ref, use);
      if (signature && ts.isCallExpression(use) && signature.getSourceFile().isDeclarationFile) {
        const type = signature.parent;
        if (ts.isInterfaceDeclaration(type) && /^(Readonly)?(Array|Map|Set)$|^ArrayConstructor$/u.test(type.name.text)) {
          for (const [i, formal] of signature.parameters.entries()) {
            const arg = use.arguments[i];
            if (arg && checker.getNonNullableType(checker.getTypeAtLocation(formal)).getCallSignatures().length) {
              follow(arg, use);
            }
          }
        }
      }
    }
    if ((ts.isPropertyAccessExpression(use) && ref === use.name)
      || (ts.isElementAccessExpression(use) && ref === use.argumentExpression)) {
      const key = ts.isPropertyAccessExpression(use) ? use.name.text : checker.getTypeAtLocation(ref);
      const name = typeof key === 'string' ? key : key.isStringLiteral() ? key.value : undefined;
      const symbol = name && checker.getTypeAtLocation(use.expression).getProperty(name);
      if (symbol) for (const decl of symbol.declarations ?? []) {
        if (ts.isGetAccessorDeclaration(decl) && decl.body) addEdge(byUse, use, decl);
      }
    }
  }
  return byUse;
}
