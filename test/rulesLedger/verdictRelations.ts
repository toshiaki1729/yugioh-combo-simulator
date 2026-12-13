import ts from 'typescript';
import { accessName, isBody, runtimeChildren, type SourceIndex } from './verdictFlow.ts';
import { createTypeInspection } from './verdictTypes.ts';

export type Edges = Map<ts.Node, Set<ts.Node>>;
export function addEdge(edges: Edges, source: ts.Node, dest: ts.Node) {
  const next = edges.get(source) ?? new Set();
  next.add(dest);
  edges.set(source, next);
}

// 値がどこへ届くかを表す。引数を受け取っただけの関数に生成元を移さない。
export function valueRelations(index: SourceIndex, referenceCalls?: Edges) {
  const { nodes, checker, calls, owner, declaration, outputs, writes } = index;
  const inspect = createTypeInspection(index);
  const edges: Edges = new Map();
  const targets: Edges = new Map();
  const collectionWrites = new Set<ts.Node>();
  const constructions: Edges = new Map();
  const opaqueDispatch = new Set<ts.Node>();
  const carriers = new Map<ts.Node, boolean>();
  function canCarry(node: ts.Node) {
    if (!carriers.has(node)) {
      const type = checker.getTypeAtLocation(node);
      carriers.set(node, inspect.contains(type) || !!(type.flags & (ts.TypeFlags.Unknown
        | ts.TypeFlags.Any | ts.TypeFlags.TypeParameter | ts.TypeFlags.Never)));
    }
    return carriers.get(node)!;
  }

  function implementations(start: ts.Node) {
    const result = new Set<ts.Node>();
    const seen = new Set<ts.Node>();
    function visit(node: ts.Node | undefined) {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (isBody(node)) { result.add(node); return; }
      if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)
        || ts.isPropertyDeclaration(node)) visit(node.initializer);
      else if (ts.isParameter(node)) {
        visit(node.initializer);
        for (const arg of index.inputs.get(node) ?? []) visit(arg);
      } else if (ts.isConditionalExpression(node)) { visit(node.whenTrue); visit(node.whenFalse); }
      else if (ts.isCallExpression(node)) {
        const called = calls.get(node);
        if (called) for (const returned of outputs.get(called) ?? []) visit(returned);
      } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) visit(node.expression);
      else if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) visit(declaration(node));
    }
    visit(start);
    return result;
  }

  for (const node of nodes) {
    const parent = node.parent;
    if (ts.isPropertyDeclaration(node) && node.initializer
      && !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)) {
      addEdge(edges, node.initializer, parent);
    }
    if (ts.isNewExpression(node)) {
      const cls = checker.getTypeAtLocation(node).getSymbol()?.valueDeclaration;
      if (cls && ts.isClassLike(cls)) {
        addEdge(constructions, cls, node);
        addEdge(edges, cls, node);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const fn = owner.get(node);
      if (fn && ts.isConstructorDeclaration(fn)) addEdge(edges, node.right, fn.parent);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)
      || calls.has(node) || referenceCalls?.has(node)) {
      const known = calls.get(node);
      const expr = ts.isTaggedTemplateExpression(node) ? node.tag
        : 'expression' in node ? node.expression as ts.Expression : undefined;
      const resolved = referenceCalls ? [...referenceCalls.get(node) ?? []]
        : known && isBody(known) ? [known] : expr ? [...implementations(expr)] : [];
      if (!referenceCalls && ts.isCallExpression(node)) {
        const signature = checker.getResolvedSignature(node)?.declaration;
        const parent = signature?.parent;
        if (signature?.getSourceFile().isDeclarationFile && parent && ts.isInterfaceDeclaration(parent)
          && ['Array', 'ReadonlyArray', 'ArrayConstructor', 'Set', 'ReadonlySet', 'Map', 'ReadonlyMap']
            .includes(parent.name.text)) {
          node.arguments.forEach((arg, i) => {
            const formal = signature.parameters[i];
            if (formal && checker.getNonNullableType(checker.getTypeAtLocation(formal))
              .getCallSignatures().length) resolved.push(...implementations(arg));
          });
        }
      }
      for (const target of resolved) {
        addEdge(targets, target, node);
        if (target === known || canCarry(node)) addEdge(edges, target, node);
      }
      // 関数型の引数・辞書から取り出した関数は、実体が分からない場合を残す。
      if (!resolved.length && known && canCarry(node) && !isBody(known)) opaqueDispatch.add(node);
      if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) continue;
      if (!canCarry(node)) continue;
      for (const argument of node.arguments ?? []) addEdge(edges, argument, node);
      if (ts.isPropertyAccessExpression(node.expression)) addEdge(edges, node.expression.expression, node);
    } else if (ts.isIdentifier(node)) {
      const target = declaration(node);
      if (target && !isBody(target) && owner.get(target) === owner.get(node)) addEdge(edges, target, node);
    } else if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) {
      if (node.initializer) addEdge(edges, node.initializer, node);
    } else if (ts.isShorthandPropertyAssignment(node)) addEdge(edges, node.name, node);
    else if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)
      || ts.isConditionalExpression(node)) {
      const children = ts.isConditionalExpression(node) ? [node.whenTrue, node.whenFalse] : runtimeChildren(node);
      for (const child of children) addEdge(edges, child, node);
    } else if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node)
      || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)
      || ts.isSpreadAssignment(node) || ts.isSpreadElement(node)) addEdge(edges, node.expression, node);
    else if ((ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) && canCarry(node)) {
      addEdge(edges, node.expression, node);
    } else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.EqualsToken]
      .includes(node.operatorToken.kind)) {
      addEdge(edges, node.right, node);
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) addEdge(edges, node.left, node);
    } else if (ts.isBindingElement(node)) {
      const root = node.parent.parent;
      if (ts.isVariableDeclaration(root) || ts.isBindingElement(root)) addEdge(edges, root, node);
    }
    if (parent && ts.isForOfStatement(parent) && node === parent.expression) {
      if (ts.isVariableDeclarationList(parent.initializer)) {
        for (const item of parent.initializer.declarations) addEdge(edges, node, item);
      }
    }
  }
  // 変更されたローカルの配列・変数が戻り値になれば、その中で作った診断も戻る。
  for (const node of nodes) {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) continue;
    if (!['push', 'unshift', 'add', 'set'].includes(accessName(node.expression, checker) ?? '')) continue;
    const target = declaration(node.expression.expression);
    for (const arg of node.arguments) {
      if (inspect.direct(checker.getTypeAtLocation(arg))) {
        collectionWrites.add(node);
        addEdge(edges, arg, node);
        const enclosing = owner.get(node);
        if (enclosing) addEdge(edges, node, enclosing);
      }
    }
    if (target && owner.get(node) === owner.get(target)) {
      for (const arg of node.arguments) addEdge(edges, arg, target);
    }
  }
  for (const [decl, values] of writes) for (const value of values) addEdge(edges, value, decl);
  for (const [fn, values] of outputs) for (const value of values) {
    addEdge(edges, value, fn);
  }
  return { edges, targets, opaqueDispatch, inspect, collectionWrites, constructions };
}
export type Relations = ReturnType<typeof valueRelations>;
