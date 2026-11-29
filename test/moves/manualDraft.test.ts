import { expect, it } from 'vitest';
import { applyOperations, forkBranch, readArchive, type ClauseOutcome } from '../../src/core';
import {
  answerMoveDraft, commitMoveDraft, getRouteArchive, readMoveDraft, recordLanding,
  startMoveDraft, undoPlayerAction, type DraftAnswer, type DraftRequest, type RouteSession
} from '../../src/moves';
import { moveMessages } from '../../src/moves/moveMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from './chainScene';
import { at, definition, select, withEffects } from './draftScene';
import { db, fillMonsters, findCards, scene } from './scene';

const notes = {
  playerChoice: 'この順に処理します。', evidenceNote: 'カード本文を確認しました。',
  remainingUnknowns: ['対象の条件']
};
const finish = select('finish');
const explain: DraftAnswer = { kind: 'notes', notes };
const proc = (route: RouteSession): DraftRequest => ({ kind: 'manualProcedure', source: route.state.cards[0].instanceId });
function activation(route: RouteSession): DraftRequest {
  return { kind: 'manualActivation', source: route.state.cards[0].instanceId, label: '②', description: { domain: 'monster' } };
}
function path(request: DraftRequest, ...answers: DraftAnswer[]) {
  return answers.reduce(answerMoveDraft, startMoveDraft(request));
}
it.each([false, true])('forks and resolves a described hand effect with an authored ① present = %s', authored => {
  const base = scene(undefined, [90008, 90008]);
  const route = authored ? withEffects(base, definition([])) : base;
  const source = route.state.cards[0];
  const active = confirm(route, path(activation(route), select('move'), select('discard'), select('cost'),
    select(source.instanceId), finish, explain));
  const first = active.nodes[0];
  expect(first.executable).toMatchObject({
    processing: {
      mode: 'manual', committedAt: first.executable.id, ...notes,
      evidenceIds: []
    }, lifecycle: { kind: 'activate', link: { source: at(source), effect: { kind: 'playerDescribed', printedLabel: '②' } } },
    usageTransitions: [], versions: { definitions: [] }
  });
  expect(first.historical).toMatchObject({ summary: moveMessages.activate('下級', null), labels: ['手動処理'], judgment: { origin: 'manual', status: '自動判定未対応' } });
  expect(first.executable.clauses[0].operations).toMatchObject([{ kind: 'move', cause: 'cost', reason: 'discard', card: at(source) }]);
  const archive = valueOf(getRouteArchive(active));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  expect(read.diagnostics).toEqual([]);
  const fork = valueOf(forkBranch(read, archive.index.baseline, { id: 'branch:response', revision: '1' },
    { kind: 'window', nodeId: first.executable.id, windowId: active.state.window!.id }, route.catalog));
  expect(fork.state).toEqual(active.state);
  const copy = findCards(route, 90008, 'deck')[1];
  const add = path({ kind: 'resolution' }, select('move'), select('addToHand'));
  expect(readMoveDraft(active, add)).toMatchObject({ kind: 'question', question: { kind: 'operand', cause: 'effect' } });
  const draft = path({ kind: 'resolution' }, ...add.answers, { kind: 'name', konamiId: 90008 },
    select(copy.instanceId), select('reveal'));
  const choosing = readMoveDraft(active, draft);
  expect(choosing).toMatchObject({
    kind: 'question', question: {
      kind: 'operand', candidates: expect.arrayContaining([
        expect.objectContaining({ id: copy.instanceId, card: { instanceId: copy.instanceId, location: { zone: 'hand', player: 'self' } } })])
    }
  });
  const closed = confirm(active, [select(copy.instanceId), select('opponent'), finish, explain].reduce(answerMoveDraft, draft));
  expect(closed.nodes.map(n => n.executable.lifecycle.kind)).toEqual(['activate', 'pass', 'resolve', 'closeChain']);
  expect(closed.nodes[2].executable).toMatchObject({
    lifecycle: { kind: 'resolve', description: 'playerDescribed' },
    processing: { mode: 'manual', ...notes }, clauses: [{
      operations: [{ kind: 'move', card: at(copy) },
      { kind: 'reveal', card: { instanceId: copy.instanceId, location: { zone: 'hand', player: 'self' } } }]
    }]
  });
  expect(closed.nodes[2].historical.summary).toBe('振り子を手札に加えました。振り子を公開しました。');
  expect(valueOf(recordLanding(closed)).nodes.at(-1)!.historical.labels).toContain('手動処理を含む');
  expect(undoPlayerAction(closed).state).toEqual(active.state);
  if (authored) {
    const next = inspectAction(closed, { kind: 'activation', source: source.instanceId });
    const resumed = confirm(closed, next.draft);
    expect(resumed.nodes.at(-1)!.executable).toMatchObject({
      lifecycle: { kind: 'activate', link: { effect: { printedLabel: '①' } } },
      processing: { mode: 'automatic' },
    });
  }
});

