import ts from 'typescript';
import { producerKey, sourcePath } from './verdictProgram.ts';

// 診断の引数は宣言で照合し、転送関数の名前や引数の名前には依存しない。
const constructors = new Map<string, number>([
  ['src/core/operations/operationMessages.ts#failOperation', 0],
  ['src/core/history/historyMessages.ts#failNode', 0],
  ['src/core/history/responseMessages.ts#failResponse', 0],
  ['src/core/route/routeMessages.ts#failRoute', 0],
  ['src/core/decoding/messages.ts#fail', 0],
  ['src/core/deck/openingMessages.ts#failOpening', 0],
  ['src/opening/openingMessages.ts#refuseOpening', 0],
  ['src/moves/moveMessages.ts#refuseMove', 0],
  ['src/moves/choiceDraft.ts#choiceProblem', 0],
  ['src/moves/draftQuestions.ts#draftProblem', 1],
]);

type Code = { index: number } | { literal: string };
type Constructor = { base: string; code: Code; through: string[] };
type Fn = ts.FunctionLikeDeclaration;
type Site = { key: string };
const key = (n: ts.Node) => producerKey(n.getSourceFile(), n);

function isBody(n: ts.Node): n is Fn {
  return ts.isFunctionLike(n) && 'body' in n && !!n.body;
}

