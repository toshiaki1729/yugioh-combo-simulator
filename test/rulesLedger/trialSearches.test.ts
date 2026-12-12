import { expect, it } from 'vitest';
import { applyNode, type InstanceId, type Location } from '../../src/core';
import { commitMoveDraft, type MoveDraft, type RouteSession } from '../../src/moves';
import { catalog, failClause, skip } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, burnish, fineMelt, graflare, litera, medius } from '../fixtures/routes/artmageScenario';
import { confirm, inspectAction } from '../moves/chainScene';
import { deck, select } from '../moves/draftScene';
import { instance, play } from '../moves/routeChoices';
import { expectDirectRefusal, expectDraftRefusal, prepareCard, prepareTriggerEvent, resolution }
  from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const graveyard = { zone: 'graveyard', player: 'self' } as const;
const field = { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up',
  position: 'spellTrap', occurrenceId: 'occurrence:academy' } as const;

function checkResolution(legal: RouteSession, illegal: RouteSession, draft: MoveDraft,
  card: InstanceId, destination: Partial<Location>, refusal: string, guard?: string) {
  const result = confirm(legal, draft);
  expect(replayAction(legal, result)).toEqual(result.state);
  expect(result.state.cards.find(row => row.instanceId === card)?.location).toMatchObject(destination);
  const [pass, resolve] = result.nodes.slice(legal.nodes.length);
  expect(resolve.executable).toMatchObject({ lifecycle: { kind: 'resolve' }, processing: { mode: 'automatic' } });
  const initial = structuredClone(illegal.state);
  const rejected = commitMoveDraft(illegal, draft);
  expect(rejected).toMatchObject({ kind: 'refusal' });
  if (!guard) expect(rejected).toMatchObject({ diagnostic: { code: refusal, status: '条件を満たさない' } });
  expect(illegal.state).toEqual(initial);
  const passed = valueOf(applyNode(illegal.state, pass.executable, catalog));
  const snapshot = structuredClone(passed);
  expect(applyNode(passed, resolve.executable, catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: refusal },
  });
  expect(passed).toEqual(snapshot);
  if (!guard) return;
  // 選択した処理を行えないと記録して、必須処理を回避することもできない。
  const option = resolve.executable.clauses[0].choices[0];
  if (option.kind !== 'option') throw Error('Missing resolution option');
  const clauses = resolve.executable.clauses.map((entry, index) => {
    if (index === 0) return entry;
    return entry.clauseKey === guard ? failClause(guard) : skip(entry.clauseKey);
  });
  for (const route of guard === 'check-academy' ? [illegal, legal] : [illegal]) {
    const failed = inspectAction(route, resolution, question => {
      if (question.kind === 'option') return select(option.optionKey);
      if (question.kind === 'clauseStatus' && question.clauseKey === guard) return select('fail');
    });
    expectDraftRefusal(route, failed.draft, 'clause-outcome-invalid');
    const state = valueOf(applyNode(route.state, pass.executable, catalog));
    expectDirectRefusal({ ...route, state }, { ...resolve.executable, clauses }, 'clause-outcome-invalid');
  }
}

it('[C86.21423.search-spell-trap.r2] [C86.21423.search-spell-trap.r2.clause:check-graveyard-names] [C86.21423.search-spell-trap.r2.clause:search] [C86.21423.search-spell-trap.r2.activation] excludes a same-name Graveyard copy when resolving Beast with another legal search', () => {
  const start = { ...scene([beast, burnish, medius, litera, fineMelt], [burnish, academy]), catalog };
  const source = instance(start, beast);
  const target = instance(start, burnish, 2);
  function discard(other: number) {
    const ready = prepareCard(prepareCard(start, source, graveyard), instance(start, other), graveyard);
    const window = { kind: 'afterChain', id: 'window:discard', chainId: 'chain:discard' } as const;
    const windowEvents = [prepareTriggerEvent(window, { instanceId: source, location: graveyard }, 'discard')];
    return play({ ...ready, state: { ...ready.state, window, windowEvents } },
      { kind: 'activation', source }, { effect: 'search-spell-trap', timing: 'respond' });
  }
  const legal = discard(litera);
  const blocked = discard(burnish);
  const { draft } = inspectAction(legal, resolution, question => {
    if (question.kind === 'searchName') return { kind: 'name', konamiId: burnish };
    if (question.kind === 'cards' || question.kind === 'operand') return select(target);
  });
  checkResolution(legal, blocked, draft, target, { zone: 'hand' }, 'selector-mismatch');
  const alternative = instance(start, academy);
  const resolved = play(blocked, resolution, { cards: { 'check-graveyard-names': alternative } });
  expect(replayAction(blocked, resolved).cards.find(row => row.instanceId === alternative)?.location.zone)
    .toBe('hand');
});

