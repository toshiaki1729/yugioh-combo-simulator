import type { Catalog, ChoiceDefinition, EffectClause } from '../catalog/definitions';
import type { ChainLink, RecordedChoice } from './chain';
import type { Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { RecordedOperation } from '../operations/operations';
import { matchCardAttributes } from '../state/cardProperties';
import type { ClauseOutcome, ExecutableNode } from './history';
import { isEvaluatorAtLeast } from './history';
import { findReplacedName, getDeclarationKey, listDeclaredNameIds } from '../deck/copyRules';
import { failNode } from './historyMessages';
import { failOperation, failUnknownFact } from '../operations/operationMessages';

type NameChoice = Extract<ChoiceDefinition, { kind: 'declareName' }>;
type Declaration = Extract<RecordedOperation, { kind: 'declareName' }>;

/** 同じ効果で一つだけ宣言した名前を、後続の選択に渡す。 */
export function getDeclaredChoiceName(choices: readonly RecordedChoice[]) {
  const names = choices.filter(choice => choice.kind === 'declareName');
  return names.length === 1 ? names[0].konamiId : undefined;
}

/** 選んだ名前から発動処理に記録する宣言を作る。 */
export function buildDeclarationOperations(entry: EffectClause, player: Player,
  choices: readonly RecordedChoice[]): Declaration[] {
  return choices.flatMap(choice => {
    if (choice.kind !== 'declareName') return [];
    const definition = entry.choices.find(row => row.key === choice.choiceKey);
    const historyKey = (definition?.kind === 'declareName' && definition.distinctWithin)
      || choice.choiceKey;
    return [{ kind: 'declareName', player, historyKey, konamiId: choice.konamiId }];
  });
}

/** 表示名とルール上の名前が異なる場合は、宣言できる名前を示す。 */
export function checkDeclarationSpelling(state: GameState, konamiId: number,
  evaluator: string) {
  if (!isEvaluatorAtLeast(evaluator, '7')) return;
  const group = findReplacedName(state.rulesContext, konamiId);
  if (!group) return;
  return failOperation('declaration-name-replaced', String(konamiId), ['konamiId'],
    `ルール上の名前「${group.name}」`);
}

/** 宣言済みの履歴と、定義の範囲を候補の表示・確定で同じように照合する。 */
export function checkDeclaredName(choice: NameChoice, record: Declaration, catalog: Catalog,
  node: ExecutableNode, index: number, history: GameState['declarations'], state: GameState,
  link?: ChainLink) {
  const { konamiId, historyKey, player } = record;
  const key = node.clauses[index].clauseKey;
  const path = ['clauses', index, 'choices'];
  const spelling = checkDeclarationSpelling(state, konamiId, node.versions.evaluator);
  if (spelling) return { ...spelling,
    diagnostic: { ...spelling.diagnostic, path, nodeId: node.id, clauseKey: key } };
  if (choice.distinctWithin !== undefined && choice.distinctWithin !== historyKey) {
    return failNode('clause-choice-invalid', node.id, path, key, key);
  }
  const rules = isEvaluatorAtLeast(node.versions.evaluator, '7') ? state.rulesContext : undefined;
  const declaredKey = getDeclarationKey(rules, konamiId);
  if (choice.distinctWithin && history.some(prior => prior.player === player
    && prior.historyKey === historyKey
    && getDeclarationKey(rules, prior.konamiId) === declaredKey
    && (choice.period === 'duel' || prior.turn === state.turn))) {
    return failNode('declaration-repeated', node.id, path, String(konamiId), key);
  }
  const mismatch = () => {
    const issue = failOperation('selector-mismatch', String(konamiId), path);
    return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: node.id, clauseKey: key } };
  };
  const selector = choice.selector;
  if (selector?.konamiIds && !selector.konamiIds.includes(konamiId)) return mismatch();
  const attributes = selector?.attributes ?? {};
  const identity = { kind: 'known', konamiId } as const;
  const match = matchCardAttributes(identity, attributes, catalog);
  if (match === false) return mismatch();
  const source = link && state.cards.find(card => card.instanceId === link.source.instanceId);
  const needsSource = selector?.relation === 'effectSource';
  if (needsSource && source?.identity.kind === 'known'
    && !listDeclaredNameIds(rules, konamiId).includes(source.identity.konamiId)) {
    return mismatch();
  }
  if (match === undefined || (needsSource && source?.identity.kind !== 'known')) {
    const unknown = Object.entries(attributes).find(([field, value]) =>
      matchCardAttributes(identity, { [field]: value }, catalog) === undefined);
    const detail = unknown ? String(konamiId) : link?.source.instanceId ?? node.id;
    const issue = failUnknownFact(detail, unknown?.[0] ?? 'effectSource', path);
    return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: node.id, clauseKey: key } };
  }
}

/** 宣言名の重複と、選択した名前・履歴に追加する名前の一致を支払い前に確認する。 */
export function checkDeclarations(state: GameState, node: ExecutableNode,
  prepared: readonly { index: number; entry?: EffectClause; clause: ClauseOutcome;
    link?: ChainLink }[], catalog: Catalog) {
  const history = [...state.declarations];
  let unknown;
  for (const { index, entry, clause, link } of prepared) {
    const path = ['clauses', index, 'choices'];
    const invalid = () => failNode('clause-choice-invalid', node.id, path,
      clause.clauseKey, clause.clauseKey);
    const names = clause.choices.filter(c => c.kind === 'declareName');
    const records = clause.operations.filter(op => op.kind === 'declareName');
    const hasNameChoice = entry?.choices.some(choice => choice.kind === 'declareName');
    if ((hasNameChoice || names.length) && names.length !== records.length) return invalid();
    for (const [position, op] of records.entries()) {
      const selected = names[position];
      const choice = entry?.choices.find(c => c.key === selected?.choiceKey);
      if (op.player !== node.actor || (selected && selected.konamiId !== op.konamiId)) {
        return invalid();
      }
      const issue = choice?.kind === 'declareName' && checkDeclaredName(choice, op, catalog, node,
        index, history, state, link);
      if (issue && issue.status !== '情報不足') return issue;
      if (issue) unknown ??= issue;
      history.push({ ...op, turn: state.turn });
    }
  }
  return unknown;
}
