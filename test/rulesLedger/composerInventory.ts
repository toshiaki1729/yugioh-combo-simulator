import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

function parse(path: string) {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}

function members(type: ts.TypeNode): ts.TypeNode[] {
  if (ts.isParenthesizedTypeNode(type)) return members(type.type);
  if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) return type.types.flatMap(members);
  return [type];
}

function readType(path: string, name: string) {
  const declaration = parse(path).statements.find((node): node is ts.TypeAliasDeclaration =>
    ts.isTypeAliasDeclaration(node) && node.name.text === name);
  if (!declaration) throw Error(`${path}#${name}`);
  return members(declaration.type);
}

function literals(types: readonly ts.TypeNode[]) {
  return types.map(type => {
    if (!ts.isLiteralTypeNode(type) || !ts.isStringLiteral(type.literal)) {
      throw Error(`Unclassified composer vocabulary: ${type.getText()}`);
    }
    return type.literal.text;
  });
}

function discriminants(types: readonly ts.TypeNode[]) {
  return types.flatMap(type => {
    if (!ts.isTypeLiteralNode(type)) {
      throw Error(`Unclassified composer type: ${type.getText()}`);
    }
    return type.members.flatMap(member => {
      if (!ts.isPropertySignature(member) || !member.type) return [];
      const { name } = member;
      const isKind = (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === 'kind';
      return isKind ? literals(members(member.type)) : [];
    });
  });
}

export function readComposerVocabulary() {
  const draft = 'src/moves/draftTypes.ts';
  const questions = readType(draft, 'QuestionKind');
  const choices = discriminants(readType('src/core/catalog/definitions.ts', 'ChoiceDefinition'));
  const references = questions.filter(type => ts.isIndexedAccessTypeNode(type));
  if (references.map(type => type.getText()).join() !== "ChoiceDefinition['kind']") {
    throw Error('Unclassified question type reference');
  }
  return {
    requests: discriminants(readType(draft, 'DraftRequest')).sort(),
    procedures: literals(readType('src/moves/procedureChoices.ts', 'ProcedureKind')).sort(),
    questions: [...literals(questions.filter(type => !ts.isIndexedAccessTypeNode(type))),
      ...choices].sort(),
    completions: discriminants(readType(draft, 'DraftCompletion')).sort(),
  };
}

const boundaries = new Set([
  'applyNode', 'commitPlayerAction', 'commitMoveDraft', 'startActionRecording', 'record',
  'recordDefinedStep', 'recordDescribed', 'startBookFork', 'publishBookFork', 'commitChoiceFork',
  'commitBookDraft', 'commitBookAction', 'previewActionEdit', 'prepareActionEdit',
  'publishActionEdit', 'recordLanding', 'recordBookLanding', 'recordLandingFacts',
  'rejudgeBranch', 'replayBranch', 'replayRevisionPath', 'finish', 'storeSession',
  'commitOpenAction', 'createForkArchive', 'prepareBareProcedure', 'applyNegatedResolution',
  'classifyLinkResolution', 'updateBookSession', 'undoPlayerAction', 'previewBookDeletion',
]);

function readCallName(node: ts.CallExpression) {
  const expression = node.expression;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
}

// 位置の行番号に依存せず、同じ関数からの呼び出しの増減も検出する。
export function readCompletionSites() {
  const sites: Record<string, number> = {};
  for (const file of readdirSync('src/moves').filter(name => name.endsWith('.ts')).sort()) {
    const source = parse(`src/moves/${file}`);
    function visit(node: ts.Node, enclosing: string) {
      if (ts.isFunctionDeclaration(node) && node.name) enclosing = node.name.text;
      if (ts.isCallExpression(node)) {
        const name = readCallName(node);
        if (name && boundaries.has(name)) {
          const key = `${file}#${enclosing} → ${name}`;
          sites[key] = (sites[key] ?? 0) + 1;
        }
      }
      ts.forEachChild(node, child => visit(child, enclosing));
    }
    visit(source, '<module>');
  }
  return sites;
}
