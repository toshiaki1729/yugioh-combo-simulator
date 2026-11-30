import { matchesRecord } from '../decoding/recordEquality';
import type { InstanceId } from '../identifiers';
import type { GameState, IdentityLayout } from './gameState';
import type { LocatedCard } from './cards';
import { matchInstances } from './instanceAssignments';
import { getLayouts } from './identityLayouts';
import { getLayoutStructure } from './mergeCopyLayouts';

function addLocated(ids: Set<InstanceId>, card?: LocatedCard) {
  if (!card) return;
  ids.add(card.instanceId);
  if (card.location.zone === 'material') ids.add(card.location.host.instanceId);
}

/** 発動元や対象は、リンクの解決処理が終わるまで区別する。 */
export function addLinkReferences(ids: Set<InstanceId>,
  row: NonNullable<GameState['chain']>['links'][number]) {
  addLocated(ids, row.link.source);
  addLocated(ids, row.link.grantSource);
  addLocated(ids, row.permissionSource);
  const permission = row.link.handActivationPermission;
  if (permission) ids.add(permission.source.instanceId);
  for (const selection of row.activationChoices ?? []) {
    selection.targetLocations?.forEach(card => addLocated(ids, card));
    for (const choice of selection.choices) {
      if ('cards' in choice) choice.cards.forEach(id => ids.add(id));
    }
  }
}

/** 枠の属性が同じでも、発動や回数制限が名指しした個体は置き換えられない。 */
export function collectReferencedInstances(state: GameState, liveOnly = false) {
  const ids = new Set(state.reserved);
  for (const row of state.chain?.links ?? []) {
    if (!liveOnly || row.status !== 'resolved') addLinkReferences(ids, row);
    if (row.cleanupSource) ids.add(row.cleanupSource.instanceId);
  }
  for (const trigger of state.pendingTriggers) addLocated(ids, trigger.source);
  for (const restriction of state.restrictions) addLocated(ids, restriction.source);
  for (const row of state.negatedEffects) ids.add(row.occurrence.instanceId);
  for (const row of state.resultOwners ?? []) ids.add(row.resultId);
  for (const { location } of state.cards) {
    if (location.zone === 'material') ids.add(location.host.instanceId);
  }
  const transitions = liveOnly ? [] : state.history?.flatMap(node => node.usageTransitions) ?? [];
  const usages = liveOnly
    ? state.usages.filter(row => row.reservations.length > 0 || row.consumed > 0) : state.usages;
  for (const { subject } of [...usages, ...transitions]) {
    if (subject.scope === 'instance') ids.add(subject.instanceId);
    if (subject.scope === 'occurrence') ids.add(subject.occurrence.instanceId);
  }
  for (const player of Object.values(state.players)) {
    const orders = [player.recordedDeckOrder, ...Object.values(player.deckKnowledgeByViewer)];
    for (const order of orders) {
      order?.knownTop.forEach(id => ids.add(id));
      order?.knownBottom.forEach(id => ids.add(id));
    }
  }
  return ids;
}

/** 入力中の手順が参照する選択は、その手順の処理を終えるまで区別する。 */
export function bindChoiceInstances(state: GameState, ids: readonly InstanceId[]) {
  if (!ids.length) return state;
  const fixed = new Set(state.boundChoiceInstances);
  const sources = state.identitySources ?? state.cards;
  for (const id of ids) {
    if (sources.some(card => card.instanceId === id)) fixed.add(id);
  }
  if (fixed.size === (state.boundChoiceInstances?.length ?? 0)) return state;
  return { ...state, boundChoiceInstances: [...fixed] };
}

// 最初に候補から外れる枠で場合分けし、どの配置にも含まれない割り当てを探す。
function hasUncoveredAssignment(domains: IdentityLayout['domains'],
  layouts: readonly IdentityLayout[], index: number): boolean {
  const target = layouts[index];
  if (!target) return true;
  const prefix = [...domains];
  for (const [slot, row] of domains.entries()) {
    const allowed = target.domains[slot];
    const outside = row.filter(id => !allowed.includes(id));
    if (!outside.length) continue;
    prefix[slot] = outside;
    if (matchInstances(prefix) && hasUncoveredAssignment(prefix, layouts, index + 1)) return true;
    prefix[slot] = row.filter(id => allowed.includes(id));
    if (!prefix[slot].length) break;
  }
  return false;
}

function exchangePreserves(layouts: readonly IdentityLayout[], left: InstanceId,
  right: InstanceId) {
  return layouts.every(layout => {
    if (layout.bindings.some(row => row.includes(left) || row.includes(right))) return false;
    if (layout.domains.every(row => row.includes(left) === row.includes(right))) return true;
    const structure = getLayoutStructure(layout);
    const alternatives = layouts.filter(other => getLayoutStructure(other) === structure);
    const swapped = layout.domains.map(row => row.map(id => {
      if (id === left) return right;
      if (id === right) return left;
      return id;
    }));
    return !hasUncoveredAssignment(swapped, alternatives, 0);
  });
}

/** 各視点の割り当てを入れ替えても、枠・結果の束縛・順序の組が変わらない元個体。 */
export function getExchangeableCopies(state: GameState, id: InstanceId) {
  const copies = new Set([id]);
  if (state.limitedViews?.length) return copies;
  const fixed = collectReferencedInstances(state, true);
  for (const referenced of state.boundChoiceInstances ?? []) fixed.add(referenced);
  if (fixed.has(id)) return copies;
  const sources = state.identitySources ?? state.cards;
  const original = sources.find(card => card.instanceId === id);
  if (!original) return copies;

  const views = (['actual', 'self', 'opponent'] as const).map(view => getLayouts(state, view));
  for (const card of sources) {
    if (fixed.has(card.instanceId) || card.owner !== original.owner
      || !matchesRecord(card.identity, original.identity)) continue;
    if (views.every(layouts => exchangePreserves(layouts, id, card.instanceId))) {
      copies.add(card.instanceId);
    }
  }
  return copies;
}
