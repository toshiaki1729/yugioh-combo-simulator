import { expect, it } from 'vitest';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { applyNode, type ClauseOutcome } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { activation } from '../core/helpers/historyNodes';
import { select } from '../moves/draftScene';
import type { Location, Selector } from '../../src/core';
import { bareDraft, directBareSummon, directManualProcedure, directResolution, extra, extraDown, extraUp, field, grave, hand,
  id, locate, main, manualDraft, openSummonEffect, prepare, runDefinedSummon, summon } from './summonAuditScene';

for (const method of ['synchro', 'xyz', 'link'] as const) {
  const type = method[0].toUpperCase() + method.slice(1);
  const rule = { synchro: 'B10', xyz: 'B11', link: 'B12' }[method];
  it(`[${rule}.Distinct] requires distinct physical cards for ${type} materials`, () => {
    const initial = prepare(
      { name: 'target', types: [method], location: extraDown, level: method === 'synchro' ? 8 : undefined,
        rank: method === 'xyz' ? 4 : undefined, linkArrows: method === 'link' ? ['left', 'right'] : undefined },
      { name: 'first', types: method === 'synchro' ? ['tuner'] : ['effect'],
        level: 4, location: field('first', main(0)) },
      { name: 'second', types: ['effect'], level: 4, location: field('second', main(1)) });
    const [target, first, second] = initial.state.cards;
    const sameCid = method !== 'synchro';
    const route = sameCid ? { ...initial, state: { ...initial.state,
      cards: [target, first, { ...second, identity: first.identity }] } } : initial;
    const before = structuredClone(route.state);
    const valid = summon(route, method, extra(0), ['first', 'second']);
    expect(valueOf(directBareSummon(route, valid)).cards.find(card => card.instanceId === id('target'))?.location)
      .toMatchObject(extra(0));
    expect(bareDraft(route, valid)).toMatchObject({ kind: 'complete' });
    const repeated = summon(route, method, extra(0), ['first', 'first']);
    expect(directBareSummon(route, repeated)).toMatchObject({ ok: false,
      diagnostic: { code: 'summon-material-invalid', path: expect.arrayContaining(['materials', 1]) } });
    expect(bareDraft(route, repeated)).toMatchObject({ kind: 'refusal' });
    expect(route.state).toEqual(before);
  });
}

for (const method of ['synchro', 'link'] as const) {
  const rule = method === 'synchro' ? 'B10' : 'B12';
  it(`[${rule}.Grave] sends ordinary field materials to their owners' graveyards`, () => {
    const route = prepare(
      { name: 'target', types: [method], location: extraDown, level: method === 'synchro' ? 6 : undefined,
        linkArrows: method === 'link' ? ['left', 'right'] : undefined },
      { name: 'first', types: method === 'synchro' ? ['tuner'] : ['effect'],
        level: 2, location: field('first', main(0)) },
      { name: 'second', owner: 'opponent', types: ['effect'], level: 4, location: field('second', main(1)) });
    const before = structuredClone(route.state);
    const operation = summon(route, method, extra(0), ['first', 'second']);
    const [first, second] = operation.materials;
    const legal = { ...operation, materials: [first, { ...second, to: { ...grave, player: 'opponent' } }] } as const;
    const illegal = { ...operation, materials: [{ ...first, to: extraUp }, legal.materials[1]] };
    const wrongOwner = { ...operation, materials: [first, second] };
    const direct = valueOf(directBareSummon(route, legal));
    const composed = bareDraft(route, legal);
    expect(composed.kind).toBe('complete');
    if (composed.kind !== 'complete') throw new Error('Expected a committed draft');
    for (const state of [direct, composed.session.state]) {
      expect(state.cards.find(card => card.instanceId === id('first'))?.location).toEqual(grave);
      expect(state.cards.find(card => card.instanceId === id('second'))?.location)
        .toEqual({ ...grave, player: 'opponent' });
    }
    const record = composed.session.nodes.at(-1)?.executable;
    expect(record?.clauses).toEqual([expect.objectContaining({
      operations: [expect.objectContaining({ kind: 'summon', materials: [
        expect.objectContaining({ card: first.card, to: grave }),
        expect.objectContaining({ card: second.card, to: { ...grave, player: 'opponent' } }),
      ] })],
    })]);
    expect(directBareSummon(route, wrongOwner)).toMatchObject({ ok: false,
      diagnostic: { code: 'destination-owner-mismatch' } });
    expect(directBareSummon(route, illegal)).toMatchObject({ ok: false,
      diagnostic: { code: 'extra-deck-destination-invalid' } });
    expect(manualDraft(route, select('summon'), select(method), select(id('target')),
      select(id('first'), id('second')), select('extraMonster/false/0'),
      ...(method === 'link' ? [] : [select('attack')]), select('extra'), select('graveyard')))
      .toMatchObject({ kind: 'refusal', diagnostic: { code: 'extra-deck-destination-invalid' } });
    expect(route.state).toEqual(before);
  });
}

