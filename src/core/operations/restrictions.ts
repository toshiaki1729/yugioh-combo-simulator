import type { Catalog, RestrictionDefinition, SummonMethod }
  from '../catalog/definitions';
import type { InstanceId, NodeId, Player } from '../identifiers';
import { matchesRecord } from '../decoding/recordEquality';
import { checkSelector } from '../judgment/checkSelector';
import { findPendingDisposal } from './negatedCardActivation';
import { stateChecks, type GameState } from '../state/gameState';
import { findFieldOccurrence, hasOccurrenceNegation, isField, matchesLocation }
  from '../state/locations';
import type { ActiveRestriction } from './operations';
import { isRestrictionSource } from './fieldEntry';
import { failOperation, failUnknownFact, type OperationFailure } from './operationMessages';
import type { ClauseOutcome } from '../history/history';
import type { CardIdentity, LocatedCard, Location } from '../state/cards';
import { listCopyAlternatives } from '../state/copyAlternatives';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';
import { resolveOperationCard } from '../state/recordedSelection';
import { compareRecordedReferences } from '../state/recordedCards';
import { matchRestrictionSource } from './restrictionSource';

/** 場に残る間の制約は発生元の登場を確かめ、場の継続効果の適用先は現在の支配者から求める。 */
export function getActiveRestrictions(state: GameState, evaluator = CURRENT_EVALUATOR_VERSION) {
  const active: ActiveRestriction[] = [];
  for (const rule of state.restrictions) {
    const { starts, duration, affectedSide } = rule.definition;
    if (duration !== 'whileFaceUp' && duration !== 'whileOnField') {
      active.push(rule);
      continue;
    }
    if (!isField(rule.source.location)) continue;
    const { occurrenceId } = rule.source.location;
    // 制約の継続は旧版でも登場 ID で判断する。
    const source = findFieldOccurrence(state, { instanceId: rule.source.instanceId, occurrenceId },
      CURRENT_EVALUATOR_VERSION);
    if (!source || !isField(source.location)
      || findPendingDisposal(state, source, evaluator)) continue;
    const { location, instanceId } = source;
    if (duration === 'whileFaceUp' && location.face !== 'up') continue;
    if (starts !== 'fieldEntry') {
      active.push(rule);
      continue;
    }
    const zones = rule.definition.sourceZones;
    if (zones && !zones.includes(location.zone)) continue;
    if (hasOccurrenceNegation(state, source, CURRENT_EVALUATOR_VERSION)) continue;
    let player = location.controller;
    if (affectedSide === 'other') player = player === 'self' ? 'opponent' : 'self';
    active.push({ ...rule, source: { instanceId, location }, player });
  }
  return active;
}

/** 候補ごとに同じ制約を参照しても、判定には一度だけ記録する。 */
export function recordRestrictionChecks(state: GameState, rules: readonly ActiveRestriction[]) {
  const checks = state[stateChecks];
  if (checks) {
    for (const { id, startsAt } of rules) {
      checks.set('restriction:' + id, { kind: 'restriction', id, startsAt });
    }
  }
  return rules;
}

/** 特殊召喚には融合召喚などの各種召喚と、別の方法として扱う召喚を含める。 */
export function matchesSummonMethod(methods: readonly SummonMethod[], method?: SummonMethod,
  treatedAs?: SummonMethod) {
  return methods.some(value => value === method || value === treatedAs
    || (value === 'special' && method !== 'normal'));
}

/** 行為者と手札に加える側が異なる場合も、移動先を限定した制約は受け手で照合する。 */
export function matchesMoveRestriction(rule: ActiveRestriction, actor: Player,
  recipient?: Player) {
  const { definition, player } = rule;
  return definition.action === 'move' && player === (definition.to ? recipient : actor);
}

/** 禁止や例外の判定が発生元の個体またはその素材を参照するか調べる。 */
export function referencesRestrictionSource({ definition }: ActiveRestriction) {
  return [definition.forbidden, ...definition.exceptAny ?? []].some(selector =>
    selector.relation === 'effectSource' || selector.relation === 'itsMaterial');
}

/** 禁止条件に合っても、例外のどれかに合えばその操作を行える。 */
export function checkRestrictions(state: GameState, catalog: Catalog, actor: Player,
  source: LocatedCard, action: RestrictionDefinition['action'], evaluator: string,
  method?: SummonMethod, treatedAs?: SummonMethod, to?: Location) {
  const current = isEvaluatorAtLeast(evaluator, '7');
  const card = current && isField(source.location) ? findFieldOccurrence(state,
    { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId }, evaluator)
    : state.cards.find(entry => entry.instanceId === source.instanceId);
  if (!card) return failOperation('instance-not-in-origin', source.instanceId);
  const active = getActiveRestrictions(state, evaluator).filter(rule => action === 'move'
    ? matchesMoveRestriction(rule, actor, to?.zone === 'hand' ? to.player : undefined)
    : rule.player === actor && rule.definition.action === action
      && !(rule.definition.action === 'activate' && rule.definition.appliesTo === 'target'));
  if (!current) {
    return checkRestrictionsForCopy(state, catalog, card, active, method, treatedAs,
      undefined, evaluator);
  }
  if (!active.length) return;
  const references = new Set(active.filter(referencesRestrictionSource)
    .map(rule => rule.source.instanceId));
  const failures = listCopyAlternatives(state, actor, card, references)
    .map(({ aliases, identity }) => checkRestrictionsForCopy(state, catalog,
      identity ? { ...card, identity } : card, active, method, treatedAs, aliases, evaluator));
  if (failures.length && failures.every(issue => issue?.status === '条件を満たさない')) {
    return failures[0];
  }
  const uncertain = failures.find(issue => issue?.status === '情報不足');
  if (uncertain) return uncertain;
  const isMixed = failures.some(issue => issue);
  if (isMixed) {
    return failUnknownFact(source.instanceId, 'copyRestriction', ['card', 'instanceId']);
  }
}

