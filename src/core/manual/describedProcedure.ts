import type { Catalog } from '../catalog/definitions';
import { matchesRecordedAction } from '../history/bindActions';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome } from '../history/history';
import { checkSelectedCard } from '../history/selectedCard';
import type { Player } from '../identifiers';
import { bindMaterialSelector } from '../judgment/checkSelector';
import { findSummonPolicy } from '../operations/summonPolicy';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { matchesLocation } from '../state/locations';

type Operations = ClauseOutcome['operations'];

// 手動入力では素材を先にリリースできる。保存と再生では召喚の素材にまとめる。
function readRelease(operations: Operations) {
  const [payment, second, third, ...rest] = operations;
  if (rest.length || payment?.kind !== 'move' || payment.replacedBy || payment.placementEffect
    || (payment.cause !== 'cost' && payment.cause !== 'rule')) return;
  const summon = third ?? second;
  if (summon?.kind !== 'summon' || summon.method !== 'special' || summon.treatedAs
    || summon.asMonster) return;
  if (!third) {
    if (summon.materials.length !== 1) return;
    return { payment, summon };
  }
  if (second.kind !== 'move' || second.reason !== 'release' || summon.materials.length
    || (second.cause !== 'cost' && second.cause !== 'rule')) return;
  const material = { card: second.card, to: second.to };
  return { payment, summon: { ...summon, materials: [material] } };
}

/** 支払いと素材を伴う召喚だけを照合し、一致しなければ通常の召喚制限に委ねる。 */
export function matchDescribedProcedure(state: GameState, catalog: Catalog, actor: Player,
  source: LocatedCard, operations: Operations, evaluator = CURRENT_EVALUATOR_VERSION) {
  const card = state.cards.find(row => row.instanceId === source.instanceId);
  const procedure = card && findSummonPolicy(catalog, card.identity)?.procedure;
  if (!procedure || actor !== state.turnPlayer || !procedure.timing.phases.includes(state.phase)
    || procedure.conditions.length || procedure.usage.length) return;
  const [payment, arrival, ...others] = procedure.clauses;
  if (others.length || procedure.clauses.some(entry => entry.phase !== 'procedure'
    || !entry.isMandatory || entry.whenOption || entry.requiresApplied || entry.subjectChoice
    || entry.simultaneousGroup)) return;
  if (payment?.capability !== 'supported' || payment.action.kind !== 'move'
    || payment.action.cause !== 'rule' || payment.choices.length
    || arrival?.capability !== 'supported' || arrival.action.kind !== 'summon') return;
  const action = arrival.action;
  const [choice] = arrival.choices;
  const requirements = action.materials;
  if (!requirements?.releaseAsFusionMaterial || requirements.requiresSource
    || requirements.to !== 'graveyard' || requirements.face || arrival.choices.length !== 1
    || choice.kind !== 'cards' || choice.key !== requirements.choiceKey
    || choice.minimum !== 1 || choice.maximum !== 1) return;
  const described = readRelease(operations);
  if (!described) return;
  const { summon } = described;
  // チェーンを作らない手順の「コスト」は効果によらない支払いを指す。
  const paid = { ...described.payment, cause: payment.action.cause };
  if (summon.card.instanceId !== source.instanceId
    || !matchesLocation(summon.card.location, source.location)) return;
  if (!matchesRecordedAction(payment.action, paid, actor, catalog, procedure, payment, evaluator)
    || !matchesRecordedAction(action, summon, actor, catalog, procedure, arrival, evaluator)) {
    return;
  }
  const failure = checkSelectedCard(state, payment.action.selector, paid.card.instanceId,
    catalog, actor, source, paid.card, undefined, undefined, true, evaluator);
  if (failure) return failure;
  // 支払いで墓地の同名カードなどが変わるため、召喚と素材の条件は召喚直前に調べる。
  const describedMaterialSelector = bindMaterialSelector(choice.selector, arrival, choice.key);
  return { ok: true as const, operations: [paid, summon],
    authority: { summonEffect: procedure, summonAction: action, describedMaterialSelector } };
}
