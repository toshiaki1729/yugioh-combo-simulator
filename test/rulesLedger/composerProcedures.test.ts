import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { answerMoveDraft, startMoveDraft } from '../../src/moves';
import { inspectAction } from '../moves/chainScene';
import { at, clause, definition, hand, reference, select, withEffects }
  from '../moves/draftScene';
import { findCards } from '../moves/scene';
import { scene } from './basicAuditScene';
import { fieldMonster, fieldSpellTrap, prepareCard } from './activationAuditScene';
import { auditCommit, auditRead, auditRefusal, draftWith } from './composerAuditScene';

const normal = { kind: 'procedure', procedure: 'normal' } as const;
const monsterSet = { kind: 'procedure', procedure: 'monsterSet' } as const;
const spellTrapSet = { kind: 'procedure', procedure: 'spellTrapSet' } as const;

it('[C84.Request.Procedure] [C84.Question.Source] [C84.Question.Slot] [C84.Filter.ProcedureKind] [C84.Filter.ProcedureLocation] [C84.Filter.ProcedureOccupiedSlot] [C84.Complete.Bare] checks Normal Summon and ordinary Set sources and occupied slots', () => {
  const start = scene();
  const [source, occupant, spell] = start.state.cards;
  const route = prepareCard(start, occupant.instanceId, fieldMonster(0));
  expect(auditRead(route, startMoveDraft(normal)).candidates.map(row => row.id))
    .toContain(source.instanceId);
  expect(auditRead(route, startMoveDraft(normal)).candidates.map(row => row.id))
    .not.toContain(spell.instanceId);
  const selected = draftWith(normal, select(source.instanceId));
  const slots = auditRead(route, selected);
  expect(slots.kind).toBe('slot');
  expect(slots.candidates.map(row => row.slot?.zone === 'monster' && row.slot.slot))
    .toEqual([1, 2, 3, 4]);
  const after = auditCommit(route, answerMoveDraft(selected, select('monster/self/1')));
  const node = after.nodes.at(-1)!.executable;
  const clause = node.clauses[0];
  const summon = clause.operations[0];
  if (summon.kind !== 'summon' || summon.to.zone !== 'monster') throw Error('Expected summon');
  expect(summon.to).toMatchObject({ zone: 'monster', slot: 1, face: 'up', position: 'attack' });
  auditRefusal(route, answerMoveDraft(selected, select('monster/self/0')), 'draft-answer-invalid',
    { ...node, clauses: [{ ...clause, operations: [{ ...summon,
      to: { ...summon.to, zone: 'monster', slot: 0 } }] }] },
    'field-slot-occupied');
  auditRefusal(route, draftWith(normal, select(spell.instanceId)), 'draft-answer-invalid',
    { ...node, clauses: [{ ...clause, operations: [{ ...summon, card: at(spell) }] }] },
    'summon-type-invalid');
  const grave = prepareCard(route, source.instanceId, { zone: 'graveyard', player: 'self' });
  auditRefusal(grave, selected, 'draft-no-candidate', { ...node,
    clauses: [{ ...clause, operations: [{ ...summon, card: at(grave.state.cards[0]) }] }],
  }, 'summon-location-invalid');

  const set = auditCommit(route, draftWith(monsterSet,
    select(source.instanceId), select('monster/self/1')));
  expect(set.state.cards.find(card => card.instanceId === source.instanceId)?.location)
    .toMatchObject({ face: 'down', position: 'defense' });
  expect(set.state.players.self.normalSummonsRemaining).toBe(0);

  const setRoute = prepareCard(route, route.state.cards[3].instanceId, fieldSpellTrap(0, 'down'));
  const placing = draftWith(spellTrapSet, select(spell.instanceId), select('spellTrap/self/1'));
  const setSpell = auditCommit(setRoute, placing);
  expect(setSpell.state.cards.find(card => card.instanceId === spell.instanceId)?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'down', slot: 1 });
  expect(setSpell.state.players.self.normalSummonsRemaining).toBe(1);
});

it('[C84.Filter.ProcedureReservedSource] preserves the reserved hand card on both entry paths', () => {
  const clean = scene();
  const reserved = scene(undefined, undefined, [0]);
  const source = reserved.state.cards[0];
  const draft = draftWith(normal, select(source.instanceId), select('monster/self/0'));
  const after = auditCommit(clean, draft);
  const node = after.nodes[0].executable;
  expect(auditRead(reserved, startMoveDraft(normal)).candidates.find(row => row.id === source.instanceId))
    .toMatchObject({ diagnostic: { code: 'reserved-hand-choice' } });
  auditRefusal(reserved, draft, 'reserved-hand-choice', node, 'reserved-hand-choice');
});

