import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { makeVerdictProgram, producerKey, sourcePath } from './verdictProgram.ts';
import { collectSemanticVerdicts } from './verdictSemanticInventory.ts';
import { isBody, type Site } from './verdictFlow.ts';
import { getInventoryRole } from './verdictRoles.ts';
import { readVerdictBoundaries } from './verdictBoundaries.ts';

const failureCalls = new Set([
  'failNode', 'failOperation', 'failUnknownFact', 'failDeckOperation', 'failPlacement',
  'failRoute', 'failResponse', 'checkReservedInstance',
]);
const judgmentCalls = new Set([
  'describePlayerProcessing', 'describeBinding', 'describeActivation', 'describeNegation',
  'describeAppliedClause', 'describeReplacement', 'judgeBinding', 'judgeFieldEntries',
]);
const localFailureCalls = new Map([
  ['handActivationPlacement.ts:invalidPlacement', 'hand-activation-placement'],
  ['fieldEntry.ts:failMissingEntry', 'field-entry-missing'],
  ['takeDeckTop.ts:failMissingOutcome', 'deck-outcome-invalid | layout-history-unknown'],
  ['checkArchiveIndex.ts:reportMissing', 'missing-entry'],
  ['checkArchiveIndex.ts:checkId', 'missing-entry'],
  ['checkArchiveIndex.ts:check', 'missing-entry'],
]);
const verdictFiles = new Set([
  'src/core/archive/rebindDefinitions.ts', 'src/core/archive/rejudgeBranch.ts',
  'src/core/judgment/checkSelector.ts', 'src/core/route/recheckRevision.ts',
  'src/core/route/replayBranch.ts', 'src/core/route/routeMessages.ts', 'src/moves/routeSession.ts',
]);
const messageFiles = new Set([
  'src/core/history/historyMessages.ts', 'src/core/operations/operationMessages.ts',
  'src/core/decoding/messages.ts', 'src/core/history/responseMessages.ts',
]);
const recordedIds: Record<string, string> = JSON.parse(
  readFileSync('test/rulesLedger/verdictProducerIds.json', 'utf8'),
);

function belongsToAudit(file: string) {
  return verdictFiles.has(file) || /^src\/core\/(history|operations|manual|decoding)\//u.test(file)
    || /^src\/core\/.*\/decode[^/]*\.ts$/u.test(file)
    || /^src\/core\/archive\/(readArchive|checkArchiveIndex|resolveIdentities)\.ts$/u.test(file);
}

function getName(node: ts.Node): string | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name) {
    return node.name.getText();
  }
}

function getOwner(node: ts.Node): string {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) || (ts.isVariableDeclaration(current)
      && ts.isIdentifier(current.name) && current.initializer
      && (ts.isArrowFunction(current.initializer) || ts.isFunctionExpression(current.initializer)))) {
      const name = getName(current);
      if (name) return name;
    }
  }
  return 'module';
}

function getGuard(node: ts.Node): string {
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isIfStatement(parent) && current !== parent.expression) {
      return `${current === parent.elseStatement ? 'else ' : ''}${parent.expression.getText()}`;
    }
    if (ts.isConditionalExpression(parent) && current !== parent.condition) {
      return `${current === parent.whenFalse ? 'else ' : ''}${parent.condition.getText()}`;
    }
    if (ts.isCaseClause(parent)) return `case ${parent.expression.getText()}`;
    if (ts.isDefaultClause(parent)) return 'default';
    if (ts.isFunctionDeclaration(parent) || ts.isArrowFunction(parent)) break;
  }
  return '';
}

function getTokens(node: ts.Node): string[] {
  const children = node.getChildren();
  return children.length ? children.flatMap(getTokens) : [node.getText()].filter(Boolean);
}

