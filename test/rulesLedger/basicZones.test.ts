import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { answerMoveDraft, commitBareProcedure, commitMoveDraft, listProcedureSlots,
  startMoveDraft, type DraftAnswer } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { move } from '../core/helpers/reducerBoards';
import { confirm, inspectAction } from '../moves/chainScene';
import { definition, select, withEffects } from '../moves/draftScene';
import { findCards, monster, spellTrap } from '../moves/scene';
import { replayAction, scene } from './basicAuditScene';

it('[B04] distinguishes the fifth Main Monster and Spell/Trap slots from the sixth', () => {
  const route = scene();
  const [card, , , trap] = route.state.cards;
  for (const [source, answer, slot] of [
    [card, { kind: 'normal', card: card.instanceId, materials: [], destination: monster(4) }, monster],
    [trap, { kind: 'spellTrapSet', card: trap.instanceId, destination: spellTrap(4) }, spellTrap],
  ] as const) {
    expect(listProcedureSlots(route, answer.kind, source)).toEqual(Array.from({ length: 5 }, (_, i) => slot(i)));
    const after = valueOf(commitBareProcedure(route, answer));
    const [record] = after.nodes;
    expect(after.state.cards.find(row => row.instanceId === source.instanceId)?.location).toMatchObject(slot(4));
    expect(replayAction(route, after)).toEqual(after.state);
    const before = structuredClone(route.state);
    const unavailable = answer.kind === 'normal' ? { ...answer, destination: monster(5) }
      : { ...answer, destination: spellTrap(5) };
    expect(commitBareProcedure(route, unavailable))
      .toMatchObject({ ok: false, diagnostic: { code: 'field-slot-invalid' } });
    const node = { ...record.executable, clauses: record.executable.clauses.map(clause => ({ ...clause,
      operations: clause.operations.map(op => {
        if (op.kind === 'summon') return { ...op, to: { ...op.to, slot: 5 } };
        if (op.kind === 'move' && op.to.zone === 'spellTrap') {
          return move(op.card, { ...op.to, slot: 5 }, 'place', 'rule');
        }
        return op;
      }) })) };
    expect(applyNode(route.state, node, route.catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'field-slot-invalid' } });
    expect(route.state).toEqual(before);
  }
});

it('[B04.SlotOccupancy] keeps each Field Zone separate and shares the two Extra Monster Zone slots', () => {
  const base = scene();
  const [card] = base.state.cards;
  const [extraMonster] = findCards(base, 90101, 'extra');
  const [fieldSpell] = findCards(base, 90004, 'hand');
  const field = { zone: 'fieldSpell', player: 'self' } as const;
  const owner = 'opponent' as const;
  const knownTo = ['self', owner] as const;
  const visibility = { face: 'up', controller: owner } as const;
  const route = { ...base, state: { ...base.state, cards: [...base.state.cards,
    { owner, knownTo, instanceId: 'instance:other-field' as const, identity: fieldSpell.identity,
      location: { ...visibility, zone: 'fieldSpell' as const, player: owner,
        position: 'spellTrap' as const, occurrenceId: 'occurrence:other-field' as const } },
    { owner, knownTo, instanceId: 'instance:other-extra' as const, identity: extraMonster.identity,
      location: { ...visibility, zone: 'extraMonster' as const, slot: 0,
        position: 'attack' as const, occurrenceId: 'occurrence:other-extra' as const } },
    { owner, knownTo, instanceId: 'instance:other-monster' as const, identity: card.identity,
      location: { ...visibility, ...monster(0), player: owner,
        position: 'attack' as const, occurrenceId: 'occurrence:other-monster' as const } },
  ] } };
  const set = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet', card: fieldSpell.instanceId,
    destination: field }));
  expect(set.state.cards.find(row => row.instanceId === fieldSpell.instanceId)?.location).toMatchObject(field);
  expect(replayAction(route, set)).toEqual(set.state);

  const normal = valueOf(commitBareProcedure(set, { kind: 'normal', card: card.instanceId,
    materials: [], destination: monster(0) }));
  expect(normal.state.cards.find(row => row.instanceId === card.instanceId)?.location).toMatchObject(monster(0));
  expect(replayAction(set, normal)).toEqual(normal.state);
  const slots = listProcedureSlots(normal, 'link', extraMonster).filter(slot => slot.zone === 'extraMonster');
  expect(slots).toEqual([{ zone: 'extraMonster', slot: 1 }]);

  const answer = { kind: 'link', card: extraMonster.instanceId, materials: [card.instanceId],
    destination: { zone: 'extraMonster', slot: 1 }, position: 'attack' } as const;
  const linked = valueOf(commitBareProcedure(normal, answer));
  expect(linked.state.cards.find(row => row.instanceId === extraMonster.instanceId)?.location)
    .toMatchObject(answer.destination);
  expect(replayAction(normal, linked)).toEqual(linked.state);
  const before = structuredClone(normal.state);
  expect(commitBareProcedure(normal, { ...answer, destination: { ...answer.destination, slot: 0 } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied' } });
  const [pass, record] = linked.nodes.slice(normal.nodes.length);
  const state = valueOf(applyNode(normal.state, pass.executable, normal.catalog));
  const original = structuredClone(state);
  const node = { ...record.executable, clauses: record.executable.clauses.map(clause => ({ ...clause,
    operations: clause.operations.map(op => op.kind === 'summon' ? { ...op, to: { ...op.to, slot: 0 } } : op) })) };
  expect(applyNode(state, node, normal.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'field-slot-occupied' } });
  expect(normal.state).toEqual(before);
  expect(state).toEqual(original);
});

