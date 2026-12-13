import ts from 'typescript';
import { producerKey, sourcePath } from './verdictProgram.ts';

export type Site = 'expression' | 'call' | 'wrapper' | 'decider' | 'write' | 'throw';
type Fn = ts.FunctionLikeDeclaration;
type Relation = Map<ts.Node, Set<ts.Node>>;

function link(edges: Relation, from: ts.Node, to: ts.Node) {
  const next = edges.get(from) ?? new Set();
  next.add(to);
  edges.set(from, next);
}

export function isBody(node: ts.Node): node is Fn {
  return ts.isFunctionLike(node) && 'body' in node && !!node.body;
}

export function runtimeChildren(node: ts.Node) {
  const children: ts.Node[] = [];
  ts.forEachChild(node, child => {
    if (!ts.isTypeNode(child) && !ts.isTypeParameterDeclaration(child)) children.push(child);
  });
  return children;
}

export function memberName(node: ts.Node, checker: ts.TypeChecker) {
  if (ts.isComputedPropertyName(node)) {
    const type = checker.getTypeAtLocation(node.expression);
    return type.isStringLiteral() ? type.value : undefined;
  }
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
}

export function accessName(node: ts.Node, checker: ts.TypeChecker) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) {
    const key = checker.getTypeAtLocation(node.argumentExpression);
    if (key.isStringLiteral()) return key.value;
  }
}

export const fields = new Set(['code', 'reason', 'ok', 'status', 'kind', 'diagnostic', 'finding',
  'cause', 'missingFacts', 'detail', 'path', 'nodeId', 'clauseKey', 'factKey', 'scope', 'origin',
  'evidenceIds', 'isSourceIndependent']);
export const decisionFields = new Set(['code', 'ok', 'status', 'kind', 'cause']);
export const statuses = ['合法', '条件を満たさない', '情報不足', '自動判定未対応', 'ルール上不可能'];
export const conditions = ['satisfied', 'disproved', 'undecidable', 'can', 'cannot'];
export const reviews = ['automatic', 'unrecorded', 'not-verifiable', 'now-verifiable'];

