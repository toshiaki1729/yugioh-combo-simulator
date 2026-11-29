import type { InstanceId, Player } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { ChoiceDeckOrigin, RecordedChoice } from '../history/chain';
import { failOperation, type OperationFailure } from '../operations/operationMessages';
import type { GameState } from './gameState';
import { restrictOriginalToSlots } from './identityLayouts';
import { getCandidates } from './instanceAssignments';
import { queryDeckPresence } from './queryDeckPresence';

type Confirmation = { ok: true; value: GameState } | OperationFailure;

function* chooseExcludedCopies(ids: InstanceId[], count: number, start = 0):
  Generator<InstanceId[]> {
  if (count === 0) {
    yield [];
    return;
  }
  for (let i = start; i <= ids.length - count; i++) {
    for (const rest of chooseExcludedCopies(ids, count - 1, i + 1)) yield [ids[i], ...rest];
  }
}

function checkPlayerCopies(state: GameState, player: Player, ids: readonly InstanceId[],
  catalog: Catalog, viewer: Player) {
  const originals = state.identitySources ?? state.cards;
  const slots = new Set(state.cards.flatMap(({ location }, i) =>
    location.zone === 'deck' && location.player === player ? [i] : []));
  const certain: InstanceId[] = [];
  const ambiguous: InstanceId[] = [];
  const counts = new Map<number, number>();
  for (const id of ids) {
    const identity = originals.find(row => row.instanceId === id)?.identity;
    if (identity?.kind !== 'known' || !state.cards.some((card, i) =>
      slots.has(i) && getCandidates(card, 'actual').includes(id))) {
      return failOperation('instance-not-in-origin', id);
    }
    const mayBeOutside = state.cards.some((card, i) => !slots.has(i) &&
      (getCandidates(card, 'actual').includes(id) || getCandidates(card, player).includes(id)));
    if (mayBeOutside) ambiguous.push(id);
    if (mayBeOutside || state.cards.some((card, i) => !slots.has(i)
      && getCandidates(card, viewer).includes(id))) {
      counts.set(identity.konamiId, (counts.get(identity.konamiId) ?? 0) + 1);
    } else certain.push(id);
  }
  for (const [konamiId, count] of counts) {
    const copies = originals.flatMap(row => row.identity.kind === 'known'
      && row.identity.konamiId === konamiId && !certain.includes(row.instanceId)
      ? [row.instanceId] : []);
    // どの「必要枚数 − 1」枚を除いても、同名の別の個体が必ずデッキに残るかを調べる。
    for (const omitted of chooseExcludedCopies(copies, count - 1)) {
      const result = queryDeckPresence(state, konamiId, catalog, player, viewer, undefined,
        [...certain, ...omitted]);
      if (result.presence === 'undetermined') {
        return { ok: false, diagnostic: result.diagnostic, status: result.status } as const;
      }
      if (result.presence === 'absent') {
        const name = catalog.cards.find(card => card.konamiId === konamiId)?.name;
        return failOperation('instance-not-in-origin', String(konamiId), [], name);
      }
    }
  }
  return { ok: true, player, slots, ambiguous } as const;
}

/** 個体を特定する前の盤面で必要枚数を確かめ、その後でデッキに残った個体を選ぶ。 */
export function confirmDeckSelection(state: GameState, origin: ChoiceDeckOrigin,
  ids: readonly InstanceId[], catalog: Catalog, viewer: Player): Confirmation {
  const decks = typeof origin === 'string' ? [origin] : ['self', 'opponent'] as const;
  const checked = [];
  for (const player of decks) {
    const copies = typeof origin === 'string' ? ids : ids.filter((_, i) => origin[i] === player);
    if (!copies.length) continue;
    const result = checkPlayerCopies(state, player, copies, catalog, viewer);
    if (!result.ok) return result;
    checked.push(result);
  }
  for (const { player, ambiguous, slots } of checked) {
    for (const id of ambiguous) {
      const next = { ...state, players: { ...state.players } };
      if (!restrictOriginalToSlots(next, player, id, slots)) {
        return failOperation('instance-not-in-origin', id);
      }
      state = next;
    }
  }
  return { ok: true, value: state };
}

/** 選択時に所在が確定した個体だけ、記録したデッキで再確認する。 */
export function confirmRecordedDeckChoices(state: GameState, choices: readonly RecordedChoice[],
  catalog: Catalog, viewer: Player): Confirmation {
  for (const choice of choices) {
    if (!('cards' in choice) || !choice.fromDeck) continue;
    const next = confirmDeckSelection(state, choice.fromDeck, choice.cards, catalog, viewer);
    if (!next.ok) return next;
    state = next.value;
  }
  return { ok: true, value: state };
}
