import { expect, it } from 'vitest';
import { applyNode, queryDeckPresence, type ClauseOutcome, type InstanceId } from '../../src/core';
import { commitMoveDraft, readMoveDraft, type DraftAnswer, type MoveDraft, type RouteSession } from '../../src/moves';
import { confirm } from './chainScene';
import { at, select } from './draftScene';
import { db, fillMonsters, findCards, scene } from './scene';

const notes = { playerChoice: '選んだ操作を記録します。', evidenceNote: '本文を確認しました。' };
const finish = [select('finish'), { kind: 'notes', notes }] as const;
const graveyard = { zone: 'graveyard', player: 'self' } as const;

function procedure(route: RouteSession, ...answers: DraftAnswer[]): MoveDraft {
  return { request: { kind: 'manualProcedure', source: route.state.cards[0].instanceId }, answers };
}

function batch(operations: ClauseOutcome['operations']): DraftAnswer {
  return { kind: 'manual', operations, status: 'applied', notes };
}

it('keeps a departed Xyz host editable until its material has been sent to the graveyard', () => {
  const base = scene();
  const host = findCards(base, 90103, 'extra')[0];
  const field = fillMonsters(base, [host.instanceId]);
  const material = field.state.cards[1];
  const route = confirm(field, procedure(field, select('attach'), select(material.instanceId), ...finish));
  const destroy = [select('move'), select('destroy'), select('effect'), select(host.instanceId), select('graveyard')];
  const partial = readMoveDraft(route, procedure(route, ...destroy));
  expect(partial).toMatchObject({ kind: 'question', question: { kind: 'manualClause',
    diagnostic: { code: 'material-host-left', detail: material.instanceId }, notice: expect.stringContaining('下級') } });
  expect(partial.preview.state.cards.find(row => row.instanceId === host.instanceId)?.location).toEqual(graveyard);
  expect(commitMoveDraft(route, procedure(route, ...destroy, ...finish)))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'material-host-left' } });
  const removed = readMoveDraft(route, procedure(route, ...destroy, select('remove')));
  expect(removed.preview.operations).toEqual([]);
  const repair = [select('move'), select('send'), select('effect'), select(material.instanceId), select('graveyard')];
  const activation: MoveDraft = { request: { kind: 'manualActivation', source: host.instanceId,
    description: { domain: 'monster' } }, answers: [select('respond'), ...destroy] };
  const activePreview = readMoveDraft(route, activation);
  expect(activePreview).toMatchObject({ kind: 'question', question: { kind: 'manualClause',
    diagnostic: { code: 'material-host-left' } } });
  const activated = confirm(route, { ...activation, answers: [...activation.answers, ...repair, ...finish] });
  expect(activated.state.chain?.links.at(-1)?.link.source.instanceId).toBe(host.instanceId);
  const committed = confirm(route, procedure(route, ...destroy, ...repair, ...finish));
  expect(committed.nodes.at(-1)!.executable.clauses[0].operations).toMatchObject([
    { reason: 'destroy', card: { instanceId: host.instanceId } },
    { reason: 'send', card: { instanceId: material.instanceId, location: { zone: 'material' } } },
  ]);
  expect(committed.state.cards.filter(row => row.location.zone === 'graveyard').map(row => row.instanceId))
    .toEqual(expect.arrayContaining([material.instanceId, host.instanceId]));
});

it('special summons the chosen original deck copy after an unknown draw', () => {
  const route = scene(undefined, [90008, 90008, 90002]);
  const copies = findCards(route, 90008, 'deck');
  const before = [select('draw'), select('unknown'), select('summon'), select('special')];
  const name: DraftAnswer = { kind: 'name', konamiId: 90008 };
  const source = readMoveDraft(route, procedure(route, ...before), db.search);
  expect(source).toMatchObject({ kind: 'question', question: { names: expect.arrayContaining([{
    id: '90008', konamiId: 90008, label: db.getCard(90008)!.name }]) } });
  const options = readMoveDraft(route, procedure(route, ...before, name), db.search);
  expect(options).toMatchObject({ kind: 'question', question: { candidates: copies.map(card => ({ id: card.instanceId })) } });
  const committed = confirm(route, procedure(route, ...before, name, select(copies[1].instanceId),
    select(), select('monster/self/2'), select('attack'), ...finish));
  expect(committed.nodes.at(-1)!.executable.clauses[0].operations[1]).toMatchObject({
    kind: 'summon', card: at(copies[1]), to: { slot: 2 } });
  expect(findCards(committed, 90008, 'monster')[0].instanceId).toBe(copies[1].instanceId);
});

