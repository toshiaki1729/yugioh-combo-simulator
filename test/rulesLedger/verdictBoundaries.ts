import { createHash } from 'node:crypto';
import ts from 'typescript';
import { accessName, isAssignment, isBody, type SourceIndex } from './verdictFlow.ts';
import type { Relations } from './verdictRelations.ts';
import { sourcePath } from './verdictProgram.ts';

export const boundaryReasons = {
  opaque: '戻り値または生成する値の型に any・unknown があります。実行時に入る判定の出所は型から特定できません。',
  dispatch: '関数型から実行される本体をソース内で特定できません。実行時に選ばれるコールバックや宣言だけの実装が対象です。',
  dynamicWrite: '書き込み先のキーが実行時に決まるか、反射操作を使っています。変更されるフィールドを静的に確定できません。',
  mutableAlias: '引数・共有変数・オブジェクトを変更する本体です。別名で読んだ値が後のどの判定を左右するかは、この値の流れだけでは特定できません。',
  getterDispatch: '同名のゲッターがあり、構造型を介した読み出しで実行される本体を特定できません。',
  opaqueThrow: '投げる値の型から診断を特定できません。外部関数が暗黙に投げる例外も型には現れません。',
};

export function readVerdictBoundaries(index: SourceIndex, relations: Relations) {
  const { nodes, checker, owner } = index;
  const { inspect, opaqueDispatch } = relations;
  type Reason = keyof typeof boundaryReasons;
  const sites: { file: string; line: number; owner: string; reason: Reason; digest: string }[] = [];
  const mutators = new Set<ts.Node>();
  const getterNames = new Set(nodes.filter(ts.isGetAccessorDeclaration).map(n => n.name.getText()));
  function record(node: ts.Node, reason: Reason) {
    const source = node.getSourceFile();
    const fn = isBody(node) ? node : owner.get(node);
    const name = fn?.name ?? (fn && ts.isVariableDeclaration(fn.parent) ? fn.parent.name : undefined);
    const tokens: string[] = [];
    function visit(part: ts.Node) {
      const children = part.getChildren(source);
      if (children.length) children.forEach(visit);
      else tokens.push(part.getText(source));
    }
    visit(node);
    const digest = createHash('sha256').update(JSON.stringify(tokens)).digest('hex').slice(0, 16);
    sites.push({ file: sourcePath(source.fileName), line: source.getLineAndCharacterOfPosition(
      node.getStart(source)).line + 1, owner: name?.getText(source) ?? '(anonymous)', reason, digest });
  }

  for (const node of nodes) {
    let type: ts.Type | undefined;
    if (isBody(node)) {
      const signature = checker.getSignatureFromDeclaration(node);
      if (signature) type = checker.getReturnTypeOfSignature(signature);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)
      || ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)
      || ts.isAsExpression(node) || ts.isPropertyDeclaration(node)
      || ts.isPropertyAccessExpression(node) && index.calls.has(node)) {
      type = checker.getTypeAtLocation(node);
    }
    if (type && inspect.contains(type, true)) record(node, 'opaque');
    if (opaqueDispatch.has(node)) record(node, 'dispatch');
    if (ts.isPropertyAccessExpression(node) && getterNames.has(node.name.text) && !index.calls.has(node)
      && inspect.contains(checker.getTypeAtLocation(node))) record(node, 'getterDispatch');
    const write = ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind) ? node.left
      : ts.isDeleteExpression(node) ? node.expression
      : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
        && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator) ? node.operand
      : ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'set', 'add', 'delete',
          'clear', 'fill', 'copyWithin'].includes(node.expression.name.text) ? node.expression.expression : undefined;
    if (write) {
      const fn = owner.get(node);
      const decl = index.declaration(write);
      if (fn && (!decl || index.owner.get(decl) !== fn || ts.isParameter(decl)
        || ts.isPropertyAccessExpression(write) || ts.isElementAccessExpression(write))) mutators.add(fn);
    }
    if (ts.isThrowStatement(node) && !inspect.direct(checker.getTypeAtLocation(node.expression))) {
      record(node, 'opaqueThrow');
    }
    if (ts.isComputedPropertyName(node) && !checker.getTypeAtLocation(node.expression).isLiteral()) {
      record(node, 'dynamicWrite');
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)
      && ts.isElementAccessExpression(node.left) && accessName(node.left, checker) === undefined) {
      record(node, 'dynamicWrite');
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const receiver = node.expression.expression.getText();
      const method = node.expression.name.text;
      if ((receiver === 'Object' && ['assign', 'defineProperty', 'defineProperties'].includes(method))
        || receiver === 'Reflect' || ['call', 'apply', 'bind'].includes(method)) record(node, 'dynamicWrite');
    } else if (ts.isNewExpression(node) && node.expression.getText() === 'Proxy') record(node, 'dynamicWrite');
  }
  for (const fn of mutators) record(fn, 'mutableAlias');
  return sites.sort((a, b) => a.file.localeCompare(b.file, 'en') || a.line - b.line);
}
