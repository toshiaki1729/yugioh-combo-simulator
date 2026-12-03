import type { Catalog, RestrictionDefinition, SummonMethod } from '../catalog/definitions';
import type { NodeId, Player } from '../identifiers';
import { matchesRecord } from '../decoding/recordEquality';
import { checkSelector } from '../judgment/checkSelector';
import { findPendingDisposal } from './negatedCardActivation';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import type { ActiveRestriction } from './operations';
import { isRestrictionSource } from './fieldEntry';
import { failOperation } from './operationMessages';
import type { ClauseOutcome } from '../history/history';
import type { LocatedCard } from '../state/cards';

/** 場に残る間の制約は発生元の登場を確かめ、場の継続効果の適用先は現在の支配者から求める。 */
export function getActiveRestrictions(state: GameState) {
  const active: ActiveRestriction[] = [];
  for (const rule of state.restrictions) {
    const { starts, duration, affectedSide } = rule.definition;
    if (duration !== 'whileFaceUp' && duration !== 'whileOnField') {
      active.push(rule);
      continue;
    }
    if (!isField(rule.source.location)) continue;
    const { occurrenceId } = rule.source.location;
    const source = state.cards.find(card => isField(card.location)
      && card.location.occurrenceId === occurrenceId);
    if (!source || !isField(source.location) || findPendingDisposal(state, source)) continue;
    const { location, instanceId } = source;
    if (duration === 'whileFaceUp' && location.face !== 'up') continue;
    if (starts !== 'fieldEntry') {
      active.push(rule);
      continue;
    }
    const zones = rule.definition.sourceZones;
    if (zones && !zones.includes(location.zone)) continue;
    if (state.negatedEffects.some(({ occurrence }) => occurrence.occurrenceId === occurrenceId)) {
      continue;
    }
    let player = location.controller;
    if (affectedSide === 'other') player = player === 'self' ? 'opponent' : 'self';
    active.push({ ...rule, source: { instanceId, location }, player });
  }
  return active;
}

/** 特殊召喚には融合召喚などの各種召喚と、別の方法として扱う召喚を含める。 */
export function matchesSummonMethod(methods: readonly SummonMethod[], method?: SummonMethod,
  treatedAs?: SummonMethod) {
  return methods.some(value => value === method || value === treatedAs
    || (value === 'special' && method !== 'normal'));
}

/** 禁止条件に合っても、例外のどれかに合えばその操作を行える。 */
export function checkRestrictions(state: GameState, catalog: Catalog, actor: Player,
  source: LocatedCard, action: RestrictionDefinition['action'], _evaluator: string,
  method?: SummonMethod, treatedAs?: SummonMethod) {
  const card = state.cards.find(entry => entry.instanceId === source.instanceId);
  if (!card) return failOperation('instance-not-in-origin', source.instanceId);
  let uncertain;
  for (const rule of getActiveRestrictions(state)) {
    const def = rule.definition;
    if (rule.player !== actor || def.action !== action) continue;
    if (def.action === 'summon' && def.methods && !matchesSummonMethod(def.methods, method,
      treatedAs)) {
      continue;
    }
    const test = (selector: typeof def.forbidden) =>
      checkSelector(state, selector, card, catalog, rule.player, rule.source);
    const forbidden = test(def.forbidden);
    if (forbidden?.status === '条件を満たさない') continue;
    const exceptions = (def.exceptAny ?? []).map(test);
    if (exceptions.some(result => !result)) continue;
    const unknown = forbidden ?? exceptions.find(result => result?.status === '情報不足');
    if (!unknown) return failOperation('restriction-violated', card.instanceId);
    uncertain ??= unknown;
  }
  return uncertain;
}

/** 制約の開始時点と発生元を、実際に処理している手順に結び付ける。 */
export function startRestriction(state: GameState, rule: ActiveRestriction, actor: Player,
  nodeId: NodeId, phase: ClauseOutcome['phase'], linkSource: LocatedCard | undefined,
  before: GameState['cards'], _evaluator: string) {
  const { definition, source } = rule;
  const card = state.cards.find(entry => entry.instanceId === source.instanceId);
  const invalid = () => failOperation('restriction-record-invalid', rule.id, ['restriction']);
  const issuer = definition.starts === 'fieldEntry' && isField(source.location)
    ? source.location.controller : actor;
  const hasPlayer = definition.affectedSide === 'other' ? issuer !== rule.player
    : issuer === rule.player;
  if (!card || !hasPlayer || rule.startsAt !== nodeId
    || state.restrictions.some(r => r.id === rule.id)) {
    return invalid();
  }
  if (definition.starts === 'fieldEntry') {
    const entry = source.location;
    if (!isField(entry) || (definition.sourceZones && !isRestrictionSource(entry, definition))
      || !matchesLocation(card.location, entry)
      || before.some(({ location }) => isField(location)
        && location.occurrenceId === entry.occurrenceId
        && isRestrictionSource(location, definition))
      || state.restrictions.some(rule => isField(rule.source.location)
        && rule.source.location.occurrenceId === entry.occurrenceId
        && matchesRecord(rule.definition, definition))) {
      return invalid();
    }
  } else {
    const milestone = definition.starts === 'activation' ? 'activation' : 'resolution';
    if (phase !== milestone || !linkSource || linkSource.instanceId !== source.instanceId
      || !matchesLocation(linkSource.location, source.location)) return invalid();
  }
  if (definition.duration === 'whileOnField' || definition.duration === 'whileFaceUp') {
    if (!isField(card.location) || !isField(source.location)
      || card.location.occurrenceId !== source.location.occurrenceId
      || (definition.duration === 'whileFaceUp' && card.location.face !== 'up')) return invalid();
  }
  state.restrictions = [...state.restrictions, rule];
}

/** 明示的な失効記録も、制約の期限とチェーン・手番に合う場合だけ適用する。 */
export function expireRestriction(state: GameState, id: string, _evaluator: string,
  phase?: ClauseOutcome['phase'], actor?: Player) {
  if (!phase) return failOperation('operation-unsupported', 'expireRestriction');
  const rule = state.restrictions.find(item => item.id === id);
  const turnEnds = phase === 'turnEnd' && !state.chain && !state.window
    && !state.pendingTriggers.length && state.turnPlayer === actor;
  const chainEnds = phase === 'chainClose' && !state.window
    && state.chain?.links.every(entry => entry.status === 'resolved');
  const expired = (turnEnds && rule?.definition.duration === 'endOfTurn')
    || (chainEnds && rule?.definition.duration === 'endOfChain');
  if (!expired) return failOperation('restriction-record-invalid', id);
  state.restrictions = state.restrictions.filter(item => item !== rule);
}