it('previews draw, banishTop, shuffle, payment and declaration together and removes the last operation', () => {
  const route = scene(undefined, [90001, 90001, 90008, 90008, 90002]);
  const copy = findCards(route, 90001, 'deck')[1];
  const draft = path(proc(route), select('draw'), select('specified'), select(copy.instanceId),
    select('banishTop'), select('down'), select('unknown'), select('shuffle'), select('self'),
    select('payLifePoints'), { kind: 'amount', value: 800 }, select('declareName'));
  const searching = readMoveDraft(route, draft, db.search);
  if (searching.kind !== 'question') throw Error(JSON.stringify(searching));
  expect(searching.question.search!('上級')).toContainEqual({ id: '90006', konamiId: 90006, label: '上級' });
  const all = answerMoveDraft(draft, { kind: 'name', konamiId: 90006 });
  const preview = readMoveDraft(route, all);
  expect(preview.kind).toBe('question');
  const recorded = confirm(route, [finish, explain].reduce(answerMoveDraft, all));
  const { executable } = recorded.nodes[0];
  expect(executable.lifecycle).toMatchObject({ kind: 'procedure', description: { kind: 'playerDescribed', source: at(route.state.cards[0]) } });
  const operations = executable.clauses[0].operations;
  expect(operations).toMatchObject([{ kind: 'draw', results: [{ instanceId: copy.instanceId }] },
  { kind: 'banishTop', face: 'down', results: [{ kind: 'unknown' }] }, { kind: 'shuffle', player: 'self' },
  { kind: 'payLifePoints', amount: 800 }, { kind: 'declareName', konamiId: 90006 }]);
  expect(preview.preview).toEqual({
    operations, state: valueOf(applyOperations(route.state, operations,
      { catalog: route.catalog, nodeId: executable.id, actor: 'self', phase: 'procedure' }))
  });
  const removed = readMoveDraft(route, answerMoveDraft(all, select('remove')));
  expect(removed.preview.operations).toEqual(operations.slice(0, -1));
  expect(removed.preview.state.declarations).toEqual([]);
});

it('records unknown draw and specified face-up top banishment on the current deck', () => {
  const route = scene();
  const copy = findCards(route, 90008, 'deck')[0];
  const result = confirm(route, path(proc(route), select('draw'), select('unknown'), select('banishTop'),
    select('up'), select('specified'), select(copy.instanceId), finish, explain));
  expect(result.nodes[0].executable.clauses[0].operations).toMatchObject([
    { kind: 'draw', results: [{ kind: 'unknown' }] }, { kind: 'banishTop', face: 'up', results: [{ kind: 'specified', instanceId: copy.instanceId }] }]);
});

it('records a manual Xyz summon into the vacated slot, then attaches and detaches from that occurrence', () => {
  const base = scene();
  const route = fillMonsters(base, [base.state.cards[0].instanceId]);
  const source = findCards(route, 90103, 'extra')[1];
  const first = route.state.cards[0];
  const second = route.state.cards[1];
  const draft = path({ kind: 'manualProcedure', source: source.instanceId }, select('summon'), select('xyz'),
    select(source.instanceId), select(first.instanceId), select('monster/self/0'), select('attack'),
    select('attach'), select(second.instanceId), select('detach'), select(second.instanceId), select('graveyard'),
    finish, explain);
  const result = confirm(route, draft);
  const node = result.nodes.at(-1)!.executable;
  const field = result.state.cards.find(row => row.instanceId === source.instanceId)!.location;
  if (!('occurrenceId' in field)) throw Error('Expected field');
  const host = { instanceId: source.instanceId, occurrenceId: field.occurrenceId };
  expect(node.clauses[0].operations).toMatchObject([
    { kind: 'summon', method: 'xyz', to: { slot: 0 }, materials: [{ card: at(first), to: { zone: 'material', host } }] },
    { kind: 'attach', card: at(second), host }, { kind: 'detach', material: second.instanceId, host }]);
  expect(result.nodes.slice(-2).map(row => row.executable.lifecycle.kind)).toEqual(['pass', 'procedure']);
});

