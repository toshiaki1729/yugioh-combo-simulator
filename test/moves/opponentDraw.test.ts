import { expect, it } from 'vitest';
import { applyNode, compareLandings, decodeCatalog, getArchivedLanding, readArchive } from '../../src/core';
import { BASELINE_BRANCH_ID, compareBookBranch, createRouteBook, getBookArchive, openBookBranch,
  type BookEditor, type DraftAnswer, type DraftRequest } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, select } from './draftScene';
import { inspectAction } from './chainScene';
import { scene } from './scene';
import { play } from './routeChoices';
import { activateResponse, checkLanding, commitDraft, playBook } from './windowForkScene';

const resolution = { kind: 'resolution' } as const;
const notes: DraftAnswer = { kind: 'notes', notes: {
  playerChoice: 'この手順を記録します。', evidenceNote: 'カードの本文を確認しました。' } };
const finish = [select('finish'), notes];
const insect = 9455;

function makeBook(defined = false) {
  const start = scene();
  const ability = definition([clause('draw-two', { kind: 'draw', count: 2 }, { phase: 'resolution' })],
    { konamiId: insect, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const card = { ...start.catalog.cards[0], konamiId: insect,
    name: defined ? '試験用の誘発' : '増殖するＧ', effects: defined ? [ability] : [] };
  const catalog = { ...start.catalog, cards: [...start.catalog.cards, card],
    evidence: [{ id: 'evidence', kind: 'application' as const, context: start.deck.context,
      sourceRevision: '1', isUnconfirmed: true, url: 'urn:test:draw', premises: [], derivedFrom: [] }] };
  const book = valueOf(createRouteBook(start.deck, start.opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, start.getCard));
  return playBook(editor, { kind: 'manualActivation', source: start.opening.hand[0].card.instanceId,
    description: { domain: 'monster' } });
}

function answerAction(editor: BookEditor, request: DraftRequest, answers: DraftAnswer[]) {
  const action = inspectAction(editor.session, request, () => answers.shift());
  const result = commitDraft(editor, action.draft);
  expect(answers).toHaveLength(0);
  return result;
}

it('records a manual Maxx C response, draws after the author Special Summons, and replays a discard by result ID', () => {
  const activation = makeBook();
  const source = activation.session.opening.hand[0].card.instanceId;
  const summon = [select('summon'), select('special'), select(source), select(),
    select('monster/self/0'), select('attack')];
  const baseline = checkLanding(answerAction(activation, resolution, [...summon, ...finish]));
  const before = baseline.session.nodes.at(-1)!.historical.landing!;
  expect(before.opponentDrawCount).toBe(0);
  const fork = activateResponse(baseline, activation.session.nodes.at(-1)!.executable.id, insect, q => {
    if (q.kind === 'effect') return select('manual');
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied', notes: notes.notes,
      operations: [{ kind: 'move', card: q.source!, cause: 'cost', reason: 'send',
        to: { zone: 'graveyard', player: 'opponent' } }] };
  });
  expect(fork.session.nodes.at(-1)!.executable).toMatchObject({ actor: 'opponent',
    lifecycle: { link: { number: 2, effect: { kind: 'playerDescribed' } } } });
  const ongoing = playBook(fork, resolution);
  const drawn = answerAction(ongoing, resolution, [...summon, select('opponentDraw'), ...finish]);
  const resolved = drawn.session.nodes.at(-2)!;
  const [special, draw] = resolved.executable.clauses[0].operations;
  expect(special).toMatchObject({ kind: 'summon', method: 'special' });
  expect(draw).toMatchObject({ kind: 'draw', player: 'opponent', results: [{ kind: 'unknown', candidates: [] }] });
  if (draw.kind !== 'draw' || draw.results[0].kind !== 'unknown') throw Error('Missing result ID');
  const { resultId } = draw.results[0];
  expect(resolved.historical.summary).toContain('相手が 1 枚ドローしました。');
  expect(checkLanding(drawn).session.nodes.at(-1)!.historical.landing!.opponentDrawCount).toBe(1);
  const response = playBook(drawn, { kind: 'manualActivation', actor: 'opponent', source: resultId,
    description: { domain: 'monster' } });
  expect(response.session.nodes.at(-1)!.historical.summary).toBe('相手の不明なカードの効果を発動しました。');
  const closed = playBook(response, resolution);
  expect(closed.session.nodes.at(-2)!.historical.summary).toBe('相手の不明なカードの効果を解決しました。');
  const discarded = answerAction(drawn, { kind: 'manualProcedure', source },
    [select('move'), select('discard'), select('effect'), select(resultId), ...finish]);
  expect(discarded.session.nodes.at(-1)!.historical.summary).toBe('相手の不明なカードを捨てました。');
  const landed = checkLanding(discarded);
  const after = landed.session.nodes.at(-1)!.historical.landing!;
  expect(after.cards.find(card => card.instanceId === resultId)?.location)
    .toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(valueOf(compareBookBranch(landed.book, landed.ref)).opponentDrawCount).toEqual({ before: 0, after: 1 });
  expect(valueOf(compareLandings(before, after)).opponentDrawCount).toEqual({ before: 0, after: 1 });
  const archive = valueOf(getBookArchive(landed.book));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  const branch = read.branches.map(row => valueOf(row)).find(row => row.id === landed.ref.id)!;
  const tip = read.nodes.map(row => valueOf(row.historical)).find(row => row.nodeId === branch.tip)!;
  expect(getArchivedLanding(tip, branch)?.opponentDrawCount).toBe(1);
  const old = structuredClone(archive);
  delete old.nodes.find(row => row.executable.id === branch.tip)!.historical.landing!.opponentDrawCount;
  const saved = valueOf(readArchive(old)).nodes.map(row => valueOf(row.historical));
  const historical = getArchivedLanding(saved.find(row => row.nodeId === branch.tip)!, branch)!;
  expect(historical).not.toHaveProperty('opponentDrawCount');
  expect(valueOf(compareLandings(historical, after)).opponentDrawCount.before).toBeUndefined();
});

it('resolves a defined opponent draw clause with two unknown results and checks its recipient', () => {
  const baseline = makeBook(true);
  const fork = activateResponse(baseline, baseline.session.nodes.at(-1)!.executable.id, insect);
  const drawn = playBook(fork, resolution);
  const node = drawn.session.nodes.at(-1)!.executable;
  const draw = node.clauses[0].operations[0];
  expect(draw).toMatchObject({ kind: 'draw', player: 'opponent',
    results: [{ kind: 'unknown' }, { kind: 'unknown' }] });
  if (draw.kind !== 'draw') throw Error('Expected draw');
  const pass = drawn.session.nodes.at(-2)!.executable;
  const catalog = fork.session.catalog;
  const before = valueOf(applyNode(fork.session.state, pass, catalog, 'replay'));
  const legacy = { ...node, versions: { ...node.versions, evaluator: '5' } };
  expect(applyNode(before, legacy, catalog, 'replay')).toMatchObject({ ok: false,
    diagnostic: { code: 'deck-size-unknown' } });
  const clauses = [{ ...node.clauses[0], operations: [{ ...draw, player: 'self' as const }] }];
  expect(applyNode(before, { ...node, clauses }, catalog, 'commit')).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-operation-invalid' } });
  expect(checkLanding(playBook(drawn, resolution)).session.nodes.at(-1)!.historical.landing!.opponentDrawCount).toBe(2);
});

it('gives the opponent a draw from an author effect with a data-defined recipient', () => {
  const start = scene();
  const effect = definition([clause('give', { kind: 'draw', count: 1, recipient: 'other' },
    { phase: 'resolution' })]);
  const catalog = valueOf(decodeCatalog({ ...start.catalog, cards: start.catalog.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, effects: [effect] } : card) }));
  const active = play({ ...start, catalog }, { kind: 'activation',
    source: start.opening.hand[0].card.instanceId }, { effect: effect.effectKey });
  const done = play(active, resolution);
  expect(done.nodes.at(-2)!.executable).toMatchObject({ actor: 'self', clauses: [
    { operations: [{ kind: 'draw', player: 'opponent', results: [{ kind: 'unknown' }] }] },
  ] });
  expect(done.state.players.self.remainingDeckCount).toBe(start.state.players.self.remainingDeckCount);
});