function getAnchor(node: ts.Node, file: string, owner: string, name: string,
  semantic = false) {
  const context: unknown[] = [];
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isIfStatement(parent) || ts.isConditionalExpression(parent)) {
      const condition = ts.isIfStatement(parent) ? parent.expression : parent.condition;
      const part = current === condition ? 'condition'
        : (ts.isIfStatement(parent) ? current === parent.elseStatement : current === parent.whenFalse)
          ? 'false' : 'true';
      context.push([part, getTokens(condition)]);
    } else if (ts.isCaseClause(parent) || ts.isDefaultClause(parent)) {
      const selection = getTokens(parent.parent.parent.expression);
      context.push(ts.isCaseClause(parent)
        ? ['case', getTokens(parent.expression), selection] : ['default', selection]);
    } else if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
      context.push(['loop', getTokens(parent.initializer), getTokens(parent.expression)]);
    } else if (semantic && ts.isVariableDeclaration(parent)) {
      context.push(['variable', getTokens(parent.name)]);
    } else if (semantic && ts.isPropertyAssignment(parent)) {
      context.push(['property', getTokens(parent.name)]);
    } else if (semantic && ts.isCallExpression(parent)) {
      const index = parent.arguments.findIndex(argument => argument === current);
      if (index >= 0) context.push(['argument', getTokens(parent.expression), index]);
    } else if (semantic && ts.isTryStatement(parent)) {
      context.push(['try', current === parent.tryBlock ? 'body'
        : current === parent.catchClause ? 'catch' : 'finally']);
    }
    if (ts.isFunctionLike(parent)) break;
  }
  const tokens = semantic && ts.isFunctionLike(node) && 'body' in node
    ? node.getChildren().filter(child => child !== node.body).flatMap(getTokens) : getTokens(node);
  return createHash('sha256').update(JSON.stringify([file, owner, name, tokens, context]))
    .digest('hex').slice(0, 16);
}

function getPriorExits(node: ts.Node) {
  const guards: unknown[] = [];
  function hasExit(node: ts.Node): boolean | undefined {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node)
      || ts.isContinueStatement(node) || ts.isBreakStatement(node)) return true;
    return ts.forEachChild(node, hasExit);
  }
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isFunctionLike(parent)) break;
    if (!ts.isBlock(parent) && !ts.isCaseClause(parent) && !ts.isDefaultClause(parent)) continue;
    for (const statement of parent.statements) {
      if (statement === current) break;
      if (!ts.isIfStatement(statement)) continue;
      const thenExits = !!hasExit(statement.thenStatement);
      const elseExits = !!statement.elseStatement && !!hasExit(statement.elseStatement);
      if (thenExits || elseExits) guards.push(getTokens(statement));
    }
  }
  return guards;
}

function isDecodeSource(file: string, source: ts.SourceFile) {
  return file === 'src/core/decoding/decoder.ts'
    || /from ['"][^'"]*decoding\/messages['"]/u.test(source.text);
}

function readImports(source: ts.SourceFile) {
  const aliases = new Map<string, string>();
  const namespaces = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause
      || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.set(bindings.name.text, statement.moduleSpecifier.text);
      continue;
    }
    for (const { name, propertyName } of bindings.elements) {
      if (propertyName) aliases.set(name.text, propertyName.text);
    }
  }
  return { aliases, namespaces };
}

function getCallName(expression: ts.Expression, imports: ReturnType<typeof readImports>) {
  if (ts.isIdentifier(expression)) return imports.aliases.get(expression.text) ?? expression.text;
  if (!ts.isPropertyAccessExpression(expression) || !ts.isIdentifier(expression.expression)) return;
  const from = imports.namespaces.get(expression.expression.text);
  if (!from) return;
  return expression.name.text;
}

function isMessageDeclaration(node: ts.PropertyAssignment) {
  const wrapper = node.parent.parent;
  const declaration = ts.isAsExpression(wrapper) ? wrapper.parent : wrapper;
  return ['messages', 'historyCardMessages', 'operationCardMessages', 'responseMessages']
    .includes(getName(declaration) ?? '');
}

function numberArgument(expression: ts.Expression) {
  if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)
    && expression.expression.text === 'Number' && expression.arguments.length === 1) {
    return expression.arguments[0];
  }
}

function isVersionComparison(node: ts.BinaryExpression) {
  const left = numberArgument(node.left) ?? node.left;
  const leftName = ts.isIdentifier(left) ? left.text
    : ts.isPropertyAccessExpression(left) && getTokens(left.expression).join('') === 'node.versions'
      ? left.name.text : undefined;
  if (leftName !== 'version' && leftName !== 'evaluator' && leftName !== 'input') return false;
  const right = node.right;
  return (numberArgument(right) !== undefined
    || (ts.isIdentifier(right) && /(?:[vV]ersion|SAVE_FORMAT_VERSION)$/u.test(right.text))
    || (ts.isStringLiteral(right) && /^\d+$/u.test(right.text)))
    && /^(?:>=|<=|<|>|===|!==)$/u.test(node.operatorToken.getText());
}