it('[B11.Attach] [B13.Send.Material] keeps Xyz materials off the field until a separate detach sends them to the graveyard', () => {
  const route = prepare(
    { name: 'target', types: ['xyz'], rank: 4, location: extraDown },
    { name: 'first', types: ['pendulum', 'effect'], level: 4, location: field('first', main(0)) },
    { name: 'second', types: ['effect'], level: 4, location: field('second', main(1)) });
  const operation = summon(route, 'xyz', main(0), ['first', 'second']);
  const before = structuredClone(route.state);
  const wrong = { ...operation, materials: [{ ...operation.materials[0], to: grave }, operation.materials[1]] };
  expect(directBareSummon(route, wrong)).toMatchObject({ ok: false, diagnostic: { code: 'summon-material-invalid' } });
  const direct = valueOf(directBareSummon(route, operation));
  const composed = bareDraft(route, operation);
  expect(composed.kind).toBe('complete');
  if (composed.kind !== 'complete') throw new Error('Expected a committed draft');
  for (const state of [direct, composed.session.state]) {
    const host = state.cards.find(card => card.instanceId === id('target'))?.location;
    expect(host).toMatchObject(main(0));
    if (!host || !('occurrenceId' in host)) throw new Error('Expected a material host');
    for (const name of ['first', 'second']) {
      expect(state.cards.find(card => card.instanceId === id(name))?.location).toEqual({
        zone: 'material', host: { instanceId: id('target'), occurrenceId: host.occurrenceId } });
    }
  }
  const after = composed.session;
  const material = locate(after, 'first');
  if (material.location.zone !== 'material') throw new Error('Expected attached copy');
  const illegalDetach = { kind: 'detach', material: material.instanceId, host: material.location.host, to: extraUp } as const;
  expect(directManualProcedure(after, illegalDetach)).toMatchObject({ ok: false,
    diagnostic: { code: 'extra-deck-destination-invalid' } });
  expect(manualDraft(after, select('detach'), select(id('first')), select('extra'), select('up')))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'extra-deck-destination-invalid' } });
  const detached = valueOf(directManualProcedure(after, { kind: 'detach', material: material.instanceId,
    host: material.location.host, to: grave }));
  const manual = manualDraft(after, select('detach'), select(id('first')), select('graveyard'));
  expect(detached.cards.find(card => card.instanceId === id('first'))?.location).toEqual(grave);
  expect(manual).toMatchObject({ kind: 'complete', session: { state: { cards: expect.arrayContaining([
    expect.objectContaining({ instanceId: id('first'), location: grave })]) } } });
  expect(route.state).toEqual(before);
});

it('[B13.SummonMaterial] redirects Pendulum Synchro and Link materials to the face-up Extra Deck', () => {
  for (const method of ['synchro', 'link'] as const) {
    const route = prepare(
      { name: 'target', types: [method], location: extraDown, level: method === 'synchro' ? 8 : undefined,
        linkArrows: method === 'link' ? ['bottom'] : undefined },
      { name: 'pendulum', types: ['pendulum', 'effect'], level: 4, location: field('pendulum', main(0)) },
      { name: 'tuner', types: ['tuner', 'effect'], level: 4, location: field('tuner', main(1)) });
    const names = method === 'synchro' ? ['pendulum', 'tuner'] : ['pendulum'];
    const operation = summon(route, method, extra(0), names);
    const before = structuredClone(route.state);
    const toExtra = { ...operation, materials: [{ ...operation.materials[0], to: extraUp },
      ...operation.materials.slice(1)] };
    expect(valueOf(directBareSummon(route, toExtra)).cards.find(card => card.instanceId === id('pendulum'))?.location)
      .toEqual(extraUp);
    expect(directBareSummon(route, operation)).toMatchObject({ ok: false,
      diagnostic: { code: 'pendulum-must-enter-extra' } });
    expect(bareDraft(route, toExtra)).toMatchObject({ kind: 'complete', session: {
      state: { cards: expect.arrayContaining([expect.objectContaining({
        instanceId: id('pendulum'), location: extraUp })]) } } });
    expect(route.state).toEqual(before);
  }
});

