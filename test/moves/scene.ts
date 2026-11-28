import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { startOpening, type DeckVersion, type GameState, type InstanceId } from '../../src/core';
import { commitPlayerAction, startRouteSession, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';

const rows: CardData[] = [
  { konamiId: 90001, name: '下級', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
  { konamiId: 90002, name: '魔法', kinds: ['spell'], property: 'normal' },
  { konamiId: 90003, name: '罠', kinds: ['trap'], property: 'normal' },
  { konamiId: 90004, name: 'フィールド魔法', kinds: ['spell'], property: 'field' },
  { konamiId: 90005, name: '特殊召喚', kinds: ['monster'], level: 4, monsterTypes: ['special'] },
  { konamiId: 90006, name: '上級', kinds: ['monster'], level: 5, monsterTypes: ['effect'] },
  { konamiId: 90007, name: '最上級', kinds: ['monster'], level: 7, monsterTypes: ['effect'] },
  { konamiId: 90008, name: '振り子', kinds: ['monster'], level: 4, monsterTypes: ['pendulum'] },
  { konamiId: 90101, name: 'リンク', kinds: ['monster'], monsterTypes: ['link'] },
  { konamiId: 90102, name: 'シンクロ', kinds: ['monster'], monsterTypes: ['synchro'] },
  { konamiId: 90103, name: 'エクシーズ', kinds: ['monster'], monsterTypes: ['xyz'] },
];

export const db = createCardDb({ version: 1, generatedAt: 'test', cards: rows,
  specialSummonList: { checkedAt: '2026-11-28', count: 1 } });
export const catalog = assembleCatalog(rows.map(row => row.konamiId), db,
  { cards: [], evidence: [] }).catalog;

export function scene(hand = [90001, 90001, 90002, 90003, 90004], rest = [90008, 90001],
  reserved: number[] = []) {
  const counts = new Map<number, number>();
  for (const id of [...hand, ...rest]) counts.set(id, (counts.get(id) ?? 0) + 1);
  const deck: DeckVersion = { registration: 'full', mainTotal: hand.length + rest.length,
    deckId: 'small', revision: '1', context: { format: 'MD' },
    entries: { main: [...counts].map(([konamiId, copies]) => ({ konamiId, copies })),
      extra: [90101, 90102, 90103].map(konamiId => ({ konamiId, copies: 2 })), side: [] } };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'opening',
    hand: hand.map((konamiId, i) => ({ card: { kind: 'card', konamiId },
      use: reserved.includes(i) ? 'reserved' : 'available' })) }));
  return valueOf(startRouteSession(deck, opening, catalog, db.getCard));
}

export function findCards(session: RouteSession, id: number, zone: GameState['cards'][number]['location']['zone']) {
  return session.state.cards.filter(card => card.identity.kind === 'known' && card.identity.konamiId === id
    && card.location.zone === zone);
}

export const monster = (slot: number) => ({ zone: 'monster', player: 'self', slot } as const);
export const spellTrap = (slot: number) => ({ zone: 'spellTrap', player: 'self', slot } as const);

export function fillMonsters(session: RouteSession, ids: readonly InstanceId[]) {
  return valueOf(commitPlayerAction(session, [({ state, enterField, nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    clauses: [{ clauseKey: 'setup', phase: 'procedure', choices: [], status: 'applied',
      operations: ids.map((instanceId, slot) => ({
        kind: 'summon', method: 'special', materials: [], card: { instanceId,
          location: state.cards.find(card => card.instanceId === instanceId)!.location },
        to: { ...monster(slot), occurrenceId: enterField(instanceId), controller: 'self',
          face: 'up', position: 'attack' },
      })) }],
    checked: 'setup', summary: 'setup',
  })]));
}