/**
 * 禁止と例外を同じ候補について照合する。未確定の例外では禁止を確定しない。
 * match は一致なら undefined、不一致または不足した事実があればその診断を返す。
 */
export function checkRestrictionSelectors<T>(forbidden: T, exceptions: readonly T[],
  match: (selector: T) => OperationFailure | undefined, reject: () => OperationFailure) {
  const prohibition = match(forbidden);
  if (prohibition?.status === '条件を満たさない') return;
  const permitted = exceptions.map(match);
  if (permitted.some(result => !result)) return;
  return prohibition ?? permitted.find(result => result?.status === '情報不足') ?? reject();
}

/** 発動元の制限とは別に、選択する対象が受ける保護を照合する。 */
export function checkTargetRestrictions(state: GameState, catalog: Catalog, actor: Player,
  card: LocatedCard & { identity: CardIdentity }, evaluator: string) {
  const rules = getActiveRestrictions(state, evaluator).filter(({ player, definition }) =>
    player === actor && definition.action === 'activate' && definition.appliesTo === 'target');
  return checkRestrictionsForCopy(state, catalog, card, rules, undefined, undefined,
    undefined, evaluator);
}

/** 一つの配置で確認できる発生元を使って制約を照合する。 */
export function checkRestrictionsForCopy(state: GameState, catalog: Catalog,
  card: LocatedCard & { identity: CardIdentity }, rules: readonly ActiveRestriction[],
  method?: SummonMethod, treatedAs?: SummonMethod, aliases?: ReadonlySet<InstanceId>,
  evaluator = '7', original?: InstanceId): OperationFailure | undefined {
  let uncertain;
  recordRestrictionChecks(state, rules);
  for (const rule of rules) {
    const def = rule.definition;
    if (def.action === 'summon' && def.methods && !matchesSummonMethod(def.methods, method,
      treatedAs)) {
      continue;
    }
    function testRule(sameCard: boolean) {
      const source = sameCard ? { ...rule.source, instanceId: card.instanceId } : rule.source;
      const matchesCopy = (selector: typeof def.forbidden) => selector.relation !== 'effectSource'
        || (!aliases && original === undefined) || sameCard;
      return checkRestrictionSelectors(def.forbidden, def.exceptAny ?? [], selector => {
        if (!matchesCopy(selector)) return failOperation('selector-mismatch', card.instanceId);
        return checkSelector(state, selector, card, catalog, rule.player, source,
          undefined, undefined, undefined, evaluator);
      }, () => failOperation('restriction-violated', card.instanceId));
    }
    const match = (aliases || original !== undefined) && [def.forbidden, ...def.exceptAny ?? []]
      .some(selector => selector.relation === 'effectSource')
      ? matchRestrictionSource(state, card, rule.source, evaluator, aliases, original) : undefined;
    let issue = testRule(match?.kind === 'same');
    if (match?.kind === 'undecidable' && testRule(true)?.status !== issue?.status) {
      issue = { ok: false, status: '情報不足', diagnostic: match.finding };
    }
    if (issue?.status === '条件を満たさない') return issue;
    uncertain ??= issue;
  }
  return uncertain;
}

function matchesRestrictionSource(state: GameState, source: LocatedCard, link: LocatedCard,
  card: LocatedCard, evaluator: string) {
  if (!matchesLocation(link.location, source.location)) return false;
  if (link.instanceId === source.instanceId) return true;
  if (!isEvaluatorAtLeast(evaluator, '7') || !isField(link.location)) return false;
  const active = findFieldOccurrence(state, { instanceId: link.instanceId,
    occurrenceId: link.location.occurrenceId }, evaluator);
  return active ? active === card
    : compareRecordedReferences(state, link.instanceId, source.instanceId) === 'same';
}

/** 制約の開始時点と発生元を、実際に処理している手順に結び付ける。 */
export function startRestriction(state: GameState, rule: ActiveRestriction, actor: Player,
  nodeId: NodeId, phase: ClauseOutcome['phase'], linkSource: LocatedCard | undefined,
  before: GameState['cards'], evaluator: string) {
  const { definition, source } = rule;
  const resolved = resolveOperationCard(state, source.instanceId, evaluator);
  if (!resolved.ok) return resolved;
  const card = resolved.card;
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
    if (phase !== milestone || !linkSource
      || !matchesRestrictionSource(state, source, linkSource, card, evaluator)) return invalid();
  }
  if (definition.duration === 'whileOnField' || definition.duration === 'whileFaceUp') {
    if (!isField(card.location) || !isField(source.location)
      || card.location.occurrenceId !== source.location.occurrenceId
      || (definition.duration === 'whileFaceUp' && card.location.face !== 'up')) return invalid();
  }
  state.restrictions = [...state.restrictions, { ...rule,
    source: { ...source, instanceId: card.instanceId } }];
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
