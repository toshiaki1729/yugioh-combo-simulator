import type { Catalog, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { CardIdentity, LocatedCard } from '../state/cards';
import { matchCardAttributes, readCardProperties } from '../state/cardProperties';
import { isField, matchesLocation } from '../state/locations';
import { failUnknownFact, failOperation } from '../operations/operationMessages';
import { findPendingDisposal } from '../operations/negatedCardActivation';
import { listDeclaredNameIds } from '../deck/copyRules';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';

function bindDeclaredName(state: GameState, selector: Selector, name: number, evaluator: string) {
  if (!isEvaluatorAtLeast(evaluator, '7')) {
    const allowed = !selector.konamiIds || selector.konamiIds.includes(name);
    return { ...selector, konamiIds: allowed ? [name] : [] };
  }
  const matches = listDeclaredNameIds(state.rulesContext, name);
  return { ...selector, konamiIds: matches.filter(id =>
    !selector.konamiIds || selector.konamiIds.includes(id)) };
}

function canTargetMonsterForNegation(identity: CardIdentity, catalog: Catalog) {
  const { hasType, isMonster } = readCardProperties(identity, catalog);
  // 元が魔法・罠なら、モンスターゾーンで通常・効果のどちらとして扱うかは元の種類からは決まらない。
  if (isMonster === false) return undefined;
  if (hasType('token')) return false;
  if (hasType('gemini')) return true;
  if (hasType('normal')) return hasType('gemini');
  if (hasType('effect') || (isMonster && hasType('normal', 'token') === false)) return true;
}

function getSelectorSide(state: GameState, { location }: LocatedCard) {
  if ('controller' in location) return location.controller;
  if ('player' in location) return location.player;
  const host = state.cards.find(entry => entry.instanceId === location.host.instanceId)?.location;
  if (host && isField(host)) return host.controller;
}

function checkIdentity(selector: Selector, identity: CardIdentity, state: GameState,
  catalog: Catalog): [string, boolean | undefined][] {
  const checks: [string, boolean | undefined][] = [];
  const identities = identity.kind === 'unresolved' ? identity.candidates.map(id =>
    (state.identitySources ?? state.cards).find(entry => entry.instanceId === id)?.identity)
    : [identity];
  const required = selector.attributes ?? {};
  const keys = Object.keys(required) as (keyof typeof required)[];
  if (!selector.konamiIds && !selector.excludedKonamiIds && !keys.length
    && !selector.forEffectNegation) return checks;
  const candidates = identities.map(card => {
    const facts: [string, boolean | undefined][] = [];
    if (selector.forEffectNegation) {
      facts.push(['monsterTypes', card && canTargetMonsterForNegation(card, catalog)]);
    }
    if (selector.konamiIds) {
      facts.push(['konamiIds', card?.kind === 'known'
        ? selector.konamiIds.includes(card.konamiId) : undefined]);
    }
    if (selector.excludedKonamiIds) {
      facts.push(['konamiIds', card?.kind === 'known'
        ? !selector.excludedKonamiIds.includes(card.konamiId) : undefined]);
    }
    for (const key of keys) {
      const attribute = key === 'hasCompleteMonsterTypes' && required[key]
        ? { monsterTypes: required.monsterTypes, hasCompleteMonsterTypes: true }
        : { [key]: required[key] };
      facts.push([key, card && matchCardAttributes(card, attribute, catalog)]);
    }
    return facts;
  });
  const possible = candidates.filter(facts => facts.every(([, value]) => value !== false));
  if (candidates.length && !possible.length) {
    const shared = candidates[0].find(([key]) => candidates.every(facts =>
      facts.some(([fact, value]) => fact === key && value === false)));
    return [[shared?.[0] ?? 'identity', false]];
  }
  const unknown = possible.flat().find(([, value]) => value === undefined);
  if (unknown) return [unknown];
  if (possible.length && possible.length === candidates.length) return checks;
  const distinguishing = candidates.flat().find(([, value]) => value === false);
  return [[distinguishing?.[0] ?? 'konamiIds', undefined]];
}

/** 選んだ個体の所在・属性・発動元との関係を、その時点の盤面で照合する。 */
export function checkSelector(state: GameState, selector: Selector,
  card: LocatedCard & { identity: CardIdentity },
  catalog: Catalog, actor?: Player, source?: LocatedCard, declaredName?: number,
  triggerSource?: LocatedCard | null, missingSourceFact?: 'zone' | 'face',
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const { location, identity, instanceId } = card;
  if (selector.relation !== 'triggerSource' && findPendingDisposal(state, card)) {
    return failOperation('selector-mismatch', instanceId, ['zone']);
  }
  const checks: [string, boolean | undefined][] = [];
  const isSource = instanceId === source?.instanceId;
  const isZoneUnknown = isSource && missingSourceFact === 'zone';
  checks.push(['zone', isZoneUnknown ? undefined : selector.zones.includes(location.zone)]);
  if (selector.forEffectNegation) {
    const monsterZone = location.zone === 'monster' || location.zone === 'extraMonster';
    checks.push(['negation', isZoneUnknown ? undefined : monsterZone && !state.negatedEffects.some(
      ({ occurrence }) => occurrence.instanceId === instanceId
        && occurrence.occurrenceId === location.occurrenceId)]);
  }
  if (selector.side !== 'either') {
    const side = getSelectorSide(state, card);
    checks.push(['side', side && actor ? (side === actor) === (selector.side === 'actor')
      : undefined]);
  }
  if (selector.face) {
    const hasFace = !(isSource && missingSourceFact === 'face') && 'face' in location;
    checks.push(['face', hasFace ? location.face === selector.face : undefined]);
  }
  const identitySelector = selector.relation === 'declaredName' && declaredName !== undefined
    ? bindDeclaredName(state, selector, declaredName, evaluator) : selector;
  checks.push(...checkIdentity(identitySelector, identity, state, catalog));
  if (selector.relation === 'effectSource') {
    checks.push(['effectSource', source && instanceId === source.instanceId
      && (!isField(source.location) || (isField(location)
        && location.occurrenceId === source.location.occurrenceId))]);
  } else if (selector.relation === 'itsMaterial') {
    const matchesHost = source && location.zone === 'material'
      && location.host.instanceId === source.instanceId;
    checks.push(['effectSource', matchesHost && (missingSourceFact === 'zone' ? undefined
      : isField(source.location) && location.host.occurrenceId === source.location.occurrenceId)]);
  } else if (selector.relation === 'triggerSource') {
    const matches = triggerSource === undefined ? undefined : !!triggerSource
      && instanceId === triggerSource.instanceId && (isField(triggerSource.location)
        ? isField(location) && location.occurrenceId === triggerSource.location.occurrenceId
        : matchesLocation(location, triggerSource.location));
    checks.push(['triggerSource', matches]);
  } else if (selector.relation === 'declaredName' && declaredName === undefined) {
    checks.push([selector.relation, undefined]);
  }
  const mismatch = checks.find(([, match]) => match === false);
  if (mismatch) return failOperation('selector-mismatch', instanceId, [mismatch[0]]);
  const unknown = checks.find(([, match]) => match === undefined);
  if (unknown) return failUnknownFact(instanceId, unknown[0], [unknown[0]]);
}
