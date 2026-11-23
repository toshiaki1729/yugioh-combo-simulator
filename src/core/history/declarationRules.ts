import type { Catalog, ChoiceDefinition, EffectClause } from '../catalog/definitions';
import type { ChainLink } from './chain';
import type { GameState } from '../state/gameState';
import type { RecordedOperation } from '../operations/operations';
import { matchCardAttributes } from '../state/cardProperties';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { failOperation, describeUnknownFact } from '../operations/operationMessages';

type NameChoice = Extract<ChoiceDefinition, { kind: 'declareName' }>;
type Declaration = Extract<RecordedOperation, { kind: 'declareName' }>;

function checkDeclaredName(choice: NameChoice, record: Declaration, catalog: Catalog,
  node: ExecutableNode, index: number, history: GameState['declarations'], state: GameState,
  link?: ChainLink) {
  const { konamiId, historyKey, player } = record;
  const key = node.clauses[index].clauseKey;
  const path = ['clauses', index, 'choices'];
  if (choice.distinctWithin !== undefined && choice.distinctWithin !== historyKey) {
    return failNode('clause-choice-invalid', node.id, path, key, key);
  }
  if (choice.distinctWithin && history.some(prior => prior.player === player
    && prior.historyKey === historyKey && prior.konamiId === konamiId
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
  if (needsSource && source?.identity.kind === 'known' && source.identity.konamiId !== konamiId) {
    return mismatch();
  }
  if (match === undefined || (needsSource && source?.identity.kind !== 'known')) {
    const unknown = Object.entries(attributes).find(([field, value]) =>
      matchCardAttributes(identity, { [field]: value }, catalog) === undefined);
    const detail = unknown ? String(konamiId) : link?.source.instanceId ?? node.id;
    const issue = failOperation('selector-fact-unknown', detail, path,
      describeUnknownFact(detail, unknown?.[0] ?? 'effectSource'));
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
