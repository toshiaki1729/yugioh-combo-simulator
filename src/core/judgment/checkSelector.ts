import type { Catalog, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { CardIdentity, LocatedCard } from '../state/cards';
import { extraDeckTypes, getKnownSpellTrapSetZone, lacksMonsterAttribute, matchCardAttributes,
  readCardProperties }
  from '../state/cardProperties';
import { findFieldOccurrence, hasOccurrenceNegation, isField, matchesLocatedOccurrence,
  matchesLocation, matchesOccurrence } from '../state/locations';
import { failUnknownFact, failOperation } from '../operations/operationMessages';
import { findPendingDisposal } from '../operations/negatedCardActivation';
import { checkTargetRestrictions } from '../operations/restrictions';
import { listDeclaredNameIds } from '../deck/copyRules';
import { usesUnavailableTraits } from './selectorVisibility';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';

export { bindMaterialSelector } from './selectorVisibility';

/** 宣言した名前とセレクターの CID の共通部分を確かめる。 */
export function bindDeclaredName(state: GameState, selector: Selector, name: number,
  evaluator: string) {
  if (!isEvaluatorAtLeast(evaluator, '7')) {
    const allowed = !selector.konamiIds || selector.konamiIds.includes(name);
    return { ...selector, konamiIds: allowed ? [name] : [] };
  }
  const matches = listDeclaredNameIds(state.rulesContext, name);
  return { ...selector, konamiIds: matches.filter(id =>
    !selector.konamiIds || selector.konamiIds.includes(id)) };
}

function canTargetMonsterForNegation(identity: CardIdentity | undefined, catalog: Catalog,
  kind: Selector['forEffectNegation']) {
  if (!identity) return;
  const { hasType, isMonster } = readCardProperties(identity, catalog);
  // 元が魔法・罠なら、モンスターゾーンで通常・効果のどちらとして扱うかは元の種類からは決まらない。
  if (isMonster === false) return undefined;
  if (hasType('token')) return false;
  // 効果モンスターを指定する場合、通常モンスター扱いのデュアルは対象外。
  if (kind === 'effectMonster') {
    const isNormal = hasType('gemini', 'normal');
    if (isNormal === undefined) return undefined;
    if (isNormal) return false;
    return hasType('effect');
  }
  if (hasType('gemini')) return true;
  if (hasType('normal')) return hasType('gemini');
  if (hasType('effect') || (isMonster && hasType('normal', 'token') === false)) return true;
}

function getSelectorSide(state: GameState, { location }: LocatedCard, evaluator: string) {
  if ('controller' in location) return location.controller;
  if ('player' in location) return location.player;
  const host = isEvaluatorAtLeast(evaluator, '7')
    ? findFieldOccurrence(state, location.host, evaluator)?.location
    : state.cards.find(entry => entry.instanceId === location.host.instanceId)?.location;
  if (host && isField(host)) return host.controller;
}

function checkNormalSummonEligibility(properties: ReturnType<typeof readCardProperties>) {
  const specialOnly = properties.hasType(...extraDeckTypes, 'ritual', 'special', 'token');
  if (properties.isMonster === false || specialOnly === true) return false;
  if (properties.isMonster && specialOnly === false) return true;
}

/** 所在や発動元を使わず、選択条件とカードの属性を照合する。 */
export function checkSelectorIdentity(selector: Selector, identity: CardIdentity, state: GameState,
  catalog: Catalog, current: boolean): [string, boolean | undefined][] {
  const checks: [string, boolean | undefined][] = [];
  const identities = identity.kind === 'unresolved' ? identity.candidates.map(id =>
    (state.identitySources ?? state.cards).find(entry => entry.instanceId === id)?.identity)
    : [identity];
  const required = selector.attributes ?? {};
  const keys = Object.keys(required) as (keyof typeof required)[];
  const { forEffectNegation } = selector;
  const { minLevel, maxLevel } = current ? selector : {};
  if (!selector.konamiIds && !selector.excludedKonamiIds && !keys.length
    && !forEffectNegation && !selector.forPositionChange && !selector.archetypeGroups
    && minLevel === undefined && maxLevel === undefined
    && !(current && (selector.canNormalSummon !== undefined
      || selector.spellTrapSetZone))) {
    return checks;
  }
  const candidates = identities.map(card => {
    const facts: [string, boolean | undefined][] = [];
    const properties = current && card ? readCardProperties(card, catalog) : undefined;
    if (current && selector.canNormalSummon !== undefined) {
      const canSummon = properties && checkNormalSummonEligibility(properties);
      facts.push(['monsterTypes', canSummon === undefined
        ? undefined : selector.canNormalSummon === canSummon]);
    }
    if (current && selector.spellTrapSetZone) {
      const zone = card && getKnownSpellTrapSetZone(card, catalog);
      facts.push(['zone', properties?.isMonster === true ? false
        : zone && zone === selector.spellTrapSetZone]);
    }
    if (current && selector.forPositionChange) {
      const isLink = properties?.hasType('link');
      facts.push(['monsterTypes', isLink === undefined ? undefined : !isLink]);
    }
    if (forEffectNegation) {
      facts.push(['monsterTypes', canTargetMonsterForNegation(card, catalog, forEffectNegation)]);
    }
    for (const group of current ? selector.archetypeGroups ?? [] : []) {
      const memberships = group.map(archetype => card && matchCardAttributes(card,
        { archetypes: [archetype] }, catalog));
      const matches = memberships.includes(true) || (memberships.includes(undefined)
        ? undefined : false);
      facts.push(['archetypes', matches]);
    }
    if (selector.konamiIds) {
      facts.push(['konamiIds', card?.kind === 'known'
        ? selector.konamiIds.includes(card.konamiId) : undefined]);
    }
    if (selector.excludedKonamiIds) {
      facts.push(['konamiIds', card?.kind === 'known'
        ? !selector.excludedKonamiIds.includes(card.konamiId) : undefined]);
    }
    if (minLevel !== undefined || maxLevel !== undefined) {
      const level = properties?.attributes?.level;
      const matches = level === undefined ? undefined
        : level >= (minLevel ?? -Infinity) && level <= (maxLevel ?? Infinity);
      facts.push(['level', properties && lacksMonsterAttribute('level', properties)
        ? false : matches]);
    }
    for (const key of keys) {
      const attribute = key === 'hasCompleteMonsterTypes' && required[key]
        ? { monsterTypes: required.monsterTypes, hasCompleteMonsterTypes: true }
        : { [key]: required[key] };
      const lacksAttribute = properties && (key !== 'linkArrows' || required.linkArrows?.length)
        && lacksMonsterAttribute(key, properties);
      const matches = lacksAttribute ? false
        : card && matchCardAttributes(card, attribute, catalog);
      facts.push([key, matches]);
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

function checkSelectorRelation(checks: [string, boolean | undefined][], selector: Selector,
  card: LocatedCard, isSource: boolean, evaluator: string, source?: LocatedCard,
  triggerSource?: LocatedCard | null, missingSourceFact?: 'zone' | 'face', declaredName?: number) {
  const { instanceId, location } = card;
  if (selector.relation === 'effectSource') {
    checks.push(['effectSource', source && (isField(source.location)
      ? matchesLocatedOccurrence(card, source, evaluator) : isSource)]);
  } else if (selector.relation === 'itsMaterial') {
    const matchesHost = source && location.zone === 'material'
      && (isEvaluatorAtLeast(evaluator, '7') && isField(source.location)
        ? matchesOccurrence(location.host,
          { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId }, evaluator)
        : location.host.instanceId === source.instanceId);
    checks.push(['effectSource', matchesHost && (missingSourceFact === 'zone' ? undefined
      : isField(source.location) && location.host.occurrenceId === source.location.occurrenceId)]);
  } else if (selector.relation === 'triggerSource') {
    const matches = triggerSource === undefined ? undefined : !!triggerSource
      && (isField(triggerSource.location) ? matchesLocatedOccurrence(card, triggerSource, evaluator)
        : instanceId === triggerSource.instanceId
          && matchesLocation(location, triggerSource.location));
    checks.push(['triggerSource', matches]);
  } else if (selector.relation === 'declaredName' && declaredName === undefined) {
    checks.push([selector.relation, undefined]);
  }
}

/** 選んだ個体の所在・属性・発動元との関係を、その時点の盤面で照合する。 */
export function checkSelector(state: GameState, selector: Selector,
  card: LocatedCard & { identity: CardIdentity },
  catalog: Catalog, actor?: Player, source?: LocatedCard, declaredName?: number,
  triggerSource?: LocatedCard | null, missingSourceFact?: 'zone' | 'face',
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const { location, identity, instanceId } = card;
  const current = isEvaluatorAtLeast(evaluator, '7');
  const isSource = instanceId === source?.instanceId
    || (current && !!source && matchesLocatedOccurrence(card, source, evaluator));
  if (current && usesUnavailableTraits(selector, card, isSource, actor)) {
    return failOperation('selector-mismatch', instanceId, ['face']);
  }
  if (selector.relation !== 'triggerSource' && findPendingDisposal(state, card, evaluator)) {
    return failOperation('selector-mismatch', instanceId, ['zone']);
  }
  const checks: [string, boolean | undefined][] = [];
  if (current && selector.faceUpWhenPublic && (isField(location) || location.zone === 'banished')) {
    checks.push(['face', location.face === 'up']);
  }
  if (current && selector.excludeNamesInOwnGraveyard && identity.kind === 'known') {
    const names = listDeclaredNameIds(state.rulesContext, identity.konamiId);
    const graveyard = state.cards.filter(row => row.location.zone === 'graveyard'
      && row.location.player === actor);
    const sameName: Selector = { zones: ['graveyard'], side: 'actor', konamiIds: names };
    const matches = graveyard.map(row => checkSelectorIdentity(sameName, row.identity,
      state, catalog, current));
    if (matches.some(row => !row.length)) checks.push(['konamiIds', false]);
    else if (matches.some(row => row.some(([, match]) => match === undefined))) {
      checks.push(['konamiIds', undefined]);
    }
  }
  const isZoneUnknown = isSource && missingSourceFact === 'zone';
  checks.push(['zone', isZoneUnknown ? undefined : selector.zones.includes(location.zone)]);
  if (selector.forEffectNegation) {
    const monsterZone = location.zone === 'monster' || location.zone === 'extraMonster';
    checks.push(['negation', isZoneUnknown ? undefined
      : monsterZone && !hasOccurrenceNegation(state, card, evaluator)]);
  }
  if (selector.side !== 'either') {
    const side = getSelectorSide(state, card, evaluator);
    checks.push(['side', side && actor ? (side === actor) === (selector.side === 'actor')
      : undefined]);
  }
  if (selector.face) {
    const isFaceUnknown = isSource && missingSourceFact === 'face';
    const noFace = current ? false : undefined;
    const matchesFace = 'face' in location ? location.face === selector.face : noFace;
    checks.push(['face', isFaceUnknown ? undefined : matchesFace]);
  }
  let identitySelector = selector.relation === 'declaredName' && declaredName !== undefined
    ? bindDeclaredName(state, selector, declaredName, evaluator) : selector;
  if (current && selector.forPositionChange && 'face' in location && location.face === 'down') {
    identitySelector = { ...identitySelector, forPositionChange: false };
  }
  checks.push(...checkSelectorIdentity(identitySelector, identity, state, catalog, current));
  checkSelectorRelation(checks, selector, card, isSource, evaluator, source, triggerSource,
    missingSourceFact, declaredName);
  const mismatch = checks.find(([, match]) => match === false);
  if (mismatch) return failOperation('selector-mismatch', instanceId, [mismatch[0]]);
  const unknown = checks.find(([, match]) => match === undefined);
  if (unknown) return failUnknownFact(instanceId, unknown[0], [unknown[0]]);
  return actor && selector.forTarget
    ? checkTargetRestrictions(state, catalog, actor, card, evaluator) : undefined;
}
