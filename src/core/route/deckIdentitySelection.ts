import { getDeckOperands } from '../operations/operations';
import type { ExecutableNode } from '../history/history';
import type { BranchPremise } from './route';

type DeckIdentity = Extract<BranchPremise, { kind: 'assumeDeckIdentity' }>;

/** 元個体を選んだ位置を返す。抽選結果の候補に含まれるだけでは選んだことにならない。 */
export function locateDeckIdentitySelection(node: ExecutableNode, premise: DeckIdentity) {
  const { instanceId, selection } = premise;
  for (const [index, clause] of node.clauses.entries()) {
    if (selection && selection.clauseKey !== clause.clauseKey) continue;
    const position = clause.choices.findIndex(choice => 'cards' in choice
      && choice.cards.includes(instanceId)
      && (!selection || selection.choiceKey === choice.choiceKey));
    if (position >= 0) return { index, position };
    if (selection?.choiceKey !== undefined) continue;
    const offset = clause.operations.findIndex(op =>
      getDeckOperands(op, true).some(card => card.instanceId === instanceId));
    if (offset >= 0) return { index, position: clause.choices.length, offset };
  }
}

/** 選択の前までに使った仮定と、手の開始時点から共有する前提を返す。 */
export function getSharedChoicePremises(node: ExecutableNode, index: number, position: number) {
  return node.premises.filter(premise => {
    if (premise.kind !== 'assumeDeckIdentity') return true;
    const use = locateDeckIdentitySelection(node, premise);
    return !use || use.index < index || (use.index === index && use.position < position);
  });
}
