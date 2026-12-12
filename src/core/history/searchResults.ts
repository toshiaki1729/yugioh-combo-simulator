import type { InstanceId } from '../identifiers';
import type { ClauseAction, EffectClause } from '../catalog/definitions';
import type { ClauseOutcome } from './history';
import { usesLegacySpellRules } from './history';

interface DeckRemoval {
  removed: InstanceId[];
  addedToHand: InstanceId[];
}

/** 失敗と記録された節でも、選んだカードが実際にデッキから出た分を数える。 */
export function getDeckRemoval(clause: ClauseOutcome): DeckRemoval | undefined {
  const removed: InstanceId[] = [];
  const addedToHand: InstanceId[] = [];
  for (const op of clause.operations) {
    if (op.kind !== 'move' && op.kind !== 'summon' && op.kind !== 'attach') continue;
    if (op.card.location.zone !== 'deck' || (op.kind === 'move' && op.to.zone === 'deck')) continue;
    removed.push(op.card.instanceId);
    if (op.kind === 'move' && op.reason === 'addToHand' && op.to.zone === 'hand') {
      addedToHand.push(op.card.instanceId);
    }
  }
  if (removed.length) return { removed, addedToHand };
}

/** シャッフルはデッキから出た個体、公開は手札に加えた個体に結び付ける。 */
export function getFollowupCards(action?: ClauseAction, removal?: DeckRemoval) {
  if (action?.kind === 'shuffle') return removal?.removed;
  if (action?.kind === 'reveal' && removal?.addedToHand.length) return removal.addedToHand;
}

/** 一部だけ成功したサーチでは、実際に動いた個体に対する後続処理が残る。 */
export function readClausePrerequisite(entry: EffectClause, applied: ReadonlySet<string>,
  removal?: DeckRemoval, hasDeckRemoval = !!removal) {
  const key = entry.requiresApplied;
  const action = entry.capability === 'supported' ? entry.action : undefined;
  // 複数の節でデッキから選べるときも、実際にデッキから出た場合だけ混ぜる。
  if (action?.kind === 'shuffle' && action.afterDeckRemoval && !hasDeckRemoval) {
    return { enabled: false, followup: undefined };
  }
  const followup = key ? getFollowupCards(action, removal) : undefined;
  return { followup, enabled: !key || applied.has(key) || !!followup?.length };
}

/** デッキから選んだ 1 枚を先に確認した側には、セット先でもその正体が分かる。 */
export function getConfirmedSetViewer(operation: ClauseOutcome['operations'][number],
  prerequisites: ClauseOutcome['operations'], evaluator: string) {
  if (usesLegacySpellRules(evaluator) || operation.kind !== 'move' || operation.reason !== 'place'
    || operation.card.location.zone !== 'deck'
    || (operation.to.zone !== 'spellTrap' && operation.to.zone !== 'fieldSpell')
    || operation.to.face !== 'down') return;
  const shown = prerequisites.filter(op => op.kind === 'reveal');
  if (shown.length === 1 && shown[0].card.instanceId === operation.card.instanceId
    && shown[0].card.location.zone === 'deck') return shown[0].toPlayer;
}

/** 効果の不発と、成立後に必ず行うルール処理を区別する。 */
export function canRecordFailure(entry: EffectClause, isLegacyReplay: boolean) {
  if (entry.capability === 'unsupported') return true;
  const action = entry.action;
  if (isLegacyReplay) return action.kind !== 'restrict';
  if (action.kind === 'shuffle') return !action.ruleDeck && !entry.isMandatory;
  if (action.kind === 'reveal') return !action.recipient;
  return action.kind !== 'restrict';
}
