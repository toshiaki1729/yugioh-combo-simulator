import ts from 'typescript';
import { producerKey, sourcePath } from './verdictProgram.ts';

export function readJudgmentCalls(program: ts.Program) {
  const checker = program.getTypeChecker();
  const calls = new Map<string, { file: string; line: number; expression: string; args: string[];
    guard: string; target?: string; argumentTypes: string[][] }>();
  for (const source of program.getSourceFiles()) {
    const file = sourcePath(source.fileName);
    if (source.isDeclarationFile || !file.startsWith('src/')) continue;
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) {
        const target = checker.getResolvedSignature(node)?.declaration;
        const args = ts.isTaggedTemplateExpression(node) ? [node.template] : node.arguments ?? [];
        const guards: string[] = [];
        for (let part: ts.Node = node; part.parent && !ts.isFunctionLike(part.parent); part = part.parent) {
          const parent = part.parent;
          if (ts.isIfStatement(parent) && part !== parent.expression) {
            guards.push((part === parent.elseStatement ? 'else ' : '') + parent.expression.getText());
          } else if (ts.isConditionalExpression(parent) && part !== parent.condition) {
            guards.push((part === parent.whenFalse ? 'else ' : '') + parent.condition.getText());
          } else if (ts.isCaseClause(parent)) guards.push('case ' + parent.expression.getText());
        }
        calls.set(producerKey(source, node), { file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          expression: node.getText().replace(/\s+/gu, ' '), guard: guards.join(' && ').replace(/\s+/gu, ' '),
          args: args.map(arg => arg.getText().replace(/\s+/gu, ' ')),
          target: target && producerKey(target.getSourceFile(), target),
          argumentTypes: args.map(arg => {
            const type = checker.getTypeAtLocation(arg);
            return (type.isUnion() ? type.types : [type]).flatMap(t => t.isStringLiteral() ? [t.value] : []);
          }) });
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return calls;
}

interface PathClaim { id: string; callRow?: string }
interface CallSite { guard: string; args: string[] }

// 同じコードや段階を使う別々の枝を、事前に読んだ条件と診断の位置で区別する。
const paths: Record<string, { guard: string; argument: string }> = {
  'K83.replacement.missing': { guard: '!id.trim()', argument: "['replacedBy', 'evidenceId']" },
  'K83.replacement.ambiguous': { guard: 'replacements.length > 1', argument: "['replacedBy']" },
  'K83.response.source': { guard: '!board.cards.some(', argument: 'absent' },
  'K83.response.definition': { guard: '!definition', argument: "failNode('definition-missing'," },
};

export function checkWorkedCallLinks(examples: readonly PathClaim[], calls: Map<string, CallSite>) {
  return Object.entries(paths).flatMap(([id, path]) => {
    const row = examples.find(item => item.id === id)?.callRow;
    const site = row && calls.get(row);
    return site && site.guard.includes(path.guard) && site.args.some(arg => arg.startsWith(path.argument))
      ? [] : [id];
  });
}
