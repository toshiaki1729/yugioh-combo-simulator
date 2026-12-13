import type { Catalog, EffectDefinition } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { findEffectDefinition } from '../operations/effectPlacement';
import { checkReservedInstance } from '../operations/moveRules';
import { checkRestrictions } from '../operations/restrictions';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { checkActivationConditions } from './activationConditions';
import { judgeActivationContract } from './activationContract';
import { createQueryLink, type OrderedTrigger } from './chain';
import { CURRENT_EVALUATOR_VERSION, type ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { checkSharedUsageLimit } from './usageRules';

const classes = ['turnMandatory', 'otherMandatory', 'turnOptional', 'otherOptional'] as const;

/** 同じ区分の誘発効果は発動するプレイヤーが順番を選ぶ。 */
export type TriggerClass = typeof classes[number];

function getTriggerClass(isTurn: boolean, isMandatory: boolean): TriggerClass {
  if (isMandatory) return isTurn ? 'turnMandatory' : 'otherMandatory';
  return isTurn ? 'turnOptional' : 'otherOptional';
}

function isTrigger(effect: EffectDefinition) {
  const timing = effect.timing.opportunity;
  return timing === 'trigger' || (Array.isArray(timing) && timing.includes('trigger'));
}

/** 手順の直後とチェーン終了時の盤面から、両者の誘発候補と確定した発動義務を得る。 */
export function listTriggerCandidates(state: GameState, catalog: Catalog) {
  const moved = new Set(state.windowEvents?.map(event => event.instanceId));
  const candidates = [];
  for (const card of state.cards) {
    const { location, instanceId, identity } = card;
    if (identity.kind !== 'known' || location.zone === 'side' || location.zone === 'deck') continue;
    let actor: Player | null = card.owner;
    if (isField(location)) actor = location.controller;
    else if ('player' in location) actor = location.player;
    if (!actor) continue;
    const effects = catalog.cards.find(entry => entry.konamiId === identity.konamiId)?.effects;
    const source = { instanceId, location };
    for (const definition of effects ?? []) {
      if (!isTrigger(definition)) continue;
      const isWrongPhase = !definition.timing.phases.includes(state.phase);
      const condition = checkActivationConditions(state, catalog, definition, actor, source,
        undefined);
      if (condition.kind === 'disproved') continue;
      const reserved = location.zone === 'hand'
        && checkReservedInstance(state, instanceId, [], 'reserved-hand-choice');
      const { konamiId, effectKey, revision, printedLabel, domain } = definition;
      const effect = { konamiId, effectKey, revision, printedLabel, domain };
      if (definition.usage.length && checkSharedUsageLimit(state,
        createQueryLink(state, source, actor, effect), definition, CURRENT_EVALUATOR_VERSION,
        true)) continue;
      const blocked = checkRestrictions(state, catalog, actor, source, 'activate',
        CURRENT_EVALUATOR_VERSION);
      if (blocked?.status === '条件を満たさない') continue;
      const mandatory = definition.activationContract?.obligation === 'mandatory';
      const triggerClass = getTriggerClass(actor === state.turnPlayer, mandatory);
      const isRequired = mandatory && condition.kind === 'satisfied' && !blocked
        && !reserved && !isWrongPhase;
      candidates.push({ card, source, effect, definition, actor, condition, triggerClass,
        isRequired, isWrongPhase, reserved, moved: moved.has(instanceId) });
    }
  }
  return candidates.sort((left, right) =>
    classes.indexOf(left.triggerClass) - classes.indexOf(right.triggerClass)
    || Number(right.moved) - Number(left.moved));
}

/** 強制誘発の省略、重複、条件違反、区分の逆転を同じ候補で照合する。 */
export function checkTriggerOrder(state: GameState, catalog: Catalog, node: ExecutableNode,
  order: readonly OrderedTrigger[]) {
  if (!order.length && !catalog.cards.some(card => card.effects.some(effect =>
    isTrigger(effect) && effect.activationContract?.obligation === 'mandatory'))) return;
  const candidates = listTriggerCandidates(state, catalog);
  const path = ['lifecycle', 'triggerOrder'];
  const requiredTriggers = candidates.filter(row => row.isRequired)
    .map(({ source, effect }) => ({ source, effect }));
  let previous = -1;
  let canCheckBoard = true;
  const selected = new Set<typeof candidates[number]>();
  for (const [index, { source, effect }] of order.entries()) {
    const definition = findEffectDefinition(catalog, effect);
    const row = candidates.find(item => item.source.instanceId === source.instanceId
      && item.definition === definition);
    if (!row || row.isWrongPhase || row.reserved || selected.has(row)
      || classes.indexOf(row.triggerClass) < previous) {
      return failNode('trigger-order-invalid', node.id, [...path, index]);
    }
    if (!index) {
      const condition = checkActivationConditions(state, catalog, row.definition, row.actor,
        source, null);
      if (condition.kind === 'disproved') return { ok: false, status: condition.status,
        diagnostic: { ...condition.finding, nodeId: node.id } } as const;
    }
    // 先に発動した効果のコストなどで盤面が変わる場合は、その発動時に確認する。
    if (canCheckBoard) {
      const link = createQueryLink(state, source, row.actor, effect);
      const result = judgeActivationContract(state, row.definition, link, catalog,
        node.versions.evaluator);
      if (result?.status === '条件を満たさない') return { ok: false, status: result.status,
        diagnostic: { ...result.finding, nodeId: node.id, path: [...path, index] } } as const;
      canCheckBoard = !row.definition.clauses.some(clause => clause.phase === 'activation');
    }
    selected.add(row);
    previous = classes.indexOf(row.triggerClass);
  }
  if (candidates.some(row => row.isRequired && !selected.has(row))) {
    return { ...failNode('trigger-order-invalid', node.id, path), requiredTriggers };
  }
}
