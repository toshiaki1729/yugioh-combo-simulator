import ts from 'typescript';
import { location, type SourceIndex } from './verdictFlow.ts';
import { sourcePath } from './verdictProgram.ts';

// 型付きの判定以外も含めて照合するため、ソースで確認した版・復号・管理上の出口を指定する。
const versionExpressions = new Set([
  'input===SAVE_FORMAT_VERSION', 'Number(node.versions.evaluator)>=activationConditionsVersion',
  "node.versions.evaluator==='1'", 'Number(node.versions.evaluator)>=materialRuleVersion',
  'Number(node.versions.evaluator)<materialRuleVersion', 'Number(version)>=Number(minimum)',
  'Number(version)>=responseRuleVersion', "version==='1'", "version==='2'",
  'Number(evaluator)>=handChoiceRuleVersion',
]);

export function readReferenceMarkers(index: SourceIndex) {
  const result = new Set<string>();
  for (const n of index.nodes) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)
      && ['messages', 'historyCardMessages', 'operationCardMessages', 'responseMessages'].includes(n.name.text)
      && /src\/core\/(decoding\/messages|history\/(historyMessages|responseMessages)|operations\/operationMessages)\.ts$/u
        .test(sourcePath(n.getSourceFile().fileName))) {
      for (const field of index.checker.getTypeAtLocation(n).getProperties()) {
        const decl = field.valueDeclaration;
        if (decl && ts.isPropertyAssignment(decl) && decl.getSourceFile() === n.getSourceFile()
          && decl.getStart() > n.getStart() && decl.end <= n.end) result.add(location(decl));
      }
    }
    if (ts.isBinaryExpression(n) && versionExpressions.has(n.getText().replace(/\s+/gu, ''))) {
      result.add(location(n));
    }
    if (ts.isPropertyAssignment(n) && n.name.getText() === 'evaluator'
      && ['CURRENT_EVALUATOR_VERSION', 'readString'].includes(n.initializer.getText())) result.add(location(n));
    if (ts.isReturnStatement(n) && !n.expression && index.owner.get(n)?.name?.getText() === 'judgeBinding') {
      result.add(location(n));
    }
    if (ts.isIdentifier(n) && n.parent && ts.isCallExpression(n.parent) && n.parent.expression === n) {
      if (n.text === 'describeAppliedClause' || (n.text === 'check'
        && n.getSourceFile().fileName.endsWith('checkArchiveIndex.ts'))) result.add(location(n.parent));
    }
    if (ts.isIdentifier(n) && ts.isPropertyAssignment(n.parent) && n.parent.initializer === n
      && n.text === 'decodeJudgmentStatus') result.add(location(n.parent.parent));
    if (ts.isStringLiteralLike(n) && n.text === 'failed' && ts.isPropertyAssignment(n.parent)
      && n.parent.name.getText() === 'status' && n.getSourceFile().fileName.endsWith('recheckRevision.ts')) {
      result.add(location(n.parent.parent));
    }
  }
  return result;
}