it('[C84.Request.SpecialProcedure] [C84.Filter.AuthoredProcedure] [C84.Filter.SpecialSource] [C84.Question.Position] [C84.Complete.AuthoredProcedure] binds the announced self-summon and its face-up form', () => {
  const effect = definition([clause('summon', { kind: 'summon', method: 'special',
    selector: hand,
  }, { phase: 'procedure' })], { konamiId: 90006, domain: 'procedure',
    timing: { phases: ['main1'], opportunity: 'procedure' } });
  const route = withEffects(scene([90006, 90001, 90002, 90003, 90004], [90006]), effect);
  const source = findCards(route, 90006, 'hand')[0];
  const copy = findCards(route, 90006, 'deck')[0];
  const request = { kind: 'specialProcedure' } as const;
  expect(auditRead(route, startMoveDraft(request)).candidates.map(row => row.id))
    .toEqual([source.instanceId]);
  const { draft, questions } = inspectAction(route, request, prompt => {
    if (prompt.kind === 'source') return select(source.instanceId);
    if (prompt.kind === 'slot') return select('monster/self/1');
    if (prompt.kind === 'position') return select('attack');
  });
  expect(questions.find(row => row.kind === 'position')?.candidates.map(row => row.id))
    .toContain('defense');
  const after = auditCommit(route, draft);
  const { executable } = after.nodes[0];
  expect(executable.versions.definitions).toEqual([reference(effect)]);
  const outcome = executable.clauses[0];
  const operation = outcome.operations[0];
  if (operation.kind !== 'summon') throw Error('Expected summon');
  expect(operation.to).toMatchObject({ face: 'up', position: 'attack', slot: 1 });
  auditRefusal(route, draftWith(request, select(copy.instanceId)), 'draft-answer-invalid',
    { ...executable, clauses: [{ ...outcome, operations: [{ ...operation, card: at(copy) }] }] },
    'selector-mismatch');
});

it('[C84.Question.Materials] [C84.Filter.ProcedureLeavingSlot] uses a legal Tribute to open an occupied slot', () => {
  const route = scene([90006, 90001, 90001, 90003, 90004]);
  const [source, tribute, occupant] = route.state.cards;
  const field = prepareCard(prepareCard(route, tribute.instanceId, fieldMonster(0)),
    occupant.instanceId, fieldMonster(1));
  const draft = draftWith(normal, select(source.instanceId));
  expect(auditRead(field, draft)).toMatchObject({ kind: 'materials', minimum: 1, maximum: 1,
    candidates: [{ id: tribute.instanceId }, { id: occupant.instanceId }] });
  const paid = answerMoveDraft(draft, select(tribute.instanceId));
  expect(auditRead(field, paid).candidates.map(row => row.id))
    .toEqual(['monster/self/0', 'monster/self/2', 'monster/self/3', 'monster/self/4']);
  const after = auditCommit(field, answerMoveDraft(paid, select('monster/self/0')));
  const { executable } = after.nodes[0];
  const outcome = executable.clauses[0];
  const operation = outcome.operations[0];
  if (operation.kind !== 'summon' || operation.to.zone !== 'monster') throw Error('Expected summon');
  expect(after.state.cards.find(row => row.instanceId === tribute.instanceId)?.location.zone)
    .toBe('graveyard');
  expect(after.state.cards.find(row => row.instanceId === source.instanceId)?.location)
    .toMatchObject({ zone: 'monster', slot: 0 });
  expect(after.state.cards.find(row => row.instanceId === occupant.instanceId)?.location)
    .toMatchObject({ zone: 'monster', slot: 1 });
  auditRefusal(field, answerMoveDraft(paid, select('monster/self/1')), 'draft-answer-invalid',
    { ...executable, clauses: [{ ...outcome, operations: [
      { ...operation, to: { ...operation.to, zone: 'monster', slot: 1 } },
    ] }] }, 'field-slot-occupied');
});

it('[C84.Filter.FieldEntry] pins a mandatory field-entry effect and rejects a straight summon with the entry clause omitted', () => {
  const effect = definition([clause('entry', { kind: 'restrict', restriction: {
    key: 'entry-lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
    affectedSide: 'other', forbidden: { side: 'actor', zones: ['extra'] },
  } }, { phase: 'procedure' })], { timing: { phases: ['main1'], opportunity: 'continuous' } });
  const route = withEffects(scene(), effect);
  const source = route.state.cards[0];
  const after = auditCommit(route, draftWith(normal, select(source.instanceId), select('monster/self/0')));
  const node = after.nodes[0].executable;
  expect(node.versions.definitions).toEqual([reference(effect)]);
  expect(node.clauses[1]).toMatchObject({ effect: reference(effect), clauseKey: 'entry',
    operations: [{ kind: 'applyRestriction', restriction: { player: 'opponent',
      source: { instanceId: source.instanceId }, startsAt: node.id } }] });
  expect(after.state.restrictions.map(row => row.definition.key)).toEqual(['entry-lock']);
  expect(applyNode(route.state, { ...node, clauses: node.clauses.slice(0, 1) }, route.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-missing' } });
});
