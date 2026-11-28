import { describe, expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { startOpening, type DeckVersion } from '../../src/core';
import { commitBareProcedure, getTributeCount, listProcedureCards, listProcedureMaterials,
  listProcedurePositions, listProcedureSlots, projectBoard, startRouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fillMonsters, findCards, monster, scene, spellTrap } from './scene';

describe('bare procedures', () => {
  it('changes only the identifiers when a CID changes and uses a changed level for tributes', () => {
    function attempt(konamiId: number, level: number) {
      const data = createCardDb({ version: 1, generatedAt: 'test', specialSummonList: { checkedAt: 'test', count: 0 },
        cards: [{ konamiId, name: '共通', kinds: ['monster'], monsterTypes: ['effect'], level }] });
      const catalog = assembleCatalog([konamiId], data, { cards: [], evidence: [] }).catalog;
      const deck: DeckVersion = { registration: 'full', mainTotal: 5, deckId: 'same', revision: '1',
        context: { format: 'MD' }, entries: { main: [{ konamiId, copies: 5 }], extra: [], side: [] } };
      const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'same',
        hand: Array.from({ length: 5 }, () => ({ use: 'available', card: { kind: 'card', konamiId } })) }));
      const route = valueOf(startRouteSession(deck, opening, catalog, data.getCard));
      return commitBareProcedure(route, { kind: 'normal', card: opening.hand[1].card.instanceId,
        destination: monster(0), materials: [] });
    }
    const first = valueOf(attempt(91001, 4));
    const renamed = valueOf(attempt(92002, 4));
    expect(JSON.stringify(first.nodes).replaceAll('91001', '92002')).toBe(JSON.stringify(renamed.nodes));
    expect(attempt(92002, 5)).toMatchObject({ ok: false, diagnostic: { code: 'tribute-count' } });
  });

  it('sends a Pendulum tribute from the field to the face-up Extra Deck', () => {
    const start = scene([90006, 90002, 90002, 90003, 90004], [90008]);
    const materials = start.opening.remaining.main.map(card => card.instanceId);
    const route = fillMonsters(start, materials);
    const updated = valueOf(commitBareProcedure(route, { kind: 'normal', card: route.opening.hand[0].card.instanceId,
      destination: monster(0), materials }));
    expect(findCards(updated, 90008, 'extra')[0].location).toEqual({ zone: 'extra', face: 'up', player: 'self' });
  });

  it('uses the picked second copy and records core field pins and the unjudged scope', () => {
    const start = scene();
    const cards = listProcedureCards(start, 'normal');
    expect(cards.map(card => card.instanceId)).toEqual(start.opening.hand.slice(0, 2).map(row => row.card.instanceId));
    const result = valueOf(commitBareProcedure(start, { kind: 'normal', card: cards[1].instanceId,
      materials: [], destination: monster(3) }));
    const placed = projectBoard(result).zones.monster[0];
    expect(placed).toMatchObject({ instanceId: cards[1].instanceId, location: { ...monster(3), face: 'up', position: 'attack' } });
    expect(result.nodes[0].executable.fieldEntryOccurrences).toEqual([
      { occurrenceId: (placed.location as { occurrenceId: string }).occurrenceId, definitionIndexes: [] },
    ]);
    expect(result.nodes[0].historical).toMatchObject({ operationsApplied: true, summary: '下級を通常召喚しました。',
      judgment: { status: '自動判定未対応', origin: 'recorded', scope: 'move' } });
    expect(result.state.players.self.normalSummonsRemaining).toBe(0);
  });

  it('sets a monster, a trap and a Field Spell in their selected zones', () => {
    let route = scene();
    const [first, second, , trap, field] = route.opening.hand.map(row => row.card.instanceId);
    route = valueOf(commitBareProcedure(route, { kind: 'monsterSet', card: first, materials: [], destination: monster(0) }));
    expect(projectBoard(route).zones.monster[0].location).toMatchObject({ face: 'down', position: 'defense' });
    expect(commitBareProcedure(route, { kind: 'normal', card: second, materials: [], destination: monster(3) }))
      .toMatchObject({ ok: false, diagnostic: { code: 'normal-summon-exhausted' } });
    route = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet', card: trap, destination: spellTrap(4) }));
    const fieldSlot = { zone: 'fieldSpell', player: 'self' } as const;
    expect(listProcedureSlots(route, 'spellTrapSet', findCards(route, 90004, 'hand')[0])).toEqual([fieldSlot]);
    expect(commitBareProcedure(route, { kind: 'spellTrapSet', card: field, destination: spellTrap(2) }))
      .toMatchObject({ ok: false, diagnostic: { code: 'set-zone' } });
    route = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet', card: field, destination: fieldSlot }));
    expect(projectBoard(route).zones.spellTrap[0].location).toMatchObject({ ...spellTrap(4), face: 'down' });
    expect(projectBoard(route).zones.fieldSpell[0].location).toMatchObject({ ...fieldSlot, face: 'down' });
    expect(route.nodes.map(row => row.executable.actor)).toEqual(['self','opponent','self','opponent','self']);
  });

  it('preserves the core refusals for a special-only or reserved card', () => {
    const route = scene([90005, 90001, 90002, 90003, 90004], [], [1, 2]);
    const [special, reserved, spell] = route.opening.hand.map(row => row.card.instanceId);
    expect(listProcedureCards(route, 'normal').map(card => card.instanceId)).toContain(special);
    expect(commitBareProcedure(route, { kind: 'normal', card: special, destination: monster(0), materials: [] }))
      .toMatchObject({ ok: false, diagnostic: { code: 'summon-type-invalid' } });
    for (const kind of ['normal', 'monsterSet'] as const) {
      expect(listProcedureCards(route, kind).map(card => card.instanceId)).not.toContain(reserved);
      expect(commitBareProcedure(route, { kind, card: reserved, destination: monster(0), materials: [] }))
        .toMatchObject({ ok: false, diagnostic: { code: 'reserved-hand-choice' } });
    }
    expect(listProcedureCards(route, 'spellTrapSet').map(card => card.instanceId)).not.toContain(spell);
    expect(commitBareProcedure(route, { kind: 'spellTrapSet', card: spell, destination: spellTrap(0) }))
      .toMatchObject({ ok: false, diagnostic: { code: 'reserved-hand-choice' } });
    expect(route.nodes).toHaveLength(0);
  });

  it.each([[90006, 1], [90007, 2]])('releases the default count for CID %i on a full field', (id, count) => {
    let route = scene([id, 90003, 90002, 90002, 90004], Array(5).fill(90001));
    const fieldIds = route.opening.remaining.main.map(card => card.instanceId);
    route = fillMonsters(route, fieldIds);
    const card = findCards(route, id, 'hand')[0];
    expect(getTributeCount(route, card)).toBe(count);
    expect(listProcedureMaterials(route).map(row => row.instanceId)).toEqual(fieldIds);
    expect(listProcedureSlots(route, 'normal', card)).toEqual([]);
    const materials = fieldIds.slice(-count);
    const answer = { kind: 'normal', card: card.instanceId, materials, destination: monster(4) } as const;
    expect(commitBareProcedure(route, { ...answer, materials: [] })).toMatchObject({ diagnostic: { code: 'tribute-count' } });
    expect(commitBareProcedure(route, { ...answer, destination: monster(0) })).toMatchObject({ diagnostic: { code: 'field-slot-occupied' } });
    expect(listProcedureSlots(route, 'normal', card, materials)).toEqual(materials.map((_, i) => monster(5 - count + i)));
    route = valueOf(commitBareProcedure(route, answer));
    expect(projectBoard(route).zones.graveyard.map(card => card.instanceId)).toEqual(materials);
    expect(findCards(route, id, 'monster')[0].location).toMatchObject(monster(4));
  });

  it('carries an Xyz stack into the vacated slot, then sends its materials to the graveyard for Link', () => {
    let route = scene();
    const material = route.opening.hand[1].card.instanceId;
    route = valueOf(commitBareProcedure(route, { kind: 'normal', card: material, destination: monster(2), materials: [] }));
    const [first, second] = findCards(route, 90103, 'extra');
    for (const [card, from] of [[second.instanceId, material], [first.instanceId, second.instanceId]] as const) {
      expect(listProcedureSlots(route, 'xyz', first, [from])).toContainEqual(monster(2));
      const destination = route.state.cards.find(row => row.instanceId === from)!.location;
      if (destination.zone !== 'monster') throw new Error('expected material in main monster zone');
      route = valueOf(commitBareProcedure(route, { kind: 'xyz', card, materials: [from], destination, position: 'defense' }));
      const placed = route.state.cards.find(row => row.instanceId === card)!.location;
      expect(placed).toMatchObject({ ...monster(2), position: 'defense', controller: 'self' });
      expect('occurrenceId' in placed && placed.occurrenceId).not.toBe(destination.occurrenceId);
      expect(route.nodes.at(-1)!.historical.summary).toContain('素材の条件は確かめていません。');
    }
    const host = projectBoard(route).zones.monster[0];
    expect(host.instanceId).toBe(first.instanceId);
    expect(host.materials.map(card => card.instanceId)).toEqual([material, second.instanceId]);
    expect(host.materials.every(card => card.location.zone === 'material'
      && card.location.host.instanceId === host.instanceId)).toBe(true);
    const destination = { zone: 'extraMonster', slot: 1 } as const;
    const link = findCards(route, 90101, 'extra')[0];
    const answer = { kind: 'link', card: link.instanceId, materials: [host.instanceId], destination } as const;
    expect(commitBareProcedure(route, { ...answer, position: 'defense' })).toMatchObject({ diagnostic: { code: 'link-position' } });
    route = valueOf(commitBareProcedure(route, { ...answer, position: 'attack' }));
    const board = projectBoard(route);
    expect(board.zones.extraMonster[0]).toMatchObject({ instanceId: link.instanceId, location: destination });
    expect(board.zones.material).toEqual([]);
    expect(board.zones.graveyard).toHaveLength(3);
  });

  it('Synchro Summons in defense and sends a field Pendulum material face-up to Extra', () => {
    let route = scene();
    const ids = route.opening.remaining.main.map(card => card.instanceId);
    route = fillMonsters(route, ids);
    const target = findCards(route, 90102, 'extra')[0];
    expect(listProcedureCards(route, 'synchro')).toHaveLength(6);
    expect(listProcedurePositions('synchro')).toEqual([{ face: 'up', position: 'attack' }, { face: 'up', position: 'defense' }]);
    const answer = { kind: 'synchro', card: target.instanceId, destination: monster(0), position: 'defense', materials: ids } as const;
    expect(commitBareProcedure(route, { ...answer, materials: ids.slice(0, 1) })).toMatchObject({ diagnostic: { code: 'summon-materials-missing' } });
    route = valueOf(commitBareProcedure(route, answer));
    expect(findCards(route, 90008, 'extra')[0].location).toMatchObject({ face: 'up' });
    expect(findCards(route, 90001, 'graveyard')).toHaveLength(1);
    expect(findCards(route, 90102, 'monster')[0].location).toMatchObject({ slot: 0, position: 'defense' });
  });
});
