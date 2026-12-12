import { expect, it } from 'vitest';
import { applyNode, decodeGameState } from '../../src/core';
import { commitMoveDraft } from '../../src/moves';
import { enterRoute, passWindow, resolveDraw, valueOf } from '../core/helpers/branchRoute';
import { graveyard, hand, move } from '../core/helpers/reducerBoards';
import { beast, fineMelt, litera, medius } from '../fixtures/routes/artmageScenario';
import { describe, findCard, maiden, openTrial, ordinary, resolution } from '../fixtures/trials/trialBook';
import { instance } from './routeChoices';
import { commitDraft } from './windowForkScene';

it('keeps the actual draw result through the response window and clears it on pass', () => {
  const drawn = resolveDraw(enterRoute().route);
  expect(drawn.state.windowEvents).toMatchObject([{
    nodeId: 'node:resolve-draw', actor: 'self', chainId: 'chain:first',
    windowId: drawn.state.window!.id, kind: 'move', method: 'draw',
    instanceId: 'instance:drawn', from: { zone: 'deck', player: 'self' }, to: hand,
  }]);
  expect(passWindow(drawn).state.windowEvents).toBeUndefined();
  expect(valueOf(decodeGameState(JSON.parse(JSON.stringify(drawn.state))))).toEqual(drawn.state);
});

it('keeps an Extra Deck send even if the card moves again, and publishes nothing on refusal', () => {
  const start = openTrial([ordinary, fineMelt, litera, medius, beast], []);
  const active = describe(start, { kind: 'manualActivation', source: instance(start.session, ordinary),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, 'send');
  const card = findCard(active, maiden);
  const sent = move(card, graveyard, 'send', 'effect');
  const banished = { zone: 'banished', face: 'up', player: 'self' } as const;
  const remove = move({ instanceId: card.instanceId, location: graveyard }, banished, 'banish', 'effect');
  function draft(second: typeof remove | typeof sent) {
    return { request: resolution, answers: [{ kind: 'manual', status: 'applied',
      operations: [sent, second], notes: { playerChoice: 'send', evidenceNote: 'send' } }] } as const;
  }
  const { session } = active;
  const before = structuredClone(session.state);
  const result = commitDraft(active, draft(remove));
  const [pass, resolve, close] = result.session.nodes.slice(session.nodes.length).map(row => row.executable);
  const ready = valueOf(applyNode(session.state, pass, session.catalog));
  const snapshot = structuredClone(ready);
  const inChain = valueOf(applyNode(ready, resolve, session.catalog));
  expect(inChain.windowEvents).toBeUndefined();
  const movements = inChain.chainEvents!.filter(event => event.instanceId === card.instanceId);
  expect(movements).toMatchObject([
    { method: 'send', from: { zone: 'extra', face: 'down' }, to: graveyard },
    { method: 'banish', from: graveyard, to: banished },
  ]);
  expect(movements[0].group).not.toBe(movements[1].group);
  expect(valueOf(decodeGameState(JSON.parse(JSON.stringify(inChain))))).toEqual(inChain);
  const closed = valueOf(applyNode(inChain, close, session.catalog));
  expect(closed.chainEvents).toBeUndefined();
  expect(closed.windowEvents!.filter(event => event.instanceId === card.instanceId))
    .toEqual(movements.map(event => ({ ...event, windowId: closed.window!.id })));
  expect(closed).toEqual(result.session.state);

  const bad = { ...resolve, clauses: [{ ...resolve.clauses[0], operations: [sent, sent] }] };
  expect(applyNode(ready, bad, session.catalog)).toMatchObject({ ok: false });
  expect(commitMoveDraft(session, draft(sent))).toMatchObject({ kind: 'refusal' });
  expect(ready).toEqual(snapshot);
  expect(session.state).toEqual(before);
});
