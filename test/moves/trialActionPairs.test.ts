import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { graveyard } from '../core/helpers/reducerBoards';
import { academy, beast, burnish, fineMelt, graflare, litera, maecenas, medius }
  from '../fixtures/routes/artmageScenario';
import { placeAcademy } from '../fixtures/trials/terminus';
import { activate, openTrial, resolution } from '../fixtures/trials/trialBook';
import { expectDirectRefusal, expectDraftRefusal, prepareCard } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance, play } from './routeChoices';
import { playBook } from './windowForkScene';

function checkResolution(active: RouteSession, completed: RouteSession) {
  expect(replayAction(active, completed)).toEqual(completed.state);
  const [pass, resolve] = completed.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, pass, active.catalog, 'commit'));
  expect(resolve.lifecycle.kind).toBe('resolve');
  return { passed: { ...active, state }, resolve };
}

it('T1-S03 summons Beast beside Medius and refuses the slot still occupied by Medius', () => {
  const start = openTrial([medius, burnish], [academy, litera, fineMelt]);
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' },
    { source: instance(start.session, medius), slot: 0 });
  const active = activate(summoned, medius, 'on-summon', 'respond').session;
  const recruit = instance(active, beast);
  const done = play(active, resolution, { cards: { select: recruit },
    options: { destination: 'summon' }, slot: 1 });
  const { passed, resolve } = checkResolution(active, done);
  expect(done.state.cards.find(row => row.instanceId === recruit)?.location)
    .toMatchObject({ zone: 'monster', slot: 1 });

  const occupied = inspectAction(active, resolution, question => {
    if (question.kind === 'cards') return select(recruit);
    if (question.kind === 'option') return select('summon');
    if (question.kind === 'slot') return select('monster/self/0');
  });
  expectDraftRefusal(active, occupied.draft, 'draft-answer-invalid');
  const wrong = structuredClone(resolve);
  const summon = wrong.clauses.find(row => row.clauseKey === 'summon')!.operations[0];
  if (summon.kind !== 'summon' || summon.to.zone !== 'monster') throw Error('Expected Beast');
  summon.to.slot = 0;
  expectDirectRefusal(passed, wrong, 'field-slot-occupied');
});

it('T1-S19/S58 Litera recovers Maecenas but cannot recover Medius from the same Graveyard', () => {
  const field = placeAcademy(openTrial([academy, litera, maecenas, medius, burnish], []));
  let board = field.session;
  for (const cid of [maecenas, medius, burnish]) {
    board = prepareCard(board, instance(board, cid), graveyard);
  }
  const active = play(board, { kind: 'activation', source: instance(board, litera) },
    { effect: 'summon-and-recover' });
  const recover = (cid: number) => inspectAction(active, resolution, question => {
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'operand') return select(instance(active, cid));
  }).draft;
  const done = confirm(active, recover(maecenas));
  const { passed, resolve } = checkResolution(active, done);
  expect(done.state.cards.find(row => row.instanceId === instance(active, maecenas))?.location.zone)
    .toBe('hand');
  expectDraftRefusal(active, recover(medius), 'selector-mismatch');
  const wrong = structuredClone(resolve);
  const move = wrong.clauses.find(row => row.clauseKey === 'recover')!.operations[0];
  if (move.kind !== 'move') throw Error('Expected recovery');
  move.card = { ...move.card, instanceId: instance(active, medius) };
  expectDirectRefusal(passed, wrong, 'selector-mismatch');
});

it('T1-S23/S62 and T2-S08/S15 Fine Melt can draw Litera but cannot draw a card already in hand', () => {
  const field = placeAcademy(openTrial([academy, fineMelt, graflare], [beast, medius]));
  const active = activate(field, fineMelt, 'summon-and-draw').session;
  const draw = (cid: number) => inspectAction(active, resolution, question => {
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'drawMode') return select('specified');
    if (question.kind === 'drawCard') return select(instance(active, cid));
  }).draft;
  const done = confirm(active, draw(litera));
  const { passed, resolve } = checkResolution(active, done);
  expect(done.state.cards.find(row => row.instanceId === instance(active, litera))?.location.zone)
    .toBe('hand');
  expectDraftRefusal(active, draw(graflare), 'draft-answer-invalid');
  const wrong = structuredClone(resolve);
  const operation = wrong.clauses.find(row => row.clauseKey === 'draw')!.operations[0];
  if (operation.kind !== 'draw') throw Error('Expected draw');
  operation.results = [{ kind: 'specified', instanceId: instance(active, graflare) }];
  expectDirectRefusal(passed, wrong, 'deck-outcome-invalid');
});