it('permits a failed placement guard when Burnish has lost every search at resolution', () => {
  const start = { ...scene([burnish, academy, medius, litera, fineMelt], [graflare]), catalog };
  const source = instance(start, burnish);
  const ready = prepareCard(start, instance(start, academy), field);
  const active = play(ready, { kind: 'activation', source },
    { effect: 'place-or-search', slot: 0, cards: { 'check-face-up-activation': source } });
  const removed = prepareCard(active, instance(active, graflare), graveyard);
  const empty = { ...removed, state: { ...removed.state, players: { ...removed.state.players,
    self: { ...removed.state.players.self, remainingDeckCount: 0 } } } };
  const restriction = { id: 'restriction:no-add', player: 'self',
    startsAt: active.nodes.at(-1)!.executable.id, source: { instanceId: instance(active, academy),
      location: field },
    definition: { key: 'no-add', action: 'move', to: 'hand', forbidden: deck,
      starts: 'application', duration: 'endOfTurn' } } as const;
  const blocked = { ...active, state: { ...active.state, restrictions: [restriction] } };
  for (const route of [empty, blocked]) {
    const result = play(route, resolution, { options: { result: 'place-from-deck' } });
    expect(replayAction(route, result)).toEqual(result.state);
    const resolved = result.nodes.at(-2)!;
    expect(resolved.executable.clauses.find(row => row.clauseKey === 'check-absence-place-from-deck'))
      .toMatchObject({ status: 'failed' });
    expect(resolved.executable.clauses.flatMap(clause => clause.operations)).toEqual([]);
  }
});

it('[C86.21469.place-or-search.r3] [C86.21469.place-or-search.r3.clause:select-result] [C86.21469.place-or-search.r3.clause:check-academy] [C86.21469.place-or-search.r3.clause:check-absence-place-from-deck] [C86.21469.place-or-search.r3.clause:check-absence-place-from-graveyard] [C86.21469.place-or-search.r3.clause:place-from-deck] [C86.21469.place-or-search.r3.clause:place-from-graveyard] [C86.21469.place-or-search.r3.clause:search] resolves Burnish by Academy presence for both placement origins', () => {
  for (const origin of ['deck', 'graveyard'] as const) {
    const inDeck = origin === 'deck';
    const start = { ...scene([burnish, academy, medius, litera, inDeck ? fineMelt : academy],
      inDeck ? [graflare, academy] : [graflare]), catalog };
    const source = instance(start, burnish);
    const existing = instance(start, academy);
    const destination = instance(start, academy, 2);
    const target = instance(start, graflare);
    const ready = inDeck ? start : prepareCard(start, destination, graveyard);
    const activate = (route: RouteSession) => play(route, { kind: 'activation', source },
      { effect: 'place-or-search', slot: 0, cards: { 'check-face-up-activation': source } });
    const present = activate(prepareCard(ready, existing, field));
    const absent = activate(ready);
    expect(present.nodes[0].executable.clauses).toEqual(absent.nodes[0].executable.clauses);
    const placement = inspectAction(absent, resolution, question => {
      if (question.kind === 'option') return select('place-from-' + origin);
      if (question.kind === 'operand') return select(destination);
      if (question.kind === 'slot') return select(question.candidates[0].id);
    });
    checkResolution(absent, present, placement.draft, destination, { zone: 'fieldSpell', face: 'up' },
      'clause-outcome-invalid', 'check-absence-place-from-' + origin);
    const search = inspectAction(present, resolution, question => {
      if (question.kind === 'option') return select('search');
      if (question.kind === 'searchName') return { kind: 'name', konamiId: graflare };
      if (question.kind === 'cards') return select(question.clauseKey === 'check-academy' ? existing : target);
    });
    checkResolution(present, absent, search.draft, target, { zone: 'hand' }, 'selector-mismatch',
      'check-academy');
  }
});
