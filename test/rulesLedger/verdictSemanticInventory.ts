import ts from 'typescript';
import { accessName, changesValue, conditions, decisionFields, fields, guardExpressions, indexProgram, isAssignment, isBody,
  location, memberName, selectsConstant, statuses, type Site } from './verdictFlow.ts';
import { valueRelations } from './verdictRelations.ts';
import { literalValues } from './verdictTypes.ts';
import { valueDependencies } from './verdictDecisions.ts';

export function collectSemanticVerdicts(program: ts.Program) {
  const index = indexProgram(program);
  const relations = valueRelations(index);
  const { checker, nodes, owner, outputs } = index;
  const { inspect, edges, targets } = relations;
  const sites = new Map<ts.Node, Site>();
  const values = new Set<ts.Node>();
  const exceptional = new Set<ts.Node>();
  const decisions = new Set<ts.Node>();
  function mark(node: ts.Node, role: Site) {
    sites.set(node, role);
    if (role !== 'decider') values.add(node);
  }

  for (const node of nodes) {
    if (ts.isObjectLiteralExpression(node)) {
      const written = node.properties.filter(p => p.name && fields.has(memberName(p.name, checker) ?? ''));
      if (!written.length) continue;
      const value = checker.getTypeAtLocation(node);
      const explicit = written.some(p => {
        if (!ts.isPropertyAssignment(p)) return false;
        const key = memberName(p.name, checker);
        const t = checker.getTypeAtLocation(p.initializer);
        return (key === 'kind' && literalValues(t, conditions))
          || (key === 'status' && literalValues(t, statuses))
          || (key === 'ok' && t === checker.getFalseType() && !!value.getProperty('diagnostic'));
      });
      if (explicit || inspect.direct(value)) mark(node, 'expression');
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)
      && (ts.isElementAccessExpression(node.left) || ts.isPropertyAccessExpression(node.left))) {
      const key = accessName(node.left, checker);
      if (key && fields.has(key) && (inspect.direct(checker.getTypeAtLocation(node.left.expression))
        || inspect.direct(checker.getTypeAtLocation(node.left)))) {
        mark(node, 'write');
        if (owner.has(node)) mark(owner.get(node)!, 'wrapper');
        decisions.add(node.right);
      }
    } else if (ts.isPropertyDeclaration(node) && node.initializer && node.parent.name
      && fields.has(memberName(node.name, checker) ?? '')
      && inspect.direct(checker.getTypeAtLocation(node.parent.name))) {
      mark(node, 'expression');
      decisions.add(node.initializer);
    } else if (ts.isCallExpression(node) && relations.collectionWrites.has(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ts.isPropertyAccessExpression(node.expression.expression)
      && inspect.direct(checker.getTypeAtLocation(node.expression.expression.expression))) {
      mark(node, 'write');
      if (owner.has(node)) mark(owner.get(node)!, 'wrapper');
    } else if (ts.isNewExpression(node) && inspect.direct(checker.getTypeAtLocation(node))) {
      mark(node, 'call');
      const ctor = index.calls.get(node);
      if (ctor && isBody(ctor)) mark(ctor, 'wrapper');
    } else if (ts.isThrowStatement(node) && inspect.direct(checker.getTypeAtLocation(node.expression))) {
      mark(node, 'throw');
      exceptional.add(node);
    } else if (isBody(node)) {
      const sig = checker.getSignatureFromDeclaration(node);
      const returned = [...outputs.get(node) ?? []];
      if (sig && (literalValues(checker.getReturnTypeOfSignature(sig), index.codes)
        || (returned.length && returned.every(n => literalValues(checker.getTypeAtLocation(n), index.codes))))) {
        sites.set(node, 'decider');
        decisions.add(node);
      }
      for (const result of returned) {
        if (!inspect.direct(checker.getTypeAtLocation(result))) continue;
        if (ts.isConditionalExpression(result)) decisions.add(result.condition);
        if (ts.isBinaryExpression(result) && [ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(result.operatorToken.kind)) {
          decisions.add(result.left);
        }
        if (ts.isConditionalExpression(result) || ts.isBinaryExpression(result)
          || guardExpressions(result).length) mark(node, 'wrapper');
      }
    }
  }

  // throw は通常の戻り値に混ざらない。catch より内側の例外の伝播はそこで止まる。
  for (const origin of exceptional) {
    const fn = owner.get(origin);
    if (!fn) continue;
    let caught = false;
    for (let n = origin; n !== fn; n = n.parent) {
      if (ts.isTryStatement(n.parent) && n === n.parent.tryBlock && n.parent.catchClause) caught = true;
    }
    if (caught) continue;
    mark(fn, 'wrapper');
    for (const use of targets.get(fn) ?? []) exceptional.add(use);
  }
  for (const value of values) for (const next of edges.get(value) ?? []) values.add(next);
  for (const value of values) if (isBody(value)) sites.set(value, 'wrapper');
  for (const [cls, uses] of relations.constructions) if (values.has(cls)) {
    for (const use of uses) sites.set(use, 'call');
  }
  for (const write of relations.collectionWrites) if (values.has(write)) sites.set(write, 'write');
  for (const [fn, uses] of targets) if (sites.get(fn) === 'wrapper') {
    for (const use of uses) sites.set(use, 'call');
  }

  for (const [site, role] of sites) {
    if (role === 'wrapper') {
      for (const expr of outputs.get(site) ?? []) for (const guard of guardExpressions(expr)) decisions.add(guard);
    } else if (role !== 'call' || sites.get(owner.get(site)!) === 'wrapper') {
      for (const guard of guardExpressions(site)) decisions.add(guard);
    }
    if (ts.isObjectLiteralExpression(site)) for (const prop of site.properties) {
      if (!prop.name || !decisionFields.has(memberName(prop.name, checker) ?? '')) continue;
      if (ts.isPropertyAssignment(prop)) decisions.add(prop.initializer);
      else if (ts.isShorthandPropertyAssignment(prop)) decisions.add(prop.name);
    }
  }
  const dependencies = valueDependencies(index, relations);
  for (const expr of decisions) {
    if (sites.get(expr) === 'wrapper' || sites.get(expr) === 'expression') continue;
    if (!sites.has(expr) && ((isBody(expr) && changesValue(expr)) || selectsConstant(expr, checker))) {
      sites.set(expr, 'decider');
    }
    for (const input of dependencies(expr)) decisions.add(input);
  }
  for (const [fn, uses] of targets) if (sites.get(fn) === 'decider') {
    for (const use of uses) if (!sites.has(use)) sites.set(use, 'call');
  }
  return { sites: new Map([...sites].map(([node, role]) => [location(node), role])), index, relations,
    decisions };
}