function getObjectProducer(node: ts.ObjectLiteralExpression, file: string) {
  const properties = new Map(node.properties.flatMap(property => {
    if (!property.name) return [];
    const name = ts.isStringLiteral(property.name) ? property.name.text : property.name.getText();
    return [[name, property] as const];
  }));
  const initializerOf = (name: string) => {
    const property = properties.get(name);
    return property && ts.isPropertyAssignment(property) ? property.initializer : undefined;
  };
  const valueOf = (name: string) => initializerOf(name)?.getText();
  const diagnostic = initializerOf('diagnostic') ?? initializerOf('finding');
  const detail = diagnostic && ts.isObjectLiteralExpression(diagnostic)
    ? diagnostic.properties.find(property => property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      && property.name.text === 'code') : undefined;
  const code = detail && (ts.isPropertyAssignment(detail) ? detail.initializer.getText()
    : ts.isShorthandPropertyAssignment(detail) ? detail.name.text : undefined);
  if (properties.has('status') && (properties.has('finding') || properties.has('diagnostic'))) {
    return { kind: 'judgment', name: 'object', code: code ?? 'status' };
  }
  const ok = initializerOf('ok');
  const result = ok && ts.isAsExpression(ok) ? ok.expression : ok;
  if (result?.kind === ts.SyntaxKind.FalseKeyword && properties.has('diagnostic')) {
    return { kind: 'diagnostic', name: 'object', code: code ?? 'diagnostic' };
  }

  const outcome = initializerOf('kind');
  const alternatives = outcome && ts.isConditionalExpression(outcome)
    ? [outcome.whenTrue, outcome.whenFalse] : outcome ? [outcome] : [];
  const verdict = alternatives.find((value): value is ts.StringLiteral => ts.isStringLiteral(value)
    && (value.text === 'undecidable' || value.text === 'disproved'));
  if (verdict) {
    const cause = initializerOf('cause');
    if (verdict.text === 'undecidable' && cause && ts.isStringLiteral(cause)
      && cause.text === 'unsupported') {
      return { kind: 'unverified', name: 'object', code: 'activation-not-evaluated' };
    }
    return { kind: 'condition', name: 'object',
      code: code ?? valueOf('code') ?? valueOf('cause') ?? verdict.text };
  }
  if (file.endsWith('/recordManualProcessing.ts') && valueOf('code') === "'manual-required'") {
    return { kind: 'failure', name: 'object', code: 'manual-required' };
  }
  if (file.endsWith('/recheckManualNode.ts') && properties.has('status')) {
    return { kind: 'review', name: 'object', code: 'status' };
  }
  const status = initializerOf('status');
  if (status && ts.isStringLiteral(status) && node.properties.some(ts.isSpreadAssignment)
    && ['合法', '条件を満たさない', '情報不足', 'ルール上不可能', '自動判定未対応'].includes(status.text)) {
    return { kind: 'judgment', name: 'object', code: 'status' };
  }
  if (properties.has('code') && properties.has('reason') && properties.has('kind')
    && properties.has('facts')) {
    return { kind: 'judgment', name: 'object', code: valueOf('code') ?? 'diagnostic' };
  }
  const diagnosticProperty = ts.isPropertyAssignment(node.parent)
    && ['finding', 'diagnostic'].includes(node.parent.name.getText());
  const decoderShape = ts.isCallExpression(node.parent) && node.parent.expression.getText() === 'object';
  if (properties.has('code') && properties.has('reason') && properties.has('path')
    && !diagnosticProperty && !decoderShape) {
    return { kind: 'diagnostic', name: 'object', code: valueOf('code') ?? 'diagnostic' };
  }
}