// 先行する早期 return も条件に含める。位置・理由の計算だけなら転送である。
function unconditional(n: ts.Node, body: ts.Node) {
  for (let p = n; p !== body; p = p.parent) {
    if (ts.isIfStatement(p) || ts.isConditionalExpression(p) || ts.isSwitchStatement(p)
      || ts.isIterationStatement(p, false) || ts.isBinaryExpression(p) &&
        [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return false;
  }
  let returns = 0;
  let bypass = false;
  function visit(part: ts.Node) {
    if (isBody(part)) return;
    if (ts.isReturnStatement(part)) {
      returns++;
      if (part.parent !== body) bypass = true;
    }
    if (ts.isThrowStatement(part)) bypass = true;
    ts.forEachChild(part, visit);
  }
  visit(body);
  return !bypass && returns <= 1;
}

export function readFixingCalls(program: ts.Program, sites: ReadonlyMap<string, Site>) {
  const checker = program.getTypeChecker();
  const rows = new Map([...sites].map(([id, site]) => [site.key, id]));
  const rules = new Map<ts.SignatureDeclaration, Constructor>();
  const calls = new Map<ts.CallExpression, { owner?: Fn; target: ts.SignatureDeclaration }>();
  const inner = new Set<string>();
  function visit(node: ts.Node, owner?: Fn) {
    if (isBody(node)) {
      owner = node;
      const name = node.name ?? (ts.isVariableDeclaration(node.parent) ? node.parent.name : undefined);
      const base = sourcePath(node.getSourceFile().fileName) + '#' + name?.getText();
      const index = constructors.get(base);
      if (index !== undefined) rules.set(node, { base, code: { index }, through: [] });
      else if (node.body) {
        const end = ts.isBlock(node.body) ? node.body.statements.at(-1) : node.body;
        let value = end && ts.isReturnStatement(end) ? end.expression : end;
        while (value && (ts.isParenthesizedExpression(value) || ts.isAsExpression(value))) value = value.expression;
        if (value && ts.isObjectLiteralExpression(value) && unconditional(value, node.body)) {
          const field = value.properties.find(p => p.name && ['diagnostic', 'finding'].includes(p.name.getText()));
          const payload = field && ts.isPropertyAssignment(field) && ts.isObjectLiteralExpression(field.initializer)
            ? field.initializer : value;
          const code = payload.properties.find(p => p.name?.getText() === 'code');
          const expr = code && (ts.isPropertyAssignment(code) ? code.initializer : code.name);
          const binding = code && ts.isShorthandPropertyAssignment(code)
            ? checker.getShorthandAssignmentValueSymbol(code)?.valueDeclaration : undefined;
          const origin = binding && ts.isVariableDeclaration(binding) && binding.initializer
            ? binding.initializer : expr;
          const type = origin && checker.getTypeAtLocation(origin);
          const id = rows.get(key(value));
          if (id && type?.isStringLiteral() && payload.properties.some(p => p.name?.getText() === 'reason')) {
            rules.set(node, { base, code: { literal: type.value }, through: [id] });
            inner.add(id);
          }
        }
      }
    }
    if (ts.isCallExpression(node)) {
      const target = checker.getResolvedSignature(node)?.declaration;
      if (target && !ts.isJSDocSignature(target)) calls.set(node, { target, owner });
    }
    ts.forEachChild(node, n => visit(n, owner));
  }
  for (const file of program.getSourceFiles()) {
    if (!file.isDeclarationFile && sourcePath(file.fileName).startsWith('src/')) visit(file);
  }
  function bind(code: Code, call: ts.CallExpression, owner?: Fn): Code | undefined {
    if ('literal' in code) return code;
    const arg = call.arguments[code.index];
    if (!arg) return;
    const type = checker.getTypeAtLocation(arg);
    if (type.isStringLiteral()) return { literal: type.value };
    const decl = checker.getSymbolAtLocation(arg)?.valueDeclaration;
    const index = owner?.parameters.findIndex(p => p === decl) ?? -1;
    if (index >= 0) return { index };
  }
  // 固定コードの零引数クロージャ、引数の転送、多段の呼び出しを同じ手順でたどる。
  let size;
  do {
    size = rules.size;
    for (const [call, { target, owner }] of calls) {
      const rule = rules.get(target);
      const id = rows.get(key(call));
      if (!rule || !id || !owner?.body || rules.has(owner) || !unconditional(call, owner.body)) continue;
      const code = bind(rule.code, call, owner);
      if (!code) continue;
      const block = owner.body;
      const returns = ts.isBlock(block) ? block.statements.filter(ts.isReturnStatement) : [];
      if (returns.length > 1) continue;
      // 戻り値を別の判定関数に渡す場合や、結果を検査してから返す場合は転送ではない。
      const result = ts.isBlock(block) ? returns[0]?.expression : block;
      let value = result;
      while (value && (ts.isParenthesizedExpression(value) || ts.isAsExpression(value))) value = value.expression;
      if (value && ts.isObjectLiteralExpression(value)) {
        const spread = value.properties.find(ts.isSpreadAssignment);
        if (!spread || !value.properties.every(p => ts.isSpreadAssignment(p) ||
          (ts.isPropertyAssignment(p) && p.name.getText() === 'diagnostic' &&
            ts.isObjectLiteralExpression(p.initializer) && p.initializer.properties.every(field =>
              ts.isSpreadAssignment(field) || field.name &&
              ['nodeId', 'path', 'clauseKey', 'factKey', 'reason', 'detail'].includes(field.name.getText()))))) continue;
        value = spread.expression;
      }
      if (value && ts.isIdentifier(value)) {
        const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
        if (declaration && ts.isVariableDeclaration(declaration)) value = declaration.initializer;
      }
      if (value && value !== call) continue;
      if (!result && !(ts.isPropertyAccessExpression(call.parent) && call.parent.name.text === 'diagnostic')) continue;
      rules.set(owner, { base: rule.base, code, through: [id, ...rule.through] });
      inner.add(id);
    }
  } while (rules.size !== size);
  const fixed: Record<string, { base: string; code?: string; through: string[]; domain?: string[];
    parameter?: { declaration: string; index: number } }> = {};
  for (const [call, { target, owner }] of calls) {
    const rule = rules.get(target);
    if (!rule) continue;
    const id = rows.get(key(call));
    if (!id) throw new Error('missing-fixing-call: ' + key(call));
    if (inner.has(id)) continue;
    const code = bind(rule.code, call, owner);
    fixed[id] = { base: rule.base, ...(code && 'literal' in code && { code: code.literal }), through: rule.through };
    if (!fixed[id].code && 'index' in rule.code) {
      const argument = call.arguments[rule.code.index];
      const type = checker.getTypeAtLocation(argument);
      fixed[id].domain = (type.isUnion() ? type.types : [type]).flatMap(t => t.isStringLiteral() ? [t.value] : []);
      if (code && 'index' in code && owner) fixed[id].parameter = { declaration: key(owner), index: code.index };
    }
  }
  return { inner: [...inner].sort(), fixed };
}
