import { createHash } from 'node:crypto';
import ts from 'typescript';
import { isBody, type Site, type SourceIndex } from './verdictFlow.ts';

const identityFields = new Set(['ok', 'code', 'kind', 'status', 'diagnostic', 'finding', 'cause']);
const metadataFields = new Set(['reason', 'detail', 'path', 'factKey', 'nodeId', 'clauseKey', 'evidenceIds']);

// 既存の結果の理由や記録位置だけを書き換える式は、判定の種類を作らない。
export function isMetadataCopy(node: ts.Node) {
  return ts.isObjectLiteralExpression(node) && node.properties.some(ts.isSpreadAssignment)
    && node.properties.every(p => ts.isSpreadAssignment(p) || (!!p.name && metadataFields.has(p.name.getText())));
}

export function localSuccesses(fn: ts.FunctionLikeDeclaration, checker: ts.TypeChecker) {
  const results: { node: ts.Node; value: 'empty' | 'value' }[] = [];
  if (!fn.body) return results;
  const signature = checker.getSignatureFromDeclaration(fn);
  if (!signature) return results;
  const returned = checker.getReturnTypeOfSignature(signature);
  const branches = returned.isUnion() ? returned.types : [returned];
  const canBeEmpty = branches.some(t => !!(t.flags & ts.TypeFlags.Undefined));
  function visit(n: ts.Node) {
    if (isBody(n)) return;
    if (canBeEmpty && ts.isReturnStatement(n) && (!n.expression || n.expression.getText() === 'undefined')) {
      results.push({ node: n, value: 'empty' });
    }
    if (ts.isObjectLiteralExpression(n) && n.properties.some(p => ts.isPropertyAssignment(p)
      && p.name.getText() === 'ok' && p.initializer.kind === ts.SyntaxKind.TrueKeyword)) {
      let parent = n.parent;
      while (ts.isAsExpression(parent) || ts.isParenthesizedExpression(parent)
        || ts.isConditionalExpression(parent) || ts.isSatisfiesExpression(parent)) parent = parent.parent;
      if (ts.isReturnStatement(parent) || parent === fn) results.push({ node: n, value: 'value' });
    }
    ts.forEachChild(n, visit);
  }
  visit(fn.body);
  if (canBeEmpty && ts.isBlock(fn.body) && (fn.flags & ts.NodeFlags.HasImplicitReturn)) {
    results.push({ node: fn.body, value: 'empty' });
  }
  return results;
}

// 同じ関数に空の戻り値が複数あるときは、各分岐を行番号に依存せず識別する。
export function exitBranch(node: ts.Node, fn: ts.FunctionLikeDeclaration) {
  if (node === fn.body) return 'fallthrough';
  const parts: string[] = [];
  for (let part = node; part !== fn; part = part.parent) {
    const p = part.parent;
    if (ts.isIfStatement(p) || ts.isConditionalExpression(p)) {
      const guard = ts.isIfStatement(p) ? p.expression : p.condition;
      const negative = ts.isIfStatement(p) ? part === p.elseStatement : part === p.whenFalse;
      parts.push((negative ? 'else ' : '') + guard.getText().replace(/\s+/gu, ' '));
    } else if (ts.isCaseClause(p)) parts.push('case ' + p.expression.getText());
  }
  parts.push(node.getText().replace(/\s+/gu, ' '));
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

export function getInventoryRole(node: ts.Node, kind: string, semantic: Site | undefined,
  target: ts.Node | undefined, targetRole: Site | undefined, index: SourceIndex, decisions: Set<ts.Node>):
  'origin' | 'relay' | 'decider' {
  if (isMetadataCopy(node)) return 'relay';
  if (semantic === 'write' && ts.isBinaryExpression(node) && ts.isPropertyAccessExpression(node.left)
    && metadataFields.has(node.left.name.text)) return 'relay';
  if (kind === 'message' || kind === 'gate' || semantic === 'decider' || targetRole === 'decider') return 'decider';
  if (isBody(node)) return localSuccesses(node, index.checker).length ? 'origin' : 'relay';
  if (ts.isCallExpression(node) || ts.isNewExpression(node) || semantic === 'call') {
    if (!target || !isBody(target)) return 'relay';
    if (ts.isCallExpression(node)) {
      if (index.checker.getTypeAtLocation(node).getCallSignatures().length) return 'decider';
      const fixesInput = node.arguments.some((arg, i) => {
        const formal = target.parameters[i];
        return formal && (decisions.has(formal) || decisions.has(arg))
          && (ts.isStringLiteralLike(arg) || ts.isConditionalExpression(arg)
            || ts.isObjectLiteralExpression(arg) && arg.properties.some(p => p.name && identityFields.has(p.name.getText())));
      });
      if (fixesInput || kind === 'failure') return 'origin';
    }
    return decisions.has(node) ? 'decider' : 'relay';
  }
  return 'origin';
}
