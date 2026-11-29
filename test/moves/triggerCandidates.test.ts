import { expect, it } from 'vitest';
import { startOpening } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft, startRouteSession } from '../../src/moves';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { beast, deck, graflare } from '../fixtures/routes/artmageScenario';
import { catalog as artmage } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog, effects, ram, rat } from '../fixtures/routes/zoodiacScenario';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, question, select, withEffects } from './draftScene';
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

it('keeps a trigger with an undecidable trigger source selectable until its preceding link is known', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const first = definition([], { timing });
  const second = definition([], { effectKey: 'after-first', timing, conditions: [{
    kind: 'present', minimum: 1, selector: { zones: ['monster'], side: 'actor', relation: 'triggerSource' }
  }] });
  const start = withEffects(scene(), first, second);
  const source = start.opening.hand[0].card.instanceId;
  const procedure = inspectAction(start, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? source : 'monster/self/0'));
  if (procedure.read.kind !== 'complete') throw Error('Expected trigger order');
  const rows = procedure.read.optionalQuestion!.candidates;
  const candidate = rows.find(row => row.effect?.effectKey === 'after-first')!;
  expect(candidate.finding).toMatchObject({ code: 'selector-fact-unknown', status: '情報不足' });
  expect(candidate.diagnostic).toBeUndefined();
  const firstId = rows.find(row => row.effect?.effectKey === 'ability')!.id;
  for (const ids of [[candidate.id], [candidate.id, firstId]]) {
    const rejected = answerMoveDraft(procedure.draft, select(...ids));
    for (const check of [readMoveDraft, commitMoveDraft]) {
      expect(check(start, rejected)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'activation-condition-unmet' } });
    }
    expect(start.nodes).toHaveLength(0);
  }
  const ordered = confirm(start, answerMoveDraft(procedure.draft,
    select(firstId, candidate.id)));
  const active = confirm(confirm(ordered, startMoveDraft({ kind: 'activation' })), startMoveDraft({ kind: 'activation' }));
  expect(active.state.chain!.links.map(row => row.link.effect.effectKey)).toEqual(['ability', 'after-first']);
});

it('checks a later trigger at activation when its predecessor stays on the field', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const first = definition([], { timing });
  const second = definition([], { effectKey: 'no-monster-link', timing, conditions: [{
    kind: 'absent', selector: { zones: ['monster'], side: 'actor', relation: 'triggerSource' }
  }] });
  const route = withEffects(scene(), first, second);
  const source = route.opening.hand[0].card.instanceId;
  const { draft, read } = inspectAction(route, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? source : 'monster/self/0'));
  if (read.kind !== 'complete') throw Error('Expected trigger order');
  const rows = read.optionalQuestion!.candidates;
  const unrestricted = rows.find(row => row.effect?.effectKey === first.effectKey)!.id;
  const restricted = rows.find(row => row.effect?.effectKey === second.effectKey)!.id;
  const waiting = confirm(route, answerMoveDraft(draft, select(unrestricted, restricted)));
  const firstLink = confirm(waiting, startMoveDraft({ kind: 'activation' }));
  expect(inspectAction(firstLink, { kind: 'activation' }).read)
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'activation-condition-unmet' } });
  const valid = confirm(route, answerMoveDraft(draft, select(restricted, unrestricted)));
  const chain = confirm(confirm(valid, startMoveDraft({ kind: 'activation' })), startMoveDraft({ kind: 'activation' }));
  expect(chain.state.chain!.links.map(row => row.link.effect.effectKey)).toEqual([second.effectKey, first.effectKey]);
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
  const rows = question(route, expanded).candidates;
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

it('activates the second trigger after the first pays its cost and leaves the Monster Zone', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const first = definition([clause('send-cost', { kind: 'move', reason: 'send', cause: 'cost',
    to: 'graveyard', selector: { zones: ['monster'], side: 'actor', relation: 'effectSource' } })],
    { timing, effectKey: 'cost-self' });
  const second = definition([], { konamiId: 90006, effectKey: 'cond', timing, conditions: [{
    kind: 'absent', selector: { zones: ['monster'], side: 'actor', relation: 'triggerSource' }
  }] });
  const route = withEffects(scene([90001, 90006, 90002, 90003, 90004]), first, second);
  const source = route.opening.hand[0].card.instanceId;
  const action = inspectAction(route, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? source : 'monster/self/0'));
  if (action.read.kind !== 'complete') throw Error('Expected trigger order');
  const opener = action.read.optionalQuestion!.candidates.find(c => c.effect?.effectKey === first.effectKey)!;
  const expanded = answerMoveDraft(action.draft, select(opener.id, 'other-triggers'));
  const choices = question(route, expanded);
  const next = choices.candidates.find(c => c.effect?.effectKey === second.effectKey)!;
  const ordered = confirm(route, answerMoveDraft(expanded, select(next.id)));
  const paid = confirm(ordered, startMoveDraft({ kind: 'activation' }));
  expect(paid.state.cards.find(c => c.instanceId === source)?.location.zone).toBe('graveyard');
  const chained = confirm(paid, startMoveDraft({ kind: 'activation' }));
  expect(chained.state.chain!.links.map(row => row.link.effect.effectKey)).toEqual(['cost-self', 'cond']);
});

it('waits for the expanded order before validating the trigger that needs a predecessor', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const later = definition([], { timing, conditions: [{ kind: 'present', minimum: 1,
    selector: { zones: ['monster'], side: 'actor', relation: 'triggerSource' } }] });
  const earlier = definition([], { konamiId: 90006, timing, effectKey: 'earlier' });
  const start = withEffects(scene([90001, 90006, 90002, 90003, 90004]), later, earlier);
  const [summoned, other] = start.opening.hand.map(row => row.card.instanceId);
  const route = fillMonsters(start, [other]);
  const action = inspectAction(route, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? summoned : 'monster/self/1'));
  if (action.read.kind !== 'complete') throw Error('Expected trigger order');
  const selected = action.read.optionalQuestion!.candidates.find(c => c.effect?.effectKey === later.effectKey)!;
  const expanded = answerMoveDraft(action.draft, select('other-triggers', selected.id));
  const prompt = question(route, expanded);
  expect(commitMoveDraft(route, expanded).kind).toBe('question');
  expect(prompt.kind).toBe('triggerOrder');
  expect(commitMoveDraft(route, answerMoveDraft(expanded, select()))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'activation-condition-unmet' }
  });
  const prefix = prompt.candidates.find(c => c.effect?.effectKey === earlier.effectKey)!;
  const ordered = confirm(route, answerMoveDraft(expanded, select(prefix.id)));
  const first = confirm(ordered, startMoveDraft({ kind: 'activation' }));
  const second = confirm(first, startMoveDraft({ kind: 'activation' }));
  expect(second.state.chain!.links.map(c => c.link.source.instanceId)).toEqual([other, summoned]);
});