it('[B04.OffField] [B04.EmptyExtraZones] treats off-field cards and empty shared slots as outside both fields', () => {
  const base = scene();
  const [source, inGraveyard, banished] = base.state.cards;
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const removed = { zone: 'banished', player: 'self', face: 'up' } as const;
  const knownTo = ['self', 'opponent'] as const;
  const empty = { ...base, state: { ...base.state, cards: base.state.cards.map(card => {
    if (card === inGraveyard) return { ...card, location: graveyard, knownTo };
    if (card === banished) return { ...card, location: removed, knownTo };
    return card;
  }) } };
  const noFieldCards = (side: 'actor' | 'other') => definition([], { conditions: [{ kind: 'absent',
    selector: { side, zones: ['monster', 'extraMonster', 'spellTrap', 'fieldSpell'] } }] });
  expect(new Set(empty.state.cards.map(card => card.location.zone))).toEqual(new Set([
    'hand', 'graveyard', 'banished', 'deck', 'extra',
  ]));
  const request = { kind: 'activation', source: source.instanceId } as const;
  for (const side of ['actor', 'other'] as const) {
    const route = withEffects(empty, noFieldCards(side));
    const active = confirm(route, inspectAction(route, request).draft);
    expect(replayAction(route, active)).toEqual(active.state);
  }

  const route = withEffects(empty, noFieldCards('actor'));
  const [link] = findCards(route, 90101, 'extra');
  const occupy = (controller: 'self' | 'opponent') => ({ ...route, state: { ...route.state,
    cards: route.state.cards.map(card => card !== link ? card : { ...card, owner: controller, knownTo,
      location: { zone: 'extraMonster', controller, slot: 0, face: 'up', position: 'attack',
        occurrenceId: 'occurrence:occupied' } as const }) } });
  const opponent = occupy('opponent');
  const active = confirm(opponent, inspectAction(opponent, request).draft);
  expect(replayAction(opponent, active)).toEqual(active.state);

  const self = occupy('self');
  const before = structuredClone(self.state);
  const attempt = inspectAction(self, request);
  expect(commitMoveDraft(self, attempt.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'activation-condition-unmet' } });
  expect(applyNode(self.state, active.nodes[0].executable, self.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
  expect(self.state).toEqual(before);
});

it('[B04.PendulumZones] activates a face-up Pendulum scale at either end and rejects invalid answers', () => {
  const route = scene([90008, 90001, 90002, 90003, 90004]);
  const [card] = route.state.cards;
  const request = { kind: 'manualActivation', source: card.instanceId,
    description: { domain: 'spellTrap', activation: 'stayOnField' } } as const;
  const notes: DraftAnswer = { kind: 'notes', notes: { playerChoice: 'Ｐゾーンに置きます。',
    evidenceNote: 'Ｐモンスターカードの発動です。' } };
  const draft = (slot: number, position: string) => [select(`spellTrap/self/${slot}`), select(position),
    select('finish'), notes].reduce(answerMoveDraft, startMoveDraft(request));

  for (const slot of [0, 4]) {
    const active = confirm(route, draft(slot, 'pendulum'));
    expect(active.state.cards[0].location).toMatchObject({ ...spellTrap(slot), face: 'up', position: 'pendulum' });
    expect(replayAction(route, active, 'replay')).toEqual(active.state);
  }

  const before = structuredClone(route.state);
  const [record] = confirm(route, draft(0, 'pendulum')).nodes;
  for (const { slot, face, answer } of [{ slot: 1, face: 'up', answer: 'pendulum' },
    { slot: 0, face: 'down', answer: 'down' }] as const) {
    expect(commitMoveDraft(route, draft(slot, answer))).toMatchObject({ kind: 'refusal',
      diagnostic: { code: 'draft-answer-invalid' } });
    const node = { ...record.executable, clauses: record.executable.clauses.map(clause => ({ ...clause,
      operations: clause.operations.map(op => op.kind === 'move' && op.to.zone === 'spellTrap'
        ? move(op.card, { ...op.to, slot, face }, 'place', 'rule') : op) })) };
    expect(applyNode(route.state, node, route.catalog).ok).toBe(false);
    expect(route.state).toEqual(before);
  }
});
