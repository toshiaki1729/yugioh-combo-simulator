import { createHash } from 'node:crypto';
import ts from 'typescript';
import { sourcePath } from './verdictProgram.ts';

// 値の伝播を仮定せず、実装側で選んだ定数も含めて引数の境界を拾う。
export interface ResidualFile {
  digest: string;
  sites: Record<string, string[]>;
}

export const residualLimits = {
  objectArgument: 'オブジェクト型を含む引数では引数と仮引数の対応をたどりません。選択用の定数、フィールド、分割代入にも同じ制限があります。',
  enumCode: '列挙型の宣言とメンバーを調べます。参照した値が診断コードになるかは監査で確かめます。',
  rejectedPromise: 'Promise の拒否理由と、それを受け取る呼び出し側との対応は追跡していません。',
  sharedFlow: '二つの目録は値の伝播、制御依存、選択条件の探索を共有します。目録の一致だけでは両方が見落とした依存に気付けません。',
};

export function searchResidualFiles(program: ts.Program, changedFiles?: ReadonlySet<string>) {
  const checker = program.getTypeChecker();
  const files: Record<string, ResidualFile> = {};
  for (const source of program.getSourceFiles()) {
    const file = sourcePath(source.fileName);
    if (source.isDeclarationFile || !file.startsWith('src/') || (changedFiles && !changedFiles.has(file))) continue;
    const positions = new Map<string, Set<string>>();
    function note(node: ts.Node, family: string) {
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
      const group = positions.get(family) ?? new Set<string>();
      group.add(`${line + 1}:${character + 1}`);
      positions.set(family, group);
    }
    function hasRecord(expression: ts.Node) {
      const type = checker.getTypeAtLocation(expression);
      return (type.isUnion() ? type.types : [type]).some(part => !!(part.flags & ts.TypeFlags.Object)
        && !part.getCallSignatures().length);
    }
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isVariableStatement(node.parent.parent)
        && ts.isSourceFile(node.parent.parent.parent) && hasRecord(node.initializer)) note(node, 'objectArgument');
      if (ts.isParameter(node) && !ts.isIdentifier(node.name)) note(node, 'objectArgument');
      if (ts.isEnumMember(node) || ts.isPropertyAccessExpression(node)
        && checker.getSymbolAtLocation(node.name)?.valueDeclaration?.kind === ts.SyntaxKind.EnumMember) {
        note(node, 'enumCode');
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const target = checker.getResolvedSignature(node)?.declaration;
        if (target && sourcePath(target.getSourceFile().fileName).startsWith('src/')) {
          for (const arg of node.arguments ?? []) {
            if (hasRecord(arg) || ts.isPropertyAccessExpression(arg) || ts.isElementAccessExpression(arg)) {
              note(arg, 'objectArgument');
            }
          }
        }
        const callee = node.expression;
        if ((target && 'name' in target && target.name?.getText() === 'reject')
          || ts.isPropertyAccessExpression(callee) && callee.name.text === 'reject'
          || ts.isElementAccessExpression(callee) && callee.argumentExpression.getText().match(/^['"]reject['"]$/u)
          || ts.isNewExpression(node) && callee.getText() === 'Promise') note(node, 'rejectedPromise');
      }
      if (ts.isThrowStatement(node)) {
        const fn = ts.findAncestor(node, ts.isFunctionLike);
        if (fn && ts.canHaveModifiers(fn) && ts.getModifiers(fn)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)) {
          note(node, 'rejectedPromise');
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    files[file] = { digest: createHash('sha256').update(source.text.replaceAll('\r\n', '\n')).digest('hex'),
      sites: Object.fromEntries([...positions].map(([key, entries]) => [key, [...entries]])) };
  }
  return files;
}

// 行が同じでも定数や条件の内容だけが変わり得るため、変更ファイルの候補をすべて返す。
export function compareResidualFiles(baseline: Record<string, ResidualFile>,
  current: Record<string, ResidualFile>) {
  const changes: string[] = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(current)])) {
    if (baseline[file]?.digest === current[file]?.digest) continue;
    changes.push(`sharedFlow ${file} ${current[file] ? 'review' : 'removed'}`);
    for (const [family, positions] of Object.entries(current[file]?.sites ?? {})) {
      const previous = new Set(baseline[file]?.sites[family] ?? []);
      const added = positions.filter(position => !previous.has(position));
      const existing = positions.filter(position => previous.has(position));
      changes.push(...added.map(position => `new ${family} ${file}:${position}`));
      changes.push(...existing.map(position => `existing ${family} ${file}:${position}`));
    }
  }
  return changes;
}
