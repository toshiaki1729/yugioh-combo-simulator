import ts from 'typescript';
import { changesValue, conditions, decisionFields, fields, guardExpressions, indexProgram, isAssignment, isBody, location,
  reviews, selectsConstant, statuses, type Site } from './verdictFlow.ts';
import { valueRelations } from './verdictRelations.ts';
import { valueDependencies } from './verdictDecisions.ts';
import { readReferenceCalls } from './referenceVerdictCalls.ts';
import { readReferenceMarkers } from './referenceVerdictMarkers.ts';

// フィールド名の宣言と書き込み側から開始する。生成式の候補一覧をスキャナーから受け取らない。
export function readReferenceVerdicts(program: ts.Program) {
  const index = indexProgram(program);
  const rel = valueRelations(index, readReferenceCalls(index));
  const { checker, nodes, outputs, owner } = index;
  const selected = new Map<ts.Node, Site>();
  const roots = new Set<ts.Node>();
  const operands: ts.Node[] = [];
  const prior = new Map<ts.Node, ts.Node[]>();
  const forward = new Map<ts.Node, ts.Node[]>();
  const throwing = new Set<ts.Node>();
  const containers = new Set<ts.CallExpression>();

  function matches(type: ts.Type | undefined, allowed: readonly string[] | Set<string>) {
    if (!type) return false;
    const values = new Set(allowed);
    return (type.isUnion() ? type.types : [type]).every(t => t.isStringLiteral() && values.has(t.value));
  }
  function payload(type: ts.Type): boolean {
    if (type.isUnion()) return type.types.some(payload);
    const read = (key: string) => {
      const symbol = type.getProperty(key);
      if (symbol && !(symbol.flags & ts.SymbolFlags.Optional)) return checker.getTypeOfSymbol(symbol);
    };
    const text = (t?: ts.Type) => t && !(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never
      | ts.TypeFlags.Unknown)) && checker.isTypeAssignableTo(t, checker.getStringType());
    return !!(text(read('code')) && text(read('reason')) || read('ok') === checker.getFalseType()
      && read('diagnostic') || matches(read('status'), statuses) || matches(read('kind'), conditions)
      || (text(read('nodeId')) || text(read('committedAt'))) && matches(read('status'), reviews));
  }
  function label(n: ts.Node) {
    if (ts.isComputedPropertyName(n)) n = n.expression;
    else if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) return n.text;
    const type = checker.getTypeAtLocation(n);
    return type.isStringLiteral() ? type.value : undefined;
  }
  for (const n of nodes) {
    const p = n.parent;
    if (!p) continue;
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)
      || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p)) {
      if (p.name !== n || !ts.isObjectLiteralExpression(p.parent)) continue;
      const key = label(n);
      if (!key || !fields.has(key)) continue;
      const value = ts.isPropertyAssignment(p) ? p.initializer : n;
      const object = p.parent;
      const t = checker.getTypeAtLocation(object);
      const field = checker.getTypeAtLocation(value);
      if (payload(t) || (key === 'status' && matches(field, statuses))
        || (key === 'kind' && matches(field, conditions))
        || (key === 'ok' && field === checker.getFalseType() && t.getProperty('diagnostic'))) {
        selected.set(object, 'expression');
        roots.add(object);
      }
      if (decisionFields.has(key)) {
        const fieldsRead = forward.get(object) ?? [];
        fieldsRead.push(value);
        forward.set(object, fieldsRead);
      }
    }
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n))
      && ts.isBinaryExpression(p) && p.left === n && isAssignment(p.operatorToken.kind)) {
      const prop = ts.isPropertyAccessExpression(n) ? n.name.text : checker.getTypeAtLocation(n.argumentExpression);
      const key = typeof prop === 'string' ? prop : prop.isStringLiteral() ? prop.value : undefined;
      if (key && fields.has(key) && (payload(checker.getTypeAtLocation(n))
        || payload(checker.getTypeAtLocation(n.expression)))) {
        selected.set(p, 'write');
        roots.add(p);
        if (owner.has(p)) roots.add(owner.get(p)!);
        operands.push(p.right);
      }
    }
    if (ts.isPropertyDeclaration(p) && p.name === n && p.initializer && p.parent.name
      && fields.has(label(n) ?? '') && payload(checker.getTypeAtLocation(p.parent.name))) {
      selected.set(p, 'expression');
      roots.add(p);
      operands.push(p.initializer);
    }
    if (ts.isCallExpression(p) && p.arguments.some(arg => arg === n)
      && payload(checker.getTypeAtLocation(n)) && ts.isPropertyAccessExpression(p.expression)
      && ['push', 'unshift', 'add', 'set'].includes(p.expression.name.text)) {
      containers.add(p);
      const collection = p.expression.expression;
      if (ts.isPropertyAccessExpression(collection) && payload(checker.getTypeAtLocation(collection.expression))) {
        roots.add(p);
        if (owner.has(p)) roots.add(owner.get(p)!);
      }
    }
    if (ts.isThrowStatement(p) && p.expression === n && payload(checker.getTypeAtLocation(n))) {
      throwing.add(p);
      selected.set(p, 'throw');
    }
    if (ts.isNewExpression(p) && n === p.expression && payload(checker.getTypeAtLocation(p))) {
      const constructor = index.calls.get(p);
      if (constructor && isBody(constructor)) roots.add(constructor);
      selected.set(p, 'call');
      roots.add(p);
    }
  }
  for (const n of nodes.filter(isBody)) {
    const signature = checker.getSignatureFromDeclaration(n);
    const exits = [...outputs.get(n) ?? []];
    if (signature && (matches(checker.getReturnTypeOfSignature(signature), index.codes)
      || exits.length && exits.every(e => matches(checker.getTypeAtLocation(e), index.codes)))) {
      selected.set(n, 'decider');
    }
  }
  for (const [fn, results] of outputs) for (const result of results) {
    if (!payload(checker.getTypeAtLocation(result))) continue;
    if (ts.isConditionalExpression(result)) operands.push(result.condition);
    if (ts.isBinaryExpression(result) && ['??', '&&', '||'].includes(result.operatorToken.getText())) {
      operands.push(result.left);
    }
    if (guardExpressions(result).length || ts.isConditionalExpression(result)
      || ts.isBinaryExpression(result)) roots.add(fn);
  }
  for (const [start, next] of rel.edges) for (const end of next) {
    const sources = prior.get(end) ?? [];
    sources.push(start);
    prior.set(end, sources);
  }

  // 通常の戻り値と別に、捕捉されずに呼び出し元へ届く例外を調べる。
  for (const site of throwing) {
    let parent = site.parent;
    let inner = site;
    while (parent && !isBody(parent)) {
      if (ts.isTryStatement(parent) && parent.tryBlock === inner && parent.catchClause) break;
      inner = parent;
      parent = parent.parent;
    }
    if (parent && isBody(parent)) {
      roots.add(parent);
      for (const call of rel.targets.get(parent) ?? []) throwing.add(call);
    }
  }
  const absent = new Set<ts.Node>();
  function reachesRoot(sink: ts.Node) {
    const pending = new Set([sink]);
    for (const value of pending) {
      if (roots.has(value)) { roots.add(sink); return true; }
      if (!absent.has(value)) for (const upstream of prior.get(value) ?? []) pending.add(upstream);
    }
    for (const value of pending) absent.add(value);
    return false;
  }
  for (const fn of nodes.filter(isBody)) if (reachesRoot(fn)) {
    selected.set(fn, 'wrapper');
    for (const use of rel.targets.get(fn) ?? []) selected.set(use, 'call');
  }
  for (const write of containers) if (reachesRoot(write)) selected.set(write, 'write');
  for (const ref of nodes) {
    if (!ref.parent || !ts.isNewExpression(ref.parent) || ref !== ref.parent.expression) continue;
    const decl = index.declaration(ref);
    if (decl && ts.isClassLike(decl) && reachesRoot(decl)) selected.set(ref.parent, 'call');
  }
  for (const [site, role] of selected) {
    if (role === 'wrapper') for (const result of outputs.get(site) ?? []) operands.push(...guardExpressions(result));
    else if (role !== 'call' || selected.get(owner.get(site)!) === 'wrapper') operands.push(...guardExpressions(site));
    if (role === 'decider') operands.push(site);
    operands.push(...forward.get(site) ?? []);
  }
  const dependencies = valueDependencies(index, rel);
  const needed = new Set<ts.Node>(operands);
  for (const value of needed) {
    if (selected.get(value) !== 'wrapper' && selected.get(value) !== 'expression') {
      for (const dep of dependencies(value)) needed.add(dep);
    }
  }
  for (const decl of nodes) {
    if (!needed.has(decl) || selected.has(decl)) continue;
    if ((isBody(decl) && changesValue(decl)) || selectsConstant(decl, checker)) selected.set(decl, 'decider');
  }
  for (const [target, callers] of rel.targets) if (selected.get(target) === 'decider') {
    for (const caller of callers) if (!selected.has(caller)) selected.set(caller, 'call');
  }
  const sites = new Map([...selected].map(([node, role]) => [location(node), role]));
  return { sites, all: new Set([...readReferenceMarkers(index), ...sites.keys()]) };
}