for (const [key, location, answer] of [
  ['Monster', field('target', main(0)), 'extra'],
  ['Scale', { zone: 'spellTrap', slot: 0, player: 'self', controller: 'self',
    face: 'up', position: 'pendulum', occurrenceId: 'occurrence:target' }, 'extra'],
  ['Hand', hand, 'graveyard'],
  ['Deck', { zone: 'deck', player: 'self' }, 'graveyard'],
] as const) {
  it(`[B13.Send.${key}] applies the Pendulum destination for a card sent by an effect`, () => {
    const route = prepare({ name: 'target', types: ['pendulum', 'effect'], level: 4, location },
      { name: 'source', types: ['effect'], location: field('source', main(4)) });
    const before = structuredClone(route.state);
    const good = answer === 'extra' ? extraUp : grave;
    const bad = answer === 'extra' ? grave : extraUp;
    const operation: ClauseOutcome['operations'][number] = { kind: 'move', reason: 'send',
      cause: 'effect', card: locate(route, 'target'), to: good };
    expect(valueOf(directManualProcedure(route, operation)).cards[0].location).toEqual(good);
    expect(directManualProcedure(route, { ...operation, to: bad })).toMatchObject({
      ok: false, diagnostic: { code: answer === 'extra' ? 'pendulum-must-enter-extra' : 'extra-deck-destination-invalid' },
    });
    for (const to of [good, bad]) {
      const composed = manualDraft(route, select('move'), select('send'), select('effect'),
        select(id('target')), select(to.zone));
      if (to === bad) expect(composed).toMatchObject({ kind: 'refusal',
        diagnostic: { code: answer === 'extra' ? 'pendulum-must-enter-extra' : 'extra-deck-destination-invalid' } });
      else expect(composed).toMatchObject({ kind: 'complete', session: {
        state: { cards: expect.arrayContaining([expect.objectContaining({
          instanceId: id('target'), location: good })]) } } });
    }
    expect(route.state).toEqual(before);
  });
}

it('[B09.ProperRitualSource] [B15.ProperAgain] Ritual Summons from graveyard or banishment without prior history', () => {
  const banished = { zone: 'banished', player: 'self', face: 'up' } as const;
  for (const location of [grave, banished]) {
    const route = prepare(
      { name: 'source', types: ['effect'], location: field('source', main(4)) },
      { name: 'target', types: ['ritual'], location, level: 8 },
      { name: 'tribute', types: ['effect'], level: 8, location: field('tribute', main(0)) });
    const effect = openSummonEffect(route, 'ritual', { side: 'actor', zones: [location.zone],
      attributes: { monsterTypes: ['ritual'] } },
    { selector: { side: 'actor', zones: ['monster'], konamiIds: [91003] }, count: 1, to: 'graveyard' });
    const operation = summon(effect, 'ritual', main(0), ['tribute']);
    checkResolution(effect, operation);
    const wrong = { ...operation, method: 'special' } as const;
    expect(directResolution(effect, wrong)).toMatchObject({ ok: false });
    expect(locate(effect, 'target').location).toEqual(location);
  }
});

it('[B09.ResolutionWindow] leaves no summon-response window inside a Ritual or Fusion effect resolution', () => {
  for (const method of ['ritual', 'fusion'] as const) {
    const location = method === 'ritual' ? hand : extraDown;
    const route = prepare(
      { name: 'source', types: ['effect'], location: field('source', main(4)) },
      { name: 'target', types: [method], location, level: 8 },
      { name: 'first', types: ['effect'], level: 8, location: hand },
      { name: 'second', types: ['normal'], level: 4, location: hand });
    const names = method === 'ritual' ? ['first'] : ['first', 'second'];
    const effect = openSummonEffect(route, method, { side: 'actor', zones: [location.zone] },
      { selector: { side: 'actor', zones: ['hand'] }, count: names.length, to: 'graveyard' });
    const operation = summon(effect, method, main(0), names);
    const before = structuredClone(effect.state);
    const direct = valueOf(directResolution(effect, operation));
    expect(direct.window).toBeNull();
    expect(direct.chain?.links.at(-1)?.status).toBe('resolved');
    const lateResponse = activation(direct, 'summon-response', locate(effect, 'source'), 'self',
      effect.state.chain?.id);
    expect(applyNode(direct, lateResponse, effect.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'window-mismatch' } });
    const draft = runDefinedSummon(effect, operation);
    const result = commitMoveDraft(effect, draft.draft);
    expect(result.kind).toBe('complete');
    if (result.kind !== 'complete') throw new Error('Expected a committed draft');
    expect(result.session.nodes.slice(effect.nodes.length).map(node => node.executable.lifecycle.kind))
      .toEqual(['pass', 'resolve', 'closeChain']);
    expect(result.session.state.window?.kind).toBe('afterChain');
    expect(effect.state).toEqual(before);
  }
});