export function isAssignment(kind: ts.SyntaxKind) {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

// 既存の値に別名を付けるだけの宣言は、依存をたどる途中の通過点。
export function changesValue(node: ts.Node): boolean {
  if (ts.isIdentifier(node) || node.kind === ts.SyntaxKind.ThisKeyword) return false;
  if (ts.isPropertyAccessExpression(node) || ts.isNonNullExpression(node)
    || ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return changesValue(node.expression);
  if (isBody(node)) {
    if (node.body && !ts.isBlock(node.body)) return changesValue(node.body);
    if (node.body && node.body.statements.length === 1) {
      const only = node.body.statements[0];
      if (ts.isReturnStatement(only) && only.expression) return changesValue(only.expression);
    }
  }
  return true;
}

export function selectsConstant(node: ts.Node, checker: ts.TypeChecker) {
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer
    || !(node.parent.flags & ts.NodeFlags.Const)) return false;
  const type = checker.getTypeAtLocation(node.initializer);
  const primitive = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike;
  return (type.isUnion() ? type.types : [type]).every(t => !!(t.flags & primitive))
    || (changesValue(node.initializer) && (!ts.isCallExpression(node.initializer)
      || ts.isSourceFile(node.parent.parent.parent) || node.initializer.arguments.some(arg =>
        ts.isObjectLiteralExpression(arg) || ts.isArrayLiteralExpression(arg))));
}

// 判定の種類を知らない索引。参照・呼び出し・戻り値の対応をプログラム全体で一度作る。
export function indexProgram(program: ts.Program) {
  const checker = program.getTypeChecker();
  const nodes: ts.Node[] = [];
  const owner = new Map<ts.Node, Fn>();
  const outputs: Relation = new Map();
  const writes: Relation = new Map();
  const symbols = new Map<ts.Node, ts.Declaration | undefined>();
  const codes = new Set(statuses);
  const inputs: Relation = new Map();

  function declaration(node: ts.Node) {
    if (symbols.has(node)) return symbols.get(node);
    let symbol = checker.getSymbolAtLocation(node);
    if (ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node) {
      symbol = checker.getShorthandAssignmentValueSymbol(node.parent) ?? symbol;
    }
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const result = symbol?.valueDeclaration;
    const local = result && !result.getSourceFile().isDeclarationFile ? result : undefined;
    symbols.set(node, local);
    return local;
  }

  function walk(node: ts.Node, enclosing?: Fn) {
    nodes.push(node);
    if (enclosing) owner.set(node, enclosing);
    if (ts.isReturnStatement(node) && node.expression && enclosing) {
      link(outputs, enclosing, node.expression);
    }
    if (ts.isYieldExpression(node) && node.expression && enclosing) link(outputs, enclosing, node.expression);
    if (isBody(node) && node.body && !ts.isBlock(node.body)) link(outputs, node, node.body);
    if (ts.isStringLiteralLike(node) && ts.isPropertyAssignment(node.parent)
      && node.parent.name === node && /[Mm]essages\.ts$/u.test(node.getSourceFile().fileName)) {
      codes.add(node.text);
    }
    if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      const target = declaration(node.left);
      if (target) link(writes, target, node.right);
    }
    for (const child of runtimeChildren(node)) walk(child, isBody(node) ? node : enclosing);
  }

  for (const source of program.getSourceFiles()) {
    if (!source.isDeclarationFile && sourcePath(source.fileName).startsWith('src/')) walk(source);
  }
  const calls = new Map<ts.Node, ts.Node>();
  for (const node of nodes) {
    let target: ts.Node | undefined;
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) {
      target = checker.getResolvedSignature(node)?.declaration;
      if (target && !isBody(target) && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
        const actual = declaration(node.expression);
        if (actual && ts.isFunctionDeclaration(actual) && actual.name) {
          target = checker.getSymbolAtLocation(actual.name)?.declarations?.find(isBody) ?? target;
        }
      }
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const receiver = checker.getTypeAtLocation(node.expression);
      const key = accessName(node, checker);
      const symbol = key && receiver.getProperty(key);
      target = symbol && symbol.declarations?.find(ts.isGetAccessorDeclaration) || undefined;
    }
    if (!target || target.getSourceFile().isDeclarationFile) continue;
    calls.set(node, target);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      if (ts.isFunctionLike(target)) {
        target.parameters.forEach((param, i) => {
          const argument = node.arguments?.[i];
          if (argument) link(inputs, param, argument);
        });
      }
    }
  }
  const file = program.getSourceFiles().find(f => sourcePath(f.fileName) === 'test/rulesLedger/verdictPayload.ts')!;
  const contract = file.statements.filter(ts.isTypeAliasDeclaration).find(n => n.name.text === 'VerdictPayload')!;
  return { checker, nodes, owner, outputs, calls, declaration, writes, codes, inputs, contract };
}
export type SourceIndex = ReturnType<typeof indexProgram>;

export function location(node: ts.Node) {
  return producerKey(node.getSourceFile(), node);
}

// ブロックの外へ出る先行分岐も、後続の式へ到達するための条件になる。
export function guardExpressions(node: ts.Node) {
  const guards = new Set<ts.Expression>();
  function control(part: ts.Node) {
    if (ts.isIfStatement(part) || ts.isWhileStatement(part) || ts.isDoStatement(part)
      || ts.isSwitchStatement(part) || ts.isCaseClause(part)
      || ts.isForOfStatement(part) || ts.isForInStatement(part)) return part.expression;
    if (ts.isConditionalExpression(part) || ts.isForStatement(part)) return part.condition;
  }
  function priorExit(part: ts.Node): boolean {
    if (isBody(part)) return false;
    if (ts.isReturnStatement(part) || ts.isThrowStatement(part) || ts.isBreakStatement(part)
      || ts.isContinueStatement(part)) return true;
    let exits = false;
    ts.forEachChild(part, child => { if (priorExit(child)) exits = true; });
    const condition = control(part);
    if (condition && exits) guards.add(condition);
    return exits;
  }
  for (let current = node; current.parent && !isBody(current.parent); current = current.parent) {
    const parent = current.parent;
    const condition = control(parent);
    if (condition && current !== condition) guards.add(condition);
    if (ts.isBinaryExpression(parent) && parent.right === current
      && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind)) guards.add(parent.left);
    if (ts.isBlock(parent) || ts.isCaseClause(parent) || ts.isDefaultClause(parent)) {
      for (const prior of parent.statements) {
        if (prior === current) break;
        priorExit(prior);
      }
    }
  }
  return [...guards];
}
