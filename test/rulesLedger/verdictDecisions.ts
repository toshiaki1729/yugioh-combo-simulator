import ts from 'typescript';
import { guardExpressions, isBody, runtimeChildren, type Site, type SourceIndex } from './verdictFlow.ts';
import type { Relations } from './verdictRelations.ts';

export type Origins = Map<ts.Node, Site>;

// 式の値を求めるのに参照する定義。判定式の探索と独立の、コンパイラ上の依存関係。
export function valueDependencies(index: SourceIndex, relations: Relations) {
  const { checker, declaration, outputs } = index;
  const byCall = new Map<ts.Node, ts.Node[]>();
  for (const [target, uses] of relations.targets) for (const use of uses) {
    const list = byCall.get(use) ?? [];
    list.push(target);
    byCall.set(use, list);
  }
  return function inputs(node: ts.Node): ts.Node[] {
    if (isBody(node)) {
      return [...outputs.get(node) ?? []].flatMap(result => [result, ...guardExpressions(result)]);
    }
    if (ts.isParameter(node)) {
      const type = checker.getTypeAtLocation(node);
      // 盤面などの入力レコードは事実の境界。選択値を渡す引数は呼び出し側までさかのぼる。
      const scalar = (type.isUnion() ? type.types : [type]).every(t => !(t.flags & ts.TypeFlags.Object));
      return [...node.initializer ? [node.initializer] : [], ...scalar ? index.inputs.get(node) ?? [] : []];
    }
    if (ts.isBindingElement(node)) return [node.parent.parent];
    if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
      return [...node.initializer ? [node.initializer] : [],
        ...[...index.writes.get(node) ?? []].flatMap(value => [value, ...guardExpressions(value)])];
    }
    const targets = byCall.get(node);
    if (targets?.length) {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return targets;
      const signature = checker.getResolvedSignature(node)?.declaration;
      return [...targets, node.expression.expression,
        ...signature?.getSourceFile().isDeclarationFile ? node.arguments : []];
    }
    if (ts.isIdentifier(node)) {
      const target = declaration(node);
      if (target && (isBody(target) || ts.isBindingElement(target) || ts.isParameter(target)
        || ts.isVariableDeclaration(target) || ts.isPropertyAssignment(target)
        || ts.isPropertyDeclaration(target))) return [target];
      return [];
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
      const prop = declaration(key);
      return [node.expression, ...ts.isElementAccessExpression(node) ? [key] : [],
        ...prop && (ts.isPropertyAssignment(prop) || ts.isPropertyDeclaration(prop)) ? [prop] : []];
    }
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.flatMap((prop): ts.Node[] => {
        const key = prop.name && ts.isComputedPropertyName(prop.name) ? [prop.name.expression] : [];
        if (ts.isPropertyAssignment(prop) && !isBody(prop.initializer)) return [...key, prop.initializer];
        if (ts.isShorthandPropertyAssignment(prop)) return [...key, prop.name];
        if (ts.isSpreadAssignment(prop)) return [prop.expression];
        return key;
      });
    }
    return runtimeChildren(node);
  };
}