function getProducer(node: ts.Node, file: string, decodes: boolean,
  imports: ReturnType<typeof readImports>) {
  if (ts.isCallExpression(node)) {
    const name = getCallName(node.expression, imports);
    if (!name) return;
    const local = localFailureCalls.get(`${file.split('/').at(-1)}:${name}`);
    if (local) return { kind: 'failure', name, code: local };
    if (failureCalls.has(name) || (name === 'fail' && decodes)) {
      const code = name === 'failUnknownFact' ? 'selector-fact-unknown'
        : name === 'failPlacement' ? 'field-slot-invalid'
          : node.arguments[name === 'checkReservedInstance' ? 3 : 0]?.getText();
      if (!code) return;
      return { kind: 'failure', name, code };
    }
    if (judgmentCalls.has(name)) return { kind: 'judgment', name, code: name };
    if (name === 'mismatch' && file.endsWith('/recordManualProcessing.ts')) {
      return { kind: 'failure', name, code: "'manual-clause-mismatch'" };
    }
    if (name === 'fail' && file.endsWith('/bindClauses.ts')) {
      return { kind: 'failure', name, code: node.arguments[0].getText() };
    }
    if (name === 'invalid' && /^src\/core\/(history|operations)\//u.test(file)) {
      return { kind: 'failure', name, code: name };
    }
    if (['isEvaluatorAtLeast', 'usesLegacySpellRules', 'usesResponseRules'].includes(name)) {
      return { kind: 'gate', name, code: name };
    }
  }
  if (ts.isObjectLiteralExpression(node)) {
    return getObjectProducer(node, file);
  }
  if (ts.isReturnStatement(node) && !node.expression && getOwner(node) === 'judgeBinding') {
    return { kind: 'judgment', name: 'return', code: 'no-judgment' };
  }
  if (ts.isPropertyAssignment(node) && node.name.getText() === 'evaluator'
    && ((file.endsWith('/decodeHistory.ts') && node.initializer.getText() === 'readString')
      || node.initializer.getText() === 'CURRENT_EVALUATOR_VERSION')) {
    return { kind: 'gate', name: 'evaluator', code: node.initializer.getText() };
  }
  if (ts.isBinaryExpression(node) && isVersionComparison(node)) {
    return { kind: 'gate', name: 'comparison', code: node.operatorToken.getText() };
  }
}

let baselineProgram: ts.Program | undefined;
let baselineInventory: ReturnType<typeof buildInventory> | undefined;

/** ファイル内の増減を行番号ではなく、関数と判定式で照合します。 */
export function readVerdictProducers(overrides: ReadonlyMap<string, string> = new Map()) {
  baselineProgram ??= makeVerdictProgram(new Map());
  if (!overrides.size) return baselineInventory ??= buildInventory(baselineProgram);
  return buildInventory(makeVerdictProgram(overrides, baselineProgram));
}