const banished = { zone: 'banished', player: 'self', face: 'up' } as const;
const fieldMaterial = field('first', main(2));

const materialRoutes: readonly {
  label: string; method: 'fusion' | 'ritual'; zones: Selector['zones'];
  first: Location; second: Location; wrongSource: Location; to: typeof grave | typeof banished;
}[] = [
  { label: 'Fusion from hand to graveyard', method: 'fusion', zones: ['hand'],
    first: hand, second: hand, wrongSource: grave, to: grave },
  { label: 'Fusion from field and graveyard to banishment', method: 'fusion', zones: ['monster', 'graveyard'],
    first: fieldMaterial, second: grave, wrongSource: hand, to: banished },
  { label: 'Ritual from hand and field to graveyard', method: 'ritual', zones: ['hand', 'monster'],
    first: fieldMaterial, second: hand, wrongSource: grave, to: grave },
];

for (const { label, method, zones, first, second, wrongSource, to } of materialRoutes) {
  it(`[B09.MaterialLocations] enforces bound material origins and destinations for ${label}`, () => {
    const origin = method === 'ritual' ? hand : extraDown;
    for (const location of [first, wrongSource]) {
      const route = prepare(
        { name: 'source', types: ['effect'], location: field('source', main(4)) },
        { name: 'target', types: [method], location: origin, level: 8 },
        { name: 'first', types: ['normal'], location, level: 4 },
        { name: 'second', types: ['normal'], location: second, level: 4 });
      const effect = openSummonEffect(route, method, { side: 'actor', zones: [origin.zone] },
        { selector: { side: 'actor', zones, konamiIds: [91003, 91004] }, count: 2, to: to.zone,
          ...(to.zone === 'banished' && { face: to.face }) });
      const summonMove = summon(effect, method, main(0), ['first', 'second']);
      const operation = { ...summonMove, materials: summonMove.materials.map(material => ({ ...material, to })) };
      const before = structuredClone(effect.state);
      const direct = directResolution(effect, operation);
      const draft = runDefinedSummon(effect, operation);
      const composed = commitMoveDraft(effect, draft.draft);
      if (location === wrongSource) {
        expect(direct).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
        expect(composed).toMatchObject({ kind: 'refusal' });
      } else {
        expect(direct.ok).toBe(true);
        expect(composed.kind).toBe('complete');
        if (composed.kind !== 'complete') throw new Error('Expected a committed draft');
        expect(draft.questions.some(question => question.kind === 'destination')).toBe(false);
        const record = composed.session.nodes.find(node => node.executable.lifecycle.kind === 'resolve');
        expect(record?.executable.clauses.flatMap(clause => clause.operations))
          .toContainEqual(expect.objectContaining({ kind: 'summon', materials: operation.materials }));
        for (const state of [valueOf(direct), composed.session.state]) {
          expect(state.cards.find(card => card.instanceId === id('first'))?.location).toEqual(to);
          expect(state.cards.find(card => card.instanceId === id('second'))?.location).toEqual(to);
        }
        const [changed, unchanged] = operation.materials;
        expect(directResolution(effect, { ...operation,
          materials: [{ ...changed, to: to.zone === 'banished' ? grave : banished }, unchanged] }))
          .toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
      }
      expect(effect.state).toEqual(before);
    }
  });
}

function checkResolution(effect: RouteSession, operation: ReturnType<typeof summon>) {
  const draft = runDefinedSummon(effect, operation);
  const committed = commitMoveDraft(effect, draft.draft);
  const direct = valueOf(directResolution(effect, operation));
  expect(direct.cards.find(card => card.instanceId === id('target'))?.location).toMatchObject(main(0));
  expect(committed.kind).toBe('complete');
  if (committed.kind !== 'complete') throw new Error('Expected a committed draft');
  const resolution = committed.session.nodes.find(node => node.executable.lifecycle.kind === 'resolve');
  expect(resolution?.executable.clauses.flatMap(clause => clause.operations))
    .toContainEqual(expect.objectContaining({ kind: 'summon', method: operation.method }));
  expect(locate(committed.session, 'target').location).toMatchObject(main(0));
}
