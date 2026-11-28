import { expect, it } from 'vitest';
import { startOpening } from '../../src/core';
import { answerMoveDraft, readMoveDraft, startMoveDraft, startRouteSession } from '../../src/moves';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { beast, deck, graflare } from '../fixtures/routes/artmageScenario';
import { catalog as artmage } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog, effects, ram, rat } from '../fixtures/routes/zoodiacScenario';
import { confirm, inspectAction } from './chainScene';
import { definition, select, withEffects } from './draftScene';
import { instance, openFixture, play } from './routeChoices';
import { fillMonsters, scene } from './scene';

it('offers only the summoned Ratpier and does not offer its summon trigger after resolving it', () => {
  const start = openFixture(buildZoodiacSuenRoute(), catalog);
  const ratA = instance(start, rat);
  const request = { kind: 'procedure', procedure: 'normal' } as const;
  const action = inspectAction(start, request, q => select(q.kind === 'source' ? ratA : 'monster/self/0'));
  if (action.read.kind !== 'complete') throw Error('Expected a trigger choice');
  const candidates = action.read.optionalQuestion!.candidates;
  expect(candidates.map(row => row.card?.instanceId)).toEqual([ratA]);
  const set = inspectAction(start, { ...request, procedure: 'monsterSet' },
    q => select(q.kind === 'source' ? ratA : 'monster/self/0'));
  if (set.read.kind !== 'complete') throw Error('Expected a completed Set');
  expect(set.read.optionalQuestion).toBeUndefined();
  const normal = confirm(start, answerMoveDraft(action.draft, select(candidates[0].id)));
  const active = play(normal, { kind: 'activation', source: ratA }, { effect: effects.send.effectKey });
  const done = inspectAction(active, { kind: 'resolution' }, q =>
    q.kind === 'cards' ? select(instance(start, ram)) : undefined);
  expect(done.read.kind).toBe('complete');
  if (done.read.kind === 'complete') expect(done.read.optionalQuestion).toBeUndefined();
});

it('offers an unchanged field trigger on request and records its chosen order', () => {
  const trigger = definition([], { timing: { phases: ['main1'], opportunity: 'trigger' } });
  const base = withEffects(scene(), trigger);
  const [other, summoned] = base.opening.hand.map(row => row.card.instanceId);
  const route = fillMonsters(base, [other]);
  const request = startMoveDraft({ kind: 'procedure', procedure: 'normal' });
  const draft = [select(summoned), select('monster/self/1')].reduce(answerMoveDraft, request);
  const recent = readMoveDraft(route, draft);
  if (recent.kind !== 'complete') throw Error('Expected trigger order');
  expect(recent.optionalQuestion!.candidates.map(row => row.card?.instanceId)).toEqual([summoned, undefined]);
  const expanded = answerMoveDraft(draft, select('other-triggers'));
  const all = readMoveDraft(route, expanded);
  if (all.kind !== 'complete') throw Error('Expected expanded trigger order');
  const rows = all.optionalQuestion!.candidates;
  const selected = [other, summoned].map(id => rows.find(row => row.card?.instanceId === id)!.id);
  expect(confirm(route, answerMoveDraft(expanded, select(...selected))).state.pendingTriggers
    .map(row => row.source.instanceId)).toEqual([other, summoned]);
  const moved = recent.optionalQuestion!.candidates[0].id;
  for (const [choices, order] of [
    [['other-triggers', moved], [other, summoned]], [[moved, 'other-triggers'], [summoned, other]]
  ]) {
    const requested = answerMoveDraft(draft, select(...choices));
    const result = confirm(route, answerMoveDraft(requested, select(selected[0])));
    expect(result.state.pendingTriggers.map(row => row.source.instanceId)).toEqual(order);
  }
});

it('queues the Special Summon trigger of 神芸なる知恵の乙女 after a Fusion Summon', () => {
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'maiden', hand: [
    ...[beast, graflare].map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' } as const)),
    ...Array.from({ length: 3 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const)),
  ] }));
  const start = valueOf(startRouteSession(deck, opening, artmage, () => undefined));
  const source = instance(start, beast), maiden = instance(start, 22138);
  const normal = play(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const active = play(normal, { kind: 'activation', source }, { effect: 'fusion-summon' });
  const queued = play(active, { kind: 'resolution' }, {
    options: { recipe: 'artmage-pair' }, auxiliary: 'fusion-materials', slot: 0,
    cards: { 'cards/artmage-pair': [source, instance(start, graflare)], 'operand/artmage-pair': maiden },
    trigger: { source: maiden, effect: 'set-spell-trap' },
  });
  expect(queued.state.pendingTriggers).toMatchObject([{ source: { instanceId: maiden },
    effect: { effectKey: 'set-spell-trap', printedLabel: '①' } }]);
});
