import { CURRENT_EVALUATOR_VERSION, DEFAULT_COPY_LIMIT, extraDeckTypes, getCandidates,
  getDeckCopyBudget, getLayouts, isEvaluatorAtLeast, matchCardAttributes,
  matchInstances, type CardAttributes,
  readCardProperties, type Catalog, type GameState, type InstanceId, type Location,
  type Opening, type Player } from '../core';
import type { GoalAlternative, GoalZone } from './routeGoals';

/** 手札や除外の名前が不明なときだけ保存する、当時の視点での同時割り当て。 */
export interface GoalKnowledge {
  slots: readonly { zone?: GoalZone; byOwner: boolean; visible: boolean }[];
  sources: readonly { id: InstanceId; owner: Player | null; konamiId?: number;
    excluded?: readonly number[]; attributes?: CardAttributes; section?: 'main' | 'extra' }[];
  layouts: readonly (readonly (readonly InstanceId[])[])[];
  anonymousLimits: Readonly<Record<number, number>>;
  copyGroupIds?: Readonly<Record<number, number>>;
  viewer: Player;
}

/** 作者がコントロールする場と、それ以外の作者側の領域を選び分ける。 */
export function getGoalZone(location: Location): GoalZone | undefined {
  if ('controller' in location) {
    if (location.controller !== 'self') return;
    return location.zone === 'extraMonster' ? 'monster' : location.zone;
  }
  if (!('player' in location) || location.player === 'opponent') return;
  if (location.zone === 'extra' && location.face === 'down') return;
  if (location.zone !== 'deck' && location.zone !== 'side') return location.zone;
}

/** 場の三つの区分を重複なく数える。 */
export function matchesGoalZone(zone: GoalZone | undefined, wanted: GoalZone) {
  return zone === wanted || (wanted === 'field' &&
    (zone === 'monster' || zone === 'spellTrap' || zone === 'fieldSpell'));
}

/** 裏のカードの実際の割り当てを使わず、各プレイヤーが知っている候補を保存する。 */
export function projectGoalKnowledge(state: GameState, opening: Opening, catalog: Catalog,
  viewer: Player, evaluator = CURRENT_EVALUATOR_VERSION): GoalKnowledge {
  const slots = state.cards.map(({ location, knownTo }) => {
    const visible = knownTo.includes(viewer);
    const byOwner = location.zone === 'banished' && (!visible || location.player === null);
    const zone = byOwner ? 'banished' as const : getGoalZone(location);
    return { ...(zone && { zone }), byOwner, visible };
  });
  const originals = state.identitySources ?? state.cards;
  const extra = new Set(opening.remaining.extra.map(row => row.instanceId));
  const entries = opening.registeredDeck.entries;
  const context = isEvaluatorAtLeast(evaluator, '7') ? state.rulesContext : undefined;
  const copyGroupIds = Object.fromEntries((context?.ruleNameGroups ?? []).flatMap(
    group => group.aliases.map(alias => [alias.konamiId, group.nameId])));
  const ids = new Set([...catalog.cards.map(card => card.konamiId),
    ...(context?.copyLimits ?? []).map(limit => limit.konamiId),
    ...Object.keys(copyGroupIds).map(Number), ...Object.values(copyGroupIds)]);
  const anonymousLimits = Object.fromEntries([...ids].map(id =>
    [id, getDeckCopyBudget(state, id, catalog, evaluator, false)]));
  const sources = originals.map(({ instanceId: id, owner, identity }) => {
    if (identity.kind === 'known') return { id, owner, konamiId: identity.konamiId };
    const excluded = catalog.cards.filter(({ konamiId }) => {
      const named = { kind: 'known', konamiId } as const;
      if (identity.kind === 'anonymous'
        && matchCardAttributes(named, identity.attributes, catalog) === false) return true;
      if (owner !== 'self') return false;
      const section = extra.has(id) ? 'extra' : 'main';
      if (entries[section].some(row => 'konamiId' in row && row.konamiId === konamiId
        && 'certainty' in row && row.certainty === 'exact')) return true;
      const extraType = readCardProperties(named, catalog).hasType(...extraDeckTypes);
      return extraType !== undefined && extraType !== extra.has(id);
    }).map(card => card.konamiId);
    const section = extra.has(id) ? 'extra' as const : 'main' as const;
    return { id, owner, excluded, ...(owner === 'self' && { section }),
      ...(identity.kind === 'anonymous' && { attributes: identity.attributes }) };
  });
  const layouts = state.limitedViews?.includes(viewer)
    ? [state.cards.map(card => getCandidates(card, viewer))]
    : getLayouts(state, viewer).map(layout => layout.domains);
  return { slots, sources, layouts, anonymousLimits, viewer,
    ...(context?.ruleNameGroups && { copyGroupIds }) };
}