it('checks batch deck presence after earlier draw results and preserves the second chosen copy', () => {
  const route = scene(undefined, [90008, 90008, 90002]);
  const copies = findCards(route, 90008, 'deck');
  const spell = findCards(route, 90002, 'deck')[0];
  const draw = { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:hidden',
    candidates: route.opening.remaining.main.map(row => row.instanceId) }] } as const;
  const add = (card: typeof spell) => ({ kind: 'move', cause: 'effect', reason: 'addToHand', card: at(card),
    to: { zone: 'hand', player: 'self' } } as const);
  const blocked = commitMoveDraft(route, procedure(route, batch([draw, add(spell)])));
  expect(blocked).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-presence-unknown', status: '情報不足' } });
  expect(route.nodes).toEqual([]);
  const committed = confirm(route, procedure(route, batch([draw, add(copies[1])])));
  expect(committed.nodes.at(-1)!.executable.clauses[0].operations[1]).toEqual(add(copies[1]));
});

it('rejects an unknown batch declaration and summarizes a card found outside the deck catalog', () => {
  const base = scene();
  const route = { ...base, catalog: { ...base.catalog, cards: base.catalog.cards.filter(card => card.konamiId !== 90006) } };
  const declare = (konamiId: number) => batch([{ kind: 'declareName', player: 'self', historyKey: 'name', konamiId }]);
  expect(commitMoveDraft(route, procedure(route, declare(99999)))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  const committed = confirm(route, procedure(route, declare(90006)));
  expect(committed.nodes.at(-1)!.historical.summary).toBe('「上級」を宣言しました。');
});

it.each([
  { deck: [90008, 90008, 90002], reveal: true, presence: 'undetermined', refusal: 'deck-presence-unknown' },
  { deck: [90008, 90002, 90002], reveal: true, presence: 'present', refusal: 'deck-selection-unknown' },
  { deck: [90008, 90002, 90002], reveal: false, presence: 'present', refusal: 'deck-selection-unknown' },
])('checks the earlier draw-result ID for a batch search (reveal=$reveal, presence=$presence)', scenario => {
  const route = scene(undefined, scenario.deck);
  const spell = findCards(route, 90002, 'deck')[0];
  const candidates = route.opening.remaining.main.map(row => row.instanceId);
  const draw = (resultId: InstanceId) => ({ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId, candidates }] } as const);
  const first = 'instance:first-draw';
  const deck = { zone: 'deck', player: 'self' } as const;
  const hand = { zone: 'hand', player: 'self' } as const;
  const drawn = { instanceId: first, location: hand } as const;
  const prefix: ClauseOutcome['operations'] = [draw(first),
    ...(scenario.reveal ? [{ kind: 'reveal', card: drawn, toPlayer: 'self',
      observedInstanceId: spell.instanceId } as const] : []),
    { kind: 'move', cause: 'effect', reason: 'return', card: drawn, to: deck },
    draw('instance:second-draw')];
  const afterDraws = confirm(route, procedure(route, batch(prefix)));
  expect(queryDeckPresence(afterDraws.state, 90002, route.catalog).presence).toBe(scenario.presence);
  const search = { kind: 'move', cause: 'effect', reason: 'addToHand',
    card: { instanceId: first, location: deck }, to: hand } as const;
  const result = commitMoveDraft(route, procedure(route, batch([...prefix, search])));
  expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: scenario.refusal } });
  const node = afterDraws.nodes.at(-1)!.executable;
  const withSearch = { ...node, clauses: [{ ...node.clauses[0], operations: [...prefix, search] }] };
  for (const intent of ['replay', 'commit'] as const) {
    expect(applyNode(route.state, withSearch, route.catalog, intent)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { code: scenario.refusal },
    });
  }
  expect(route.nodes).toEqual([]);
});

it('sets a Level 7 monster with one manually chosen Tribute', () => {
  const base = scene([90001, 90007, 90002, 90003, 90004]);
  const tribute = base.state.cards[0];
  const route = fillMonsters(base, [tribute.instanceId]);
  const card = findCards(route, 90007, 'hand')[0];
  const placement = procedure(route, select('summon'), select('normal'), select(card.instanceId),
    select(tribute.instanceId), select('monster/self/0'));
  expect(readMoveDraft(route, placement)).toMatchObject({ kind: 'question', question: {
    kind: 'position', candidates: [{ face: 'up', position: 'attack' }, { face: 'down', position: 'defense' }]
  } });
  const committed = confirm(route, procedure(route, ...placement.answers, select('down'), select('graveyard'), ...finish));
  const node = committed.nodes.at(-1)!;
  expect(node.executable.clauses[0].operations).toMatchObject([{ kind: 'summon', method: 'normal',
    to: { slot: 0, face: 'down', position: 'defense' }, materials: [{ card: { instanceId: tribute.instanceId }, to: graveyard }] }]);
  expect(node.historical.summary).toBe('最上級を裏側守備表示でセットしました。');
  expect(committed.state.players.self.normalSummonsRemaining).toBe(0);
});