function buildInventory(program: ts.Program) {
  const { sites: semantic, index, relations, decisions } = collectSemanticVerdicts(program);
  const files = program.getSourceFiles().filter(source => !source.isDeclarationFile
    && sourcePath(source.fileName).startsWith('src/')).sort((left, right) =>
    sourcePath(left.fileName) < sourcePath(right.fileName) ? -1 : 1);
  const sites = new Map<string, { file: string; owner: string; kind: string; name: string;
    code: string; text: string; guard: string; line: number; anchor: string; priorExits: unknown[];
    semantic?: Site; key: string; wrapperBody?: string; role: 'origin' | 'relay' | 'decider';
    unresolvedCall?: string; callee?: string }>();
  for (const source of files) {
    const file = sourcePath(source.fileName);
    const decodes = isDecodeSource(file, source);
    const imports = readImports(source);
    function add(node: ts.Node, kind: string, name: string, code: string, isSemanticOnly = false) {
      const key = producerKey(source, node);
      const role = semantic.get(key);
      const target = index.calls.get(node);
      const isCall = ts.isCallExpression(node) || ts.isNewExpression(node) || role === 'call';
      const unresolvedCall = isCall && !(target && isBody(target))
        ? '実行する本体を src/ の宣言に一意に結び付けられません。変更の照合だけに使います。' : undefined;
      const callee = isCall && target && isBody(target) ? sourcePath(target.getSourceFile().fileName)
        + '#' + (target.name?.getText() ?? getOwner(target))
        + ':' + (target.getSourceFile().getLineAndCharacterOfPosition(target.getStart()).line + 1)
        : undefined;
      const targetRole = target && semantic.get(producerKey(target.getSourceFile(), target));
      const ledgerRole = getInventoryRole(node, kind, role, target, targetRole, index, decisions);
      const owner = role === 'wrapper' || role === 'decider'
        ? getName(node) ?? getOwner(node) : getOwner(node);
      const stem = file.split('/').at(-1)!.replace(/\.[^.]+$/u, '');
      const group = `V83.${stem}.${owner}.${name}`.replace(/[^A-Za-z0-9.]+/gu, '');
      const anchor = getAnchor(node, file, owner, name, isSemanticOnly);
      const baseId = recordedIds[anchor] ?? `${group}.S${anchor}`;
      if (!isSemanticOnly && sites.has(baseId)) throw new Error(`ambiguous-verdict-anchor: ${baseId}`);
      let id = baseId;
      for (let index = 2; sites.has(id); index++) id = `${baseId}.D${index}`;
      const wrapperBody = role === 'wrapper' || role === 'decider'
        ? createHash('sha256').update(JSON.stringify(getTokens(node))).digest('hex') : undefined;
      sites.set(id, { file, owner, kind, name, code, anchor, key, semantic: semantic.get(key),
        role: ledgerRole, unresolvedCall, callee,
        priorExits: getPriorExits(node), wrapperBody,
        text: node.getText().replace(/\s+/gu, ' '),
        guard: getGuard(node).replace(/\s+/gu, ' '),
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    }
    function visit(node: ts.Node) {
      if (messageFiles.has(file) && ts.isPropertyAssignment(node)
        && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name))
        && isMessageDeclaration(node)) {
        add(node, 'message', 'message', node.name.text);
      } else {
        const legacy = /^(?:src\/core\/|src\/moves\/)/u.test(file)
          && (belongsToAudit(file) || decodes || ts.isCallExpression(node)
            || ts.isBinaryExpression(node) || ts.isObjectLiteralExpression(node));
        const producer = legacy ? getProducer(node, file, decodes, imports) : undefined;
        const inspected = semantic.get(producerKey(source, node));
        if (producer) add(node, producer.kind, producer.name, producer.code);
        else if (inspected) {
          const reference = ts.isCallExpression(node) ? getCallName(node.expression, imports) : undefined;
          add(node, inspected, reference ?? inspected, reference ?? inspected, true);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const ids = new Map([...sites].map(([id, site]) => [site.key, id]));
  const bindings = new Map<string, string[][]>();
  function bind(use: ts.Node, target: ts.Node) {
    const source = use.getSourceFile();
    const file = sourcePath(source.fileName);
    const targetFile = target.getSourceFile();
    const targetId = ids.get(producerKey(targetFile, target));
    if (!targetId) return;
    const name = getName(target);
    const key = name ? [sourcePath(targetFile.fileName), getOwner(target), name] : [targetId];
    const list = bindings.get(file) ?? [];
    list.push([getOwner(use), ...getTokens(use), '->', ...key]);
    bindings.set(file, list);
  }
  for (const [target, uses] of relations.targets) {
    for (const use of uses) {
      if (semantic.has(producerKey(use.getSourceFile(), use))) bind(use, target);
    }
  }
  for (const node of index.nodes) {
    if (!decisions.has(node) || !ts.isIdentifier(node)) continue;
    const target = index.declaration(node);
    if (target) bind(node, target);
  }
  return Object.assign(sites, { bindings, boundaries: readVerdictBoundaries(index, relations) });
}

/** 同じ関数内で判定が入れ替わった場合も、分類を確認し直します。 */
export function digestVerdictProducers(sites: ReturnType<typeof readVerdictProducers>) {
  const grouped = new Map<string, unknown[]>();
  for (const [id, site] of sites) {
    const entries = grouped.get(site.file) ?? [];
    entries.push([id, site.kind, site.anchor, site.priorExits, site.semantic, site.wrapperBody]);
    grouped.set(site.file, entries);
  }
  for (const { file, owner, reason, digest } of sites.boundaries) {
    const entries = grouped.get(file) ?? [];
    entries.push([owner, reason, digest]);
    grouped.set(file, entries);
  }
  for (const [file, references] of sites.bindings) {
    const entries = grouped.get(file) ?? [];
    entries.push(references);
    grouped.set(file, entries);
  }
  return Object.fromEntries([...grouped].map(([file, content]) => {
    return [file, createHash('sha256').update(JSON.stringify(content)).digest('hex')];
  }));
}

/** 行番号と無関係に、未登録・変更・使われなくなった判定箇所を挙げます。 */
export function reconcileVerdictProducers(sites: ReturnType<typeof readVerdictProducers>,
  rowIds: ReadonlySet<string>, digests: Record<string, string>) {
  const current = digestVerdictProducers(sites);
  const errors = [
    ...[...sites.keys()].filter(id => !rowIds.has(id)).map(id => `unclassified-verdict: ${id}`),
    ...[...rowIds].filter(id => !sites.has(id)).map(id => `stale-verdict: ${id}`),
  ];
  for (const file of new Set([...Object.keys(current), ...Object.keys(digests)])) {
    if (current[file] !== digests[file]) errors.push(`changed-verdicts: ${file}`);
  }
  return errors;
}