type Domains = GoalKnowledge['layouts'][number];
type Source = GoalKnowledge['sources'][number];

/** 着地後に初めて名前を指定したカードも、選択時に分かった属性と元の登録枠を照合する。 */
export function canNameGoalSource(source: Source, goal: GoalAlternative) {
  if (source.excluded?.includes(goal.konamiId)) return false;
  if (!goal.attributes) return true;
  const identity = { kind: 'anonymous', attributes: goal.attributes } as const;
  const catalog = { cards: [], evidence: [] };
  const extra = readCardProperties(identity, catalog).hasType(...extraDeckTypes);
  if (source.section && extra !== undefined && extra !== (source.section === 'extra')) return false;
  return !source.attributes || matchCardAttributes(identity, source.attributes, catalog) !== false;
}

// 指定枚数の異なる元個体を同時に対象の枠へ置けるか、残りの枠も含めて照合する。
function canAssign(domains: Domains, slots: readonly GoalKnowledge['slots'][number][],
  copies: readonly Source[], needed: number, budget: number,
  qualifies: (source: Source, slot: GoalKnowledge['slots'][number]) => boolean) {
  const possible = copies.map(source => ({ source, allowed: new Set(domains.flatMap((row, i) =>
    row.includes(source.id) && qualifies(source, slots[i]) ? [i] : [])) }))
    .filter(row => row.allowed.size);
  const positions = new Set(possible.flatMap(row => [...row.allowed]));
  if (needed > positions.size) return false;
  function search(rows: Domains, start: number, remaining: number, anonymous: number): boolean {
    if (!remaining) return true;
    for (let i = start; i <= possible.length - remaining; i++) {
      const { source, allowed } = possible[i];
      const cost = Number(source.owner === 'self' && source.konamiId === undefined);
      if (cost > anonymous) continue;
      const restricted = rows.map((row, index) => allowed.has(index) ? row
        : row.filter(id => id !== source.id));
      if (matchInstances(restricted) && search(restricted, i + 1, remaining - 1,
        anonymous - cost)) return true;
    }
    return false;
  }
  if (needed > possible.filter(({ source }) => source.owner !== 'self'
    || source.konamiId !== undefined).length + budget) return false;
  return search(domains, 0, needed, budget);
}

/** 一つの履歴で可能な最大枚数と、どの履歴でもある最小枚数を閾値で検査する。 */
export function judgeHiddenCount(facts: GoalKnowledge, goal: GoalAlternative) {
  const { konamiId, zone, count } = goal;
  const named = facts.sources.filter(source => source.konamiId === konamiId);
  const inZone = (source: Source, slot: GoalKnowledge['slots'][number]) =>
    matchesGoalZone(slot.zone, zone) && (!slot.byOwner || source.owner === 'self');
  const visible = (source: Source, slot: GoalKnowledge['slots'][number]) =>
    source.owner === facts.viewer || slot.visible;
  const possibilities = facts.sources.filter(source => source.konamiId === konamiId
    || source.owner !== facts.viewer || (source.konamiId === undefined
      && canNameGoalSource(source, goal)));
  const budget = facts.anonymousLimits[konamiId] ?? DEFAULT_COPY_LIMIT;
  let canReach = false, canMiss = false;
  if (!facts.layouts.length) return 'undecidable';
  for (const domains of facts.layouts) {
    canReach ||= canAssign(domains, facts.slots, possibilities, count, budget,
      (source, slot) => inZone(source, slot) && (!visible(source, slot)
        || source.konamiId === konamiId || (source.konamiId === undefined
          && canNameGoalSource(source, goal))));
    canMiss ||= named.length < count || canAssign(domains, facts.slots, named,
      named.length - count + 1, 0,
      (source, slot) => !inZone(source, slot) || !visible(source, slot));
    if (canReach && canMiss) return 'undecidable';
  }
  if (!canReach) return 'unreached';
  return 'reached';
}