it.each(['respond', 'pass'])('records the selected %s timing at an afterProcedure window', timing => {
  const base = scene();
  const route = fillMonsters(base, [base.state.cards[0].instanceId]);
  const result = confirm(route, path(activation(route), select(timing), finish, explain));
  const added = result.nodes.slice(route.nodes.length);
  expect(added.map(row => row.executable.lifecycle.kind)).toEqual(timing === 'respond' ? ['activate'] : ['pass', 'activate']);
  const point = added.at(-1)!.executable.lifecycle;
  if (point.kind !== 'activate') throw Error();
  expect(point.respondsTo).toEqual(timing === 'respond' ? route.state.window : undefined);
});

it('places a described spell for activation and cleans up that occurrence at chain close', () => {
  const route = scene();
  const card = findCards(route, 90002, 'hand')[0];
  const result = confirm(route, path({
    kind: 'manualActivation', source: card.instanceId,
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' }
  }, select('spellTrap/self/2'), finish, explain));
  expect(result.nodes.at(-1)!.historical.summary).toBe(moveMessages.activateCard('魔法', null));
  expect(result.state.chain?.links[0].cleanupSource?.instanceId).toBe(card.instanceId);
  const closed = confirm(result, path({ kind: 'resolution' }, finish, explain));
  expect(findCards(closed, 90002, 'graveyard')).toHaveLength(1);
});

it.each(['origin', 'reserved cost', 'reserved summon', 'second normal', 'full zone', 'blank choice', 'blank basis'] as const)(
  'refuses %s without changing the route', example => {
    let route = scene(undefined, undefined, [1]);
    if (example === 'full zone') {
      route = scene([90001, 90001, 90001, 90001, 90001], [90001]);
      route = fillMonsters(route, route.state.cards.slice(0, 5).map(row => row.instanceId));
    }
    const cause = 'cost';
    const card = example === 'full zone' ? findCards(route, 90001, 'deck')[0] : route.state.cards[0];
    const other = route.state.cards[1];
    const move = { kind: 'move', cause, reason: 'discard', card: at(other), to: { zone: 'graveyard', player: 'self' } } as const;
    const summon = {
      kind: 'summon', method: 'normal', card: at(card), materials: [], to: {
        zone: 'monster', slot: 0, player: 'self',
        face: 'up', position: 'attack', controller: 'self', occurrenceId: 'occurrence:manual'
      }
    } as const;
    let operations: ClauseOutcome['operations'] = [];
    let expected: string;
    let explanation = notes;
    switch (example) {
      case 'origin':
        operations = [{ ...move, reason: 'send', cause: 'effect', card: { ...at(card), location: { zone: 'deck', player: 'self' } } }];
        expected = 'instance-not-in-origin'; break;
      case 'reserved cost': operations = [move]; expected = 'reserved-hand-cost'; break;
      case 'reserved summon': operations = [{ ...summon, card: at(other) }]; expected = 'reserved-hand-choice'; break;
      case 'second normal':
        route = scene();
        operations = [summon, { ...summon, card: at(route.state.cards[1]), to: { ...summon.to, slot: 1, occurrenceId: 'occurrence:other' } }];
        expected = 'normal-summon-exhausted'; break;
      case 'full zone': operations = [{ ...summon, method: 'special' }]; expected = 'field-slot-occupied'; break;
      case 'blank choice': explanation = { ...notes, playerChoice: '  ' }; expected = 'manual-choice-empty'; break;
      case 'blank basis': explanation = { ...notes, evidenceNote: '\t' }; expected = 'manual-basis-empty'; break;
    }
    const before = structuredClone({ state: route.state, nodes: route.nodes });
    const draft = path(proc(route), { kind: 'manual', operations, status: 'applied', notes: explanation });
    for (const check of [readMoveDraft, commitMoveDraft]) expect(check(route, draft)).toMatchObject({
      kind: 'refusal', draft, diagnostic: { code: expected }
    });
    expect({ state: route.state, nodes: route.nodes }).toEqual(before);
  });


it.each([
  ['send', 'graveyard'], ['return', 'deck'], ['destroy', 'graveyard'], ['release', 'graveyard'],
  ['place', 'spellTrap'], ['banish', 'banished'],
] as const)('records the selected %s reason and its actual destination', (reason, zone) => {
  const route = scene();
  const card = route.state.cards[2];
  const answers = [select('move'), select(reason), select('effect'), select(card.instanceId)];
  if (reason !== 'banish') answers.push(select(zone));
  if (reason === 'place') answers.push(select('spellTrap/self/3'));
  if (reason === 'banish') answers.push(select('down'));
  const result = confirm(route, path(proc(route), ...answers, finish, explain));
  expect(result.nodes[0].executable.clauses[0].operations).toMatchObject([
    { kind: 'move', cause: 'effect', reason, card: at(card), to: { zone } }]);
});

it('chains a described activation onto a defined link and returns to its automatic resolution', () => {
  const route = withEffects(scene(), definition([]));
  const source = route.state.cards[0].instanceId;
  const defined = inspectAction(route, { kind: 'activation', source });
  const active = confirm(route, defined.draft);
  const second = confirm(active, path(activation(active), finish, explain));
  const newest = second.nodes.at(-1)!.executable.lifecycle;
  expect(newest).toMatchObject({ kind: 'activate', respondsTo: active.state.window, link: { number: 2 } });
  const partial = confirm(second, path({ kind: 'resolution' }, finish, explain));
  expect(partial.state.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  const closed = confirm(partial, path({ kind: 'resolution' }));
  expect(closed.nodes.slice(-4).map(row => [row.executable.lifecycle.kind, row.executable.processing.mode]))
    .toEqual([['pass', 'automatic'], ['resolve', 'manual'], ['resolve', 'automatic'], ['closeChain', 'automatic']]);
});

it('lets the core reject a selected slot when every monster zone is occupied', () => {
  const base = scene([90001, 90001, 90001, 90001, 90001], [90001]);
  const route = fillMonsters(base, base.state.cards.slice(0, 5).map(row => row.instanceId));
  const target = findCards(route, 90001, 'deck')[0];
  const draft = path(proc(route), select('summon'), select('special'), select(target.instanceId), select(),
    select('monster/self/4'), select('attack'));
  expect(readMoveDraft(route, draft)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'field-slot-occupied' } });
  expect(findCards(route, 90001, 'monster')).toHaveLength(5);
});

it('places a Pendulum scale explicitly in the chosen end slot and keeps it through chain close', () => {
  const route = scene([90008, 90001, 90002, 90003, 90004]);
  const card = route.state.cards[0];
  const active = confirm(route, path({
    kind: 'manualActivation', source: card.instanceId,
    description: { domain: 'spellTrap', activation: 'stayOnField' }
  }, select('spellTrap/self/4'), select('pendulum'), finish, explain));
  const closed = confirm(active, path({ kind: 'resolution' }, finish, explain));
  expect(findCards(closed, 90008, 'spellTrap')[0].location).toMatchObject({ slot: 4, face: 'up', position: 'pendulum' });
});

it.each(['normal', 'special', 'fusion', 'synchro', 'xyz', 'link', 'ritual'] as const)(
  'builds the selected %s summon with the chosen materials and slot', method => {
    const base = scene([90001, 90001, 90001, 90002, 90004]);
    const isExtra = ['fusion', 'synchro', 'xyz', 'link'].includes(method);
    const targetId = isExtra ? 90101 : 90001;
    const changedType = method === 'ritual' || isExtra;
    const route = fillMonsters({
      ...base, catalog: {
        ...base.catalog, cards: base.catalog.cards.map(card =>
          card.konamiId === targetId && changedType ? { ...card, attributes: { ...card.attributes, monsterTypes: [method] } } : card)
      }
    }, base.state.cards.slice(0, 2).map(card => card.instanceId));
    const target = findCards(route, targetId, isExtra ? 'extra' : 'hand')[0];
    const materials = method === 'special' || method === 'normal' ? [] : route.state.cards.slice(0, 2);
    const selections = [select('summon'), select(method), select(target.instanceId), select(...materials.map(card => card.instanceId))];
    selections.push(select(isExtra ? 'extraMonster/false/0' : 'monster/self/2'));
    if (method !== 'link') selections.push(select('attack'));
    if (method !== 'xyz') selections.push(...materials.map(() => select('graveyard')));
    const result = confirm(route, path(proc(route), ...selections, finish, explain));
    expect(result.nodes.at(-1)!.executable.clauses[0].operations).toMatchObject([{
      kind: 'summon', method, card: at(target), materials: materials.map(card => ({ card: at(card) })),
      to: { zone: isExtra ? 'extraMonster' : 'monster', slot: isExtra ? 0 : 2, position: 'attack' },
    }]);
  });
