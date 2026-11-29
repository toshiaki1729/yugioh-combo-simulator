import { expect, it } from 'vitest';
import { applyNode, applyOperations, decodeExecutableNode, forkBranch, getCandidates, readArchive, rejudgeBranch,
  replayBranch, type ExecutableNode, type InstanceId, type RecordedChoice, type RecordedOperation } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, commitPlayerAction, createRouteBook, getBookArchive, getBookRevision,
  listBookChoices, listBookResponsePoints, openBookBranch, prepareActionEdit, publishActionEdit,
  recordBookLanding, viewBookRevision, startActionEdit, startChoiceForkDraft, startWindowForkDraft, type BookEditor,
  type DraftAnswer, type MoveDraft, type RouteSession, commitMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, drive, question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { db, scene } from './scene';
import { activateResponse } from './windowForkScene';

const name = { kind: 'name', konamiId: 90006 } as const;
const notes = { playerChoice: 'test', evidenceNote: 'test' };
const hand = { zone: 'hand', player: 'self' } as const;
const main = { zone: 'deck', player: 'self' } as const;
const grave = { zone: 'graveyard', player: 'self' } as const;
const pay = { kind: 'payLifePoints', player: 'self', amount: 100 } as const;
const drawId = 'instance:hidden';
type Operations = readonly Exclude<RecordedOperation, { kind: 'usage' }>[];

function manual(session: RouteSession, operations: Operations): MoveDraft {
  return { request: { kind: 'manualProcedure', source: session.opening.hand[1].card.instanceId },
    answers: [{ kind: 'manual', status: 'applied', notes, operations }] };
}
function complete(editor: BookEditor, draft: MoveDraft) {
  const result = commitBookDraft(editor, draft, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  return result.editor;
}
function fromSession(session: RouteSession) {
  return valueOf(openBookBranch(valueOf(createRouteBook(session.deck, session.opening, session.catalog)),
    BASELINE_BRANCH_ID, session.catalog, db.getCard));
}
function draw(session: RouteSession, specified?: InstanceId): Operations[number] {
  return { kind: 'draw', player: 'self', results: [specified ? { kind: 'specified', instanceId: specified }
    : { kind: 'unknown', resultId: drawId, candidates: session.opening.remaining.main.map(card => card.instanceId) }] };
}
const send = (instanceId: InstanceId): Operations[number] => ({ kind: 'move', cause: 'effect', reason: 'send',
  card: { instanceId, location: main }, to: grave });
const givenHand = [90006, 90001, 90002, 90003, 90004];

it.each(['cards', 'targets', 'operand'] as const)('keeps A2 and refuses A1 at a defined %s selection, in drafts and core replay', kind => {
  const choices = kind === 'operand' ? [] : [{ ...selectorChoice('pick', deck), kind }];
  const action = kind === 'operand' ? { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector: deck } as const
    : { kind: 'choose' } as const;
  const session = withEffects(scene(givenHand, [90006, 90008]), definition([clause('pick', action, { choices })]));
  const returned = session.opening.hand[0].card.instanceId;
  const [uncertain, different] = session.opening.remaining.main.map(card => card.instanceId);
  const prefix = complete(fromSession(session), manual(session, [draw(session), { kind: 'move', cause: 'effect',
    reason: 'return', card: { instanceId: returned, location: hand }, to: main }]));
  const draft = { request: { kind: 'activation', source: session.opening.hand[1].card.instanceId }, answers: [] } as const;
  const effect = select(question(prefix.session, draft).candidates[0].id);
  const search = (id: InstanceId) => ({ ...draft, answers: [effect, name, select(id)] });
  const snapshot = JSON.stringify(prefix.book);
  expect(commitBookDraft(prefix, search(uncertain), db.search)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'deck-selection-unknown', status: '情報不足' } });
  expect(JSON.stringify(prefix.book)).toBe(snapshot);
  const parent = complete(prefix, search(returned));
  const after = parent.session.state;
  for (const id of [uncertain, different]) {
    const reveal = { kind: 'reveal', card: { instanceId: drawId, location: hand }, toPlayer: 'self', observedInstanceId: id } as const;
    expect(applyOperations(after, [reveal], { nodeId: 'node:observe', catalog: session.catalog }).ok).toBe(true);
  }
  const [pass, picked] = parent.session.nodes.slice(-2).map(row => row.executable);
  const before = valueOf(applyNode(prefix.session.state, pass, session.catalog));
  const untagged: ExecutableNode = { ...picked, clauses: picked.clauses.map(row => ({ ...row,
    choices: row.choices.map(choice => 'cards' in choice ? { kind: choice.kind, choiceKey: choice.choiceKey,
      cards: [uncertain] } : choice), operations: row.operations.map(op => op.kind === 'move' ? send(uncertain) : op) })) };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(before, untagged, session.catalog, intent)).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'deck-selection-unknown' } });
    expect(valueOf(applyNode(before, picked, session.catalog, intent))).toEqual(after);
  }
  if (kind === 'operand') return;
  const [point] = valueOf(listBookChoices(parent, picked.id, db.search));
  const fork = valueOf(startChoiceForkDraft(parent, point, db.search));
  const candidate = question(fork.editor.session, fork.draft, db.search).candidates.find(row => row.id === uncertain);
  expect(candidate?.diagnostic).toMatchObject({ code: 'deck-selection-unknown', status: '情報不足' });
  expect(commitBookDraft(fork.editor, { ...fork.draft, answers: [select(uncertain)] }, db.search))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-selection-unknown' } });
  expect(Object.keys(parent.book.heads)).toEqual([BASELINE_BRANCH_ID]);
});

function commitManualChoice(editor: BookEditor, choice: RecordedChoice, operations: Operations) {
  return commitBookAction(editor, current => commitPlayerAction(current, [
    ({ state }) => ({ actor: 'opponent', lifecycle: { kind: 'pass', window: state.window! }, summary: 'pass', checked: 'pass' }),
    ({ id, nextId }) => ({ lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') },
      description: { kind: 'playerDescribed', domain: 'procedure', source: {
        instanceId: current.opening.hand[0].card.instanceId, location: hand } } },
      processing: { mode: 'manual', committedAt: id, ...notes, evidenceIds: [], remainingUnknowns: [] },
      clauses: [{ clauseKey: 'manual', phase: 'procedure', status: 'applied',
        choices: [choice],
        operations }], summary: 'pick', checked: 'pick' }),
  ]));
}

it.each(['cards', 'targets'] as const)('checks a manual %s selection before a draw and checks the send after it', kind => {
  const session = scene(undefined, [90006, 90008]);
  const [a, b] = session.opening.remaining.main.map(card => card.instanceId);
  const ordered = { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [a], unordered: [b], knownBottom: [] } } as const;
  const known = complete(fromSession(session), manual(session, [ordered]));
  const uncertain = complete(fromSession(session), manual(session, [draw(session)]));
  const fromHand = { kind: 'move', cause: 'effect', reason: 'send',
    card: { instanceId: a, location: hand }, to: grave } as const;
  const choice = { kind, choiceKey: 'pick', cards: [a] };
  const tagged = { ...choice, fromDeck: 'self' as const };
  for (const operations of [[draw(session, a)], [draw(session, a), fromHand]]) {
    const picked = valueOf(commitManualChoice(known, tagged, operations));
    const node = picked.session.nodes.at(-1)!;
    expect(node.historical.judgment.status).toBe('自動判定未対応');
    expect(picked.session.state.cards.find(card => card.instanceId === a)?.location)
      .toEqual(operations.length === 1 ? hand : grave);
    const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
    expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
    expect(valueOf(rejudgeBranch(archive, picked.ref, session.catalog)).blockedAt).toBeUndefined();
    const failure = commitManualChoice(uncertain, tagged, operations);
    expect(failure).toMatchObject({ ok: false, diagnostic: { code: 'deck-presence-unknown',
      path: ['clauses', 0, 'choices', 0, 'players', 'self', 'deckKnowledgeByViewer', 'self'] } });
    const before = uncertain.session.state;
    const pass = picked.session.nodes.at(-2)!.executable;
    const atChoice = valueOf(applyNode(before, { ...pass, parentId: before.history!.at(-1)!.nodeId,
      lifecycle: { kind: 'pass', window: before.window! } }, session.catalog));
    expect(applyNode(atChoice, node.executable, session.catalog)).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'deck-presence-unknown', path: ['clauses', 0, 'choices', 0, 'players', 'self', 'deckKnowledgeByViewer', 'self'] } });
  }
  const untagged = valueOf(commitManualChoice(known, choice, [draw(session, a), fromHand]));
  expect(untagged.session.nodes.at(-1)!.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self' });
  expect(commitManualChoice(uncertain, choice, [draw(session, a), fromHand])).toMatchObject({ ok: false,
    diagnostic: { code: 'deck-choice-origin-unknown', path: ['clauses', 0, 'choices', 0] } });
  const old = untagged.session.nodes.at(-1)!;
  const executable = { ...old.executable, clauses: [{ ...old.executable.clauses[0], choices: [choice] }] };
  const book = { ...untagged.book, nodes: { ...untagged.book.nodes, [executable.id]: { ...old, executable } } };
  const parent = valueOf(openBookBranch(book, untagged.ref.id, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const change = commitMoveDraft(edit.session, manual(session, [draw(session)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  const corrected = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(corrected, parent.ref.id, session.catalog, db.getCard));
  const revision = valueOf(getBookRevision(corrected, opened.ref));
  expect(opened.repair?.firstActionIndex).toBe(1);
  expect(corrected.nodes[revision.actions[1][1]].historical).toMatchObject({ operationsApplied: false,
    judgment: { finding: { code: 'deck-presence-unknown' } } });
  expect(valueOf(rejudgeBranch(valueOf(readArchive(valueOf(getBookArchive(book)))), parent.ref, session.catalog)).changed)
    .toEqual([]);
  const wrongSend = { ...fromHand, card: { instanceId: a, location: grave } };
  expect(commitManualChoice(known, tagged, [draw(session, a), wrongSend])).toMatchObject({ ok: false,
    diagnostic: { code: 'instance-not-in-origin', path: expect.arrayContaining(['operations', 1]) } });
});

it('recovers an untagged deck choice when an intervening move uses a distinct original card', () => {
  const session = scene(undefined, [90006, 90006]);
  const [a] = session.opening.remaining.main;
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const other = session.opening.hand[1].card.instanceId;
  const operations: Operations = [
    { kind: 'move', cause: 'effect', reason: 'send', card: { instanceId: other, location: hand }, to: grave },
    send(a.instanceId),
  ];
  const chosen = valueOf(commitManualChoice(prefix, { kind: 'cards', choiceKey: 'pick', cards: [a.instanceId] }, operations));
  expect(chosen.session.nodes.at(-1)!.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self' });
  const archive = valueOf(readArchive(valueOf(getBookArchive(chosen.book))));
  expect(valueOf(replayBranch(archive, chosen.ref, session.catalog)).state).toEqual(chosen.session.state);
});

it.each(['cards', 'targets'] as const)('validates a catalog %s deck selector before manual draw and send operations', kind => {
  const session = withEffects(scene(undefined, [90006]), definition([{
    key: 'pick', phase: 'activation', isMandatory: true, capability: 'unsupported',
    choices: [{ ...selectorChoice('copy', deck), kind }], evidenceId: 'synthetic', sourceText: 'test' }]));
  const a = session.opening.remaining.main[0].instanceId;
  const operations: Operations = [draw(session, a), { kind: 'move', cause: 'effect', reason: 'send',
    card: { instanceId: a, location: hand }, to: grave }];
  const result = drive(session, activating(session), q => {
    if (q.kind === 'searchName') return name;
    if (q.kind === kind) return select(a);
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied', notes, operations };
  }, db.search);
  const picked = complete(fromSession(session), result.draft);
  expect(picked.session.nodes.at(-1)!.executable.clauses[0].choices[0]).toMatchObject({ kind, fromDeck: 'self' });
  expect(picked.session.state.cards.find(card => card.instanceId === a)?.location).toEqual(grave);
  const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
  expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
});

it.each(['cards', 'targets'] as const)('rechecks a manual %s hand choice before applying its payment after correction', kind => {
  const session = scene(undefined, [90006, 90008]);
  const [, b] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const paid = valueOf(commitManualChoice(drawn, { kind, choiceKey: 'pick', cards: [b] }, [pay]));
  const original = paid.session.nodes.at(-1)!;
  expect(original.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: [null] });
  expect(original.historical.judgment.status).toBe('自動判定未対応');
  expect(paid.session.state.players.self.lifePoints).toBe(7900);
  checkCorrectedHandChoice(complete(paid, manual(session, [pay])));
});

function checkCorrectedHandChoice(parent: BookEditor) {
  const { session } = parent;
  const a = session.opening.remaining.main[0].instanceId;
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  for (const replacement of [a, undefined]) {
    const change = commitMoveDraft(edit.session, manual(session, [draw(session, replacement)]));
    if (change.kind !== 'complete') throw Error(change.kind);
    const book = valueOf(publishActionEdit(parent.book, valueOf(prepareActionEdit(edit, change.session))));
    const opened = valueOf(openBookBranch(book, parent.ref.id, session.catalog, db.getCard));
    const revision = valueOf(getBookRevision(book, opened.ref));
    const [passId, failed] = revision.actions[1];
    const status = replacement ? 'ルール上不可能' : '情報不足';
    const code = replacement ? 'instance-not-in-origin' : 'deck-choice-origin-unknown';
    const archive = valueOf(readArchive(valueOf(getBookArchive(book))));
    const report = valueOf(rejudgeBranch(archive, opened.ref, session.catalog));
    expect(opened.repair?.firstActionIndex).toBe(1);
    expect(opened.session.nodes.some(row => row.executable.id === passId)).toBe(false);
    expect(opened.session.state.players.self.lifePoints).toBe(8000);
    expect(book.nodes[failed].historical).toMatchObject({ operationsApplied: false,
      judgment: { status, finding: { code } } });
    expect(report.blockedAt).toMatchObject({ code, nodeId: failed });
    expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy]))
      .toEqual(revision.actions[2].map(id => [id, failed]));
    const before = valueOf(applyNode(opened.session.state, book.nodes[passId].executable, session.catalog));
    for (const intent of ['commit', 'replay'] as const) {
      expect(applyNode(before, book.nodes[failed].executable, session.catalog, intent))
        .toMatchObject({ ok: false, status, diagnostic: { code } });
    }
    expect(valueOf(replayBranch(archive, parent.ref, session.catalog)).state).toEqual(parent.session.state);
  }
}

it('distinguishes a disproved mixed-zone hand choice from an uncertain one', () => {
  const selector = { ...deck, zones: ['hand', 'deck'] as const };
  const session = withEffects(scene(undefined, [90006, 90008]), definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('pick', selector)] })]));
  const [, b] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const draft = activating(session);
  const parent = complete(drawn, { ...draft, answers: [
    select(question(drawn.session, draft).candidates[0].id), select(b)] });
  expect(parent.session.nodes.at(-1)!.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: [null] });
  checkCorrectedHandChoice(complete(parent, resolving()));
});

it('pins a mixed-zone choice made while certain and leaves an ambiguous old origin unknown on rejudgment', () => {
  const selector = { ...deck, zones: ['hand', 'deck'] as const };
  const origin = scene(undefined, [90006, 90008]);
  const session = withEffects(origin, definition([clause('pick', { kind: 'choose' }, {
    choices: [selectorChoice('pick', selector)] })]));
  const [a, b] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const draft = { request: { kind: 'activation', source: session.opening.hand[0].card.instanceId }, answers: [] } as const;
  const parent = complete(drawn, { ...draft, answers: [select(question(drawn.session, draft).candidates[0].id), name] });
  const node = parent.session.nodes.at(-1)!.executable;
  expect(node.clauses[0].choices[0]).toMatchObject({ cards: [a], fromDeck: 'self' });
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const replacement = commitMoveDraft(edit.session, manual(edit.session, [draw(edit.session)]));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const revised = valueOf(prepareActionEdit(edit, replacement.session)).result;
  const ref = { id: parent.ref.id, revision: revised.heads[parent.ref.id] };
  const revision = valueOf(getBookRevision(revised, ref));
  expect(revision.edit?.steps.at(-1)).toMatchObject({ status: 'failed', diagnostic: { code: 'deck-presence-unknown' } });
  const raw = valueOf(getBookArchive(revised));
  const legacy = { ...raw, nodes: raw.nodes.map(row => row.executable.id !== revision.branch.tip ? row : {
    ...row, executable: { ...row.executable, versions: { ...node.versions, evaluator: '5' },
      clauses: [{ ...node.clauses[0], choices: [{ kind: 'cards', choiceKey: 'pick', cards: [a] }] }] } }) };
  const archive = valueOf(readArchive(legacy));
  const narrow = definition([clause('pick', { kind: 'choose' }, {
    choices: [selectorChoice('pick', { ...deck, zones: ['hand'] })] })], { revision: '2' });
  const catalog = { ...session.catalog, cards: session.catalog.cards.map(row => row.effects.length
    ? { ...row, previousEffects: row.effects, effects: [narrow] } : row) };
  for (const definitions of [session.catalog, catalog]) {
    const report = valueOf(rejudgeBranch(archive, ref, definitions));
    expect(report.blockedAt).toMatchObject({ code: 'deck-choice-origin-unknown', nodeId: revision.branch.tip });
  }
  const impossible = { ...narrow, conditions: [{ kind: 'present' as const, minimum: 1,
    selector: { side: 'actor' as const, zones: ['monster'] as const } }] };
  const unmet = { ...catalog, cards: catalog.cards.map(row => row.effects.length
    ? { ...row, effects: [impossible] } : row) };
  expect(valueOf(rejudgeBranch(archive, ref, unmet)).blockedAt).toMatchObject({
    code: 'activation-condition-unmet', nodeId: revision.branch.tip });
});

it.each(['5', '6'])('corrects the prefix while preserving evaluator %s on the unchanged search', version => {
  const session = scene(undefined, [90006, 90008]);
  const [a, b] = session.opening.remaining.main.map(card => card.instanceId);
  const start = complete(fromSession(session), manual(session, [pay]));
  const child = activateResponse(start, start.session.nodes[0].executable.id, 90006, q => {
    if (q.kind === 'effect') return select('manual');
    if (q.kind === 'manualClause') return select('finish');
    if (q.kind === 'manualNotes') return { kind: 'notes', notes };
  });
  const baseline = valueOf(openBookBranch(child.book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const known = complete(baseline, manual(session, [draw(session, b)]));
  const searched = complete(known, manual(session, [send(a)]));
  const search = searched.session.nodes.at(-1)!;
  expect(search.historical.judgment.status).toBe('自動判定未対応');
  const end = valueOf(recordBookLanding(complete(searched, manual(session, [pay]))));
  const pinned = { ...search.executable.versions, evaluator: version };
  const book = { ...end.book, nodes: { ...end.book.nodes, [search.executable.id]: { ...search,
    executable: { ...search.executable, versions: pinned }, historical: { ...search.historical, versions: pinned } } } };
  const old = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(old, 1, 'replace'));
  const change = commitMoveDraft(edit.session, manual(edit.session, [draw(session)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  expect(commitMoveDraft(change.session, manual(session, [send(a)]))).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'deck-presence-unknown', status: '情報不足' } });
  const revised = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(revised, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const revision = valueOf(getBookRevision(revised, opened.ref));
  const [passId, searchId] = revision.actions[2];
  expect(revised.nodes[searchId].executable.versions.evaluator).toBe(version);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(revised))))));
  const report = valueOf(rejudgeBranch(archive, opened.ref, session.catalog));
  expect(report.blockedAt).toMatchObject({ nodeId: searchId, code: 'deck-presence-unknown' });
  expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy])).toEqual(revision.actions[3].map(id => [id, searchId]));
  if (version === '5') {
    expect(opened.repair).toBeUndefined();
    expect(valueOf(replayBranch(archive, opened.ref, session.catalog)).state).toEqual(opened.session.state);
    expect(revision.landing).toBeDefined();
  } else {
    expect(revised.nodes[searchId].historical).toMatchObject({ operationsApplied: false,
      judgment: { status: '情報不足', finding: { code: 'deck-presence-unknown' } } });
    expect(revision.edit?.steps.find(row => row.nodeId === searchId)?.status).toBe('failed');
    for (const id of revision.actions[3]) {
      expect(revision.edit?.steps.find(row => row.nodeId === id)).toMatchObject({ status: 'awaiting-recheck', blockedBy: searchId });
      expect(revised.nodes[id].historical.operationsApplied).toBe(false);
    }
    expect(revision.landing).toBeUndefined();
    expect(opened.repair?.firstActionIndex).toBe(2);
    expect(opened.session.nodes.some(row => row.executable.id === passId)).toBe(false);
  }
  expect(valueOf(replayBranch(archive, old.ref, session.catalog)).state).toEqual(old.session.state);
  const previous = valueOf(getBookRevision(revised, old.ref));
  expect(valueOf(viewBookRevision(revised, old.ref)).landing).toEqual(previous.landing);
  expect(valueOf(openBookBranch(revised, child.ref.id, session.catalog, db.getCard)).session.state).toEqual(child.session.state);
});

it.each([false, true])('uses the opponent’s knowledge when their window response selects from the author’s deck (revealed=%s)', reveal => {
  const session = scene(undefined, [90006, 90008]);
  const id = session.opening.remaining.main[0].instanceId;
  const prefix = complete(fromSession(session), manual(session, reveal ? [
    { kind: 'reveal', card: { instanceId: id, location: main }, toPlayer: 'opponent', observedInstanceId: id },
  ] : [pay]));
  const fork = valueOf(startWindowForkDraft(prefix, valueOf(listBookResponsePoints(prefix))[0], []));
  const answers: DraftAnswer[] = [{ kind: 'name', konamiId: 90001 }, select('manual'),
    { kind: 'manual', status: 'applied', operations: [send(id)], notes }];
  const result = commitBookDraft(fork.editor, { ...fork.draft, answers }, db.search);
  if (!reveal) {
    expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-presence-unknown', status: '情報不足' } });
    expect(Object.keys(prefix.book.heads)).toEqual([BASELINE_BRANCH_ID]);
  } else {
    if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
    expect(result.session.nodes.at(-1)!.executable.actor).toBe('opponent');
    expect(result.session.state.cards.find(card => card.instanceId === id)?.location).toEqual(grave);
  }
});

it('records an explicit deck reveal that observes which card survived an unknown draw', () => {
  const session = scene(undefined, [90006, 90008]);
  const [observed, other] = session.opening.remaining.main.map(card => card.instanceId);
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const draft = manual(session, []);
  const answers: DraftAnswer[] = [select('reveal'), name];
  const recipient = question(prefix.session, { ...draft, answers }, db.search);
  expect(recipient.kind).toBe('recipient');
  answers.push(select('self'));
  const next = question(prefix.session, { ...draft, answers }, db.search);
  if (next.kind === 'observedCard') answers.push(select(observed));
  answers.push(select('finish'), { kind: 'notes', notes });
  const recorded = complete(prefix, { ...draft, answers });
  const node = recorded.session.nodes.at(-1)!.executable;
  expect(node.clauses[0].operations[0]).toMatchObject({ kind: 'reveal', card: { instanceId: observed, location: main } });
  expect(recorded.session.state.cards.find(row => row.instanceId === drawId)?.possibleInstances?.actual).toEqual([other]);
});

it('keeps the target chosen before an unknown draw distinct throughout the same activation', () => {
  const namedDeck = { ...deck, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006, 90006]), definition([
    clause('aim', { kind: 'choose' }, { choices: [{ ...selectorChoice('t', namedDeck), kind: 'targets' }] }),
    clause('draw', { kind: 'draw', count: 1 }),
    clause('pick', { kind: 'choose' }, { isMandatory: false, choices: [selectorChoice('p', namedDeck)] }),
  ]));
  const [first, second] = session.opening.remaining.main.map(row => row.instanceId);
  const initial = activating(session);
  const effect = select(question(session, initial).candidates[0].id);
  const prefix = [effect, name, select(first), select('unknown')];
  const declined = complete(fromSession(session), { ...initial, answers: [...prefix, select('skip')] });
  const original = declined.session.nodes.at(-1)!.executable;
  const hidden = declined.session.state.cards.find(card => card.location.zone === 'hand'
    && card.possibleInstances?.actual.includes(second))!;
  expect(hidden.possibleInstances?.actual).toEqual([first, second]);
  for (const id of [first, second]) {
    expect(applyOperations(declined.session.state, [{ kind: 'reveal', card: { instanceId: hidden.instanceId, location: hand },
      observedInstanceId: id, toPlayer: 'self' }], { nodeId: 'node:observe', catalog: session.catalog }).ok).toBe(true);
    const answers = [...prefix, select('apply'), name, select(id)];
    expect(commitMoveDraft(session, { ...initial, answers }, db.search)).toMatchObject({
      kind: 'refusal', diagnostic: { code: 'deck-selection-unknown', status: '情報不足' } });
    const choose: ExecutableNode = { ...original, clauses: [...original.clauses.slice(0, 2),
      { clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'cards', choiceKey: 'p', cards: [id], fromDeck: 'self' }] }] };
    for (const intent of ['commit', 'replay'] as const) {
      expect(applyNode(session.state, choose, session.catalog, intent)).toMatchObject({
        ok: false, status: '情報不足', diagnostic: { code: 'deck-selection-unknown' } });
    }
  }
});

it.each([false, true])('accepts either representative after a specified draw, return and unknown draw (shuffle %s)', shuffle => {
  const session = scene(undefined, [90006, 90006]);
  const ids = session.opening.remaining.main.map(row => row.instanceId);
  const specified = complete(fromSession(session), manual(session, [draw(session, ids[0])]));
  const returned = complete(specified, manual(session, [{ kind: 'move', cause: 'effect', reason: 'return',
    card: { instanceId: ids[0], location: hand }, to: main },
    ...(shuffle ? [{ kind: 'shuffle', player: 'self', outcome: 'unknown' } as const] : [])]));
  const hidden = complete(returned, manual(session, [draw(session)]));
  for (const id of ids) {
    expect(applyOperations(hidden.session.state, [{ kind: 'reveal', card: { instanceId: drawId, location: hand },
      observedInstanceId: id, toPlayer: 'self' }], { nodeId: 'node:observe', catalog: session.catalog }).ok).toBe(true);
    const picked = complete(hidden, manual(session, [send(id)]));
    expect(picked.session.nodes.at(-1)!.executable.premises).toEqual([]);
    for (const board of [hidden.session.state, picked.session.state]) {
      const slot = board.cards.find(card => card.instanceId === drawId)!;
      const possible = getCandidates(slot, 'self');
      expect(possible.length).toBeGreaterThan(0);
      expect(possible.every(id => ids.includes(id))).toBe(true);
    }
    const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
    expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
  }
});

it.each(['5', '6'])('recovers an untagged mixed-zone choice across a draw correction (evaluator %s)', evaluator => {
  const mixed = { ...deck, zones: ['hand', 'deck'] as const, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006, 90008]), definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('pick', mixed),
      { kind: 'option', key: 'reply', optionKeys: ['one', 'two'], optionLabels: { one: '一方', two: '他方' } }] })]));
  const [first, second] = session.opening.remaining.main.map(row => row.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, second)]));
  const initial = activating(session);
  const chosen = complete(drawn, { ...initial, answers: [select(question(drawn.session, initial).candidates[0].id), name, select('one')] });
  const old = chosen.session.nodes.at(-1)!;
  const untagged: ExecutableNode = { ...old.executable, versions: { ...old.executable.versions, evaluator }, clauses: [{ ...old.executable.clauses[0],
    choices: [{ kind: 'cards', choiceKey: 'pick', cards: [first] }, old.executable.clauses[0].choices[1]] }] };
  const historical = { ...old.historical, versions: untagged.versions };
  const book = { ...chosen.book, nodes: { ...chosen.book.nodes, [untagged.id]: { executable: untagged, historical } } };
  const legacy = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  expect(legacy.repair).toBeUndefined();
  const edit = valueOf(startActionEdit(legacy, 0, 'replace'));
  const change = commitMoveDraft(edit.session, manual(session, evaluator === '5' ? [draw(session, second), pay] : [draw(session, first)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  const updated = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const repaired = valueOf(openBookBranch(updated, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const revision = valueOf(getBookRevision(updated, repaired.ref));
  const failed = updated.nodes[revision.branch.tip!];
  if (evaluator === '5') {
    expect(repaired.repair).toBeUndefined();
    expect(failed.executable.versions.evaluator).toBe('5');
    expect(failed.historical.summary).toBe(historical.summary);
    expect(failed.historical.judgment.status).toBe(historical.judgment.status);
    expect(failed.executable.clauses[0].choices[0]).not.toHaveProperty('fromDeck');
    const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
    expect(valueOf(rejudgeBranch(archive, repaired.ref, session.catalog)).blockedAt).toBeUndefined();
    expect(valueOf(replayBranch(archive, legacy.ref, session.catalog)).state).toEqual(legacy.session.state);
    expect(updated.nodes[untagged.id]).toEqual({ executable: untagged, historical });
    const reply = valueOf(listBookChoices(repaired, failed.executable.id, db.search)).find(row => row.choiceKey === 'reply')!;
    const fork = valueOf(startChoiceForkDraft(repaired, reply, db.search));
    const child = complete(fork.editor, { ...fork.draft, answers: [select('two')] });
    const childArchive = valueOf(readArchive(valueOf(getBookArchive(child.book))));
    expect(valueOf(replayBranch(childArchive, child.ref, session.catalog)).state).toEqual(child.session.state);
    return;
  }
  expect(repaired.repair?.firstActionIndex).toBe(1);
  expect(failed.historical).toMatchObject({ operationsApplied: false, judgment: {
    status: '条件を満たさない', finding: { code: 'deck-card-absent' } } });
  expect(failed.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: ['self'] });
  expect(updated.nodes[untagged.id].executable).toEqual(untagged);
  const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
  expect(valueOf(rejudgeBranch(archive, repaired.ref, session.catalog)).blockedAt?.code).toBe('deck-card-absent');
  expect(valueOf(replayBranch(archive, legacy.ref, session.catalog)).state).toEqual(legacy.session.state);
});

it.each([90006, 90008])('offers a deck slot for an unrestricted choice and preserves both possible draws (second CID %i)', cid => {
  const session = withEffects(scene(undefined, [90006, cid]), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('any', deck)] })]));
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const slot = prefix.session.state.cards.find(row => row.location.zone === 'deck')!;
  const initial = activating(session);
  const answers = [select(question(prefix.session, initial).candidates[0].id)];
  expect(question(prefix.session, { ...initial, answers }, db.search).candidates.map(row => row.id)).toContain(slot.instanceId);
  const picked = complete(prefix, { ...initial, answers: [...answers, select(slot.instanceId)] });
  const node = picked.session.nodes.at(-1)!;
  expect(node.historical.judgment.status).toBe('合法');
  expect(node.executable.clauses[0].choices[0]).toMatchObject({ cards: [slot.instanceId] });
  expect(picked.session.state.layouts).toEqual(prefix.session.state.layouts);
  const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
  expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
});

it.each([0, 1])('summons with interchangeable deck material %i by its original ID through draft and replay', index => {
  const namedDeck = { ...deck, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006, 90006]), definition([clause('summon',
    { kind: 'summon', method: 'special', selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' },
      materials: { choiceKey: 'material', to: 'graveyard' } }, { choices: [selectorChoice('material', namedDeck)] })]));
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const material = session.opening.remaining.main[index].instanceId;
  const built = drive(prefix.session, activating(session), q => {
    if (q.kind === 'searchName') return name;
    if (q.kind === 'cards') return select(material);
    return select(q.candidates[0].id);
  }, db.search);
  const picked = complete(prefix, built.draft);
  const node = picked.session.nodes.at(-1)!;
  expect(node.historical.judgment.status).toBe('合法');
  expect(node.executable.clauses[0].operations).toMatchObject([{ kind: 'summon',
    materials: [{ card: { instanceId: material, location: main }, to: grave }] }]);
  const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
  expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
});

it('classifies a named card drawn from the deck identically in the draft, direct commit and replay', () => {
  const session = withEffects(scene(undefined, [90006, 90008]), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('copy', { ...deck, konamiIds: [90006] })] })]));
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const initial = activating(session);
  const withDraw = (id: InstanceId) => complete(fromSession(session), manual(session, [draw(session, id)]));
  const available = withDraw(b);
  const answers = [select(question(available.session, initial).candidates[0].id), name];
  const chosen = complete(available, { ...initial, answers });
  const absent = withDraw(a);
  const failure = commitMoveDraft(absent.session, { ...initial, answers }, db.search);
  if (failure.kind !== 'refusal') throw Error(failure.kind);
  expect(failure.diagnostic).toMatchObject({ code: 'deck-card-absent', status: '条件を満たさない' });
  const [pass, pick] = chosen.session.nodes.slice(-2).map(row => row.executable);
  const before = valueOf(applyNode(absent.session.state, pass, session.catalog));
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(before, pick, session.catalog, intent)).toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: failure.diagnostic.code, reason: failure.diagnostic.reason } });
    const invalid = { ...pick, clauses: [{ ...pick.clauses[0], choices: [{ kind: 'cards' as const,
      choiceKey: 'copy', cards: ['instance:missing' as InstanceId] }] }] };
    expect(applyNode(before, invalid, session.catalog, intent)).toMatchObject({ ok: false,
      diagnostic: { code: 'instance-not-in-origin' } });
  }
});

it('distinguishes an absent selected copy from an absent name when its sibling is still in the deck', () => {
  const session = scene(undefined, [90006, 90006]);
  const [first, second] = session.opening.remaining.main.map(row => row.instanceId);
  const after = complete(fromSession(session), manual(session, [draw(session, first)]));
  expect(commitMoveDraft(after.session, manual(session, [send(first)]))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'instance-not-in-origin', status: 'ルール上不可能' } });
  expect(commitMoveDraft(after.session, manual(session, [send(second)])).kind).toBe('complete');
});

it('recovers a hand-only origin from the pinned definition when the current selector adds the deck', () => {
  const pickFrom = (zones: ('hand' | 'deck')[], revision: string) => definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('copy', { ...deck, zones })] }),
  ], { revision });
  const session = withEffects(scene(), pickFrom(['hand'], '1'));
  const draft = activating(session);
  const selected = session.opening.hand[1].card.instanceId;
  const editor = complete(fromSession(session), { ...draft, answers: [
    select(question(session, draft).candidates[0].id), select(selected)] });
  const saved = editor.session.nodes.at(-1)!.executable.clauses[0].choices[0];
  expect(saved).toMatchObject({ fromDeck: [null] });
  const catalog = { ...session.catalog, cards: session.catalog.cards.map(row => row.effects.length
    ? { ...row, previousEffects: row.effects, effects: [pickFrom(['hand', 'deck'], '2')] } : row) };
  const raw = valueOf(getBookArchive(editor.book));
  const legacy = { kind: 'cards' as const, choiceKey: 'copy', cards: [selected] };
  const id = editor.session.nodes.at(-1)!.executable.id;
  const archive = valueOf(readArchive({ ...raw, nodes: raw.nodes.map(row => row.executable.id !== id ? row : {
    ...row, executable: { ...row.executable, clauses: [{ ...row.executable.clauses[0], choices: [legacy] }] } }) }));
  const report = valueOf(rejudgeBranch(archive, editor.ref, catalog));
  expect(report.blockedAt).toBeUndefined();
  expect(report.changed.map(row => row.nodeId)).not.toContain(id);
  expect(legacy).not.toHaveProperty('fromDeck');
});

it.each([false, true])('keeps a pinned deck target after a draw correction and a hand-only definition update (explicit origin %s)', explicit => {
  const effect = (zone: 'deck' | 'hand', revision: string) => definition([
    clause('aim', { kind: 'choose' }, { choices: [{ ...selectorChoice('target',
      { ...deck, zones: [zone], konamiIds: [90006] }), kind: 'targets' }] }),
  ], { revision });
  const session = withEffects(scene(undefined, [90006, 90008]), effect('deck', '1'));
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const initial = activating(session);
  const picked = complete(drawn, { ...initial, answers: [select(question(drawn.session, initial).candidates[0].id), name] });
  const following = complete(picked, resolving());
  const old = picked.session.nodes.at(-1)!;
  const [row] = old.executable.clauses;
  const legacy = { kind: 'targets' as const, choiceKey: 'target', cards: [a] };
  expect(row.choices[0]).toEqual({ ...legacy, fromDeck: 'self' });
  const executable = explicit ? old.executable : { ...old.executable, clauses: [{ ...row, choices: [legacy] }] };
  const book = { ...following.book, nodes: { ...following.book.nodes, [executable.id]: { ...old, executable } } };
  const parent = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const change = commitMoveDraft(edit.session, manual(session, [draw(session, a)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  const updated = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const repaired = valueOf(openBookBranch(updated, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  expect(repaired.repair?.firstActionIndex).toBe(1);
  const revision = valueOf(getBookRevision(updated, repaired.ref));
  const targetId = revision.actions[1].at(-1)!;
  const catalog = { ...session.catalog, cards: session.catalog.cards.map(card => card.effects.length
    ? { ...card, previousEffects: card.effects, effects: [effect('hand', '2')] } : card) };
  const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
  const before = JSON.stringify(archive);
  const report = valueOf(rejudgeBranch(archive, repaired.ref, catalog));
  expect(report.blockedAt).toMatchObject({ nodeId: targetId, code: 'deck-card-absent' });
  expect(updated.nodes[targetId].historical.operationsApplied).toBe(false);
  expect(report.awaitingRecheck.map(({ nodeId, blockedBy }) => [nodeId, blockedBy]))
    .toEqual(revision.actions[2].map(id => [id, targetId]));
  const originalReview = valueOf(rejudgeBranch(archive, parent.ref, catalog));
  expect(originalReview.blockedAt).toMatchObject({ nodeId: old.executable.id, code: 'selector-mismatch' });
  expect(originalReview.changed.find(row => row.nodeId === old.executable.id)).toMatchObject({
    previous: { operationsApplied: true }, current: { operationsApplied: false },
  });
  expect(valueOf(replayBranch(archive, parent.ref, catalog)).state).toEqual(parent.session.state);
  expect(JSON.stringify(archive)).toBe(before);
});

function makeLinkPinnedResolution(kind: 'cards' | 'targets', zone: 'deck' | 'hand') {
  const effect = (zones: ('deck' | 'hand')[], revision: string) => definition([
    clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [
      { ...selectorChoice('chosen', { ...deck, zones }), kind }] }),
  ], { revision });
  const session = withEffects(scene(undefined, [90006, 90008]), effect([zone], '1'));
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const initial = activating(session);
  const active = complete(drawn, { ...initial, answers: [select(question(drawn.session, initial).candidates[0].id)] });
  const link = active.session.state.chain!.links[0].link;
  const selected = zone === 'deck' ? a : b;
  const chosen = { kind, choiceKey: 'chosen', cards: [selected] };
  const resolved = valueOf(commitBookAction(active, current => commitPlayerAction(current, [
    ({ state }) => ({ lifecycle: { kind: 'pass', window: state.window! }, summary: 'pass', checked: 'pass' }),
    () => ({ lifecycle: { kind: 'resolve', chainId: link.chainId, linkId: link.id }, summary: 'pick', checked: 'pick',
      clauses: [{ clauseKey: 'pick', phase: 'resolution', choices: [chosen], operations: [], status: 'applied' }] }),
    ({ nextId }) => ({ lifecycle: { kind: 'closeChain', chainId: link.chainId,
      opens: { kind: 'afterChain', id: nextId('window'), chainId: link.chainId } }, summary: 'close', checked: 'close' }),
  ])));
  const editor = complete(resolved, manual(resolved.session, [pay]));
  const record = resolved.session.nodes.at(-2)!;
  expect(record.executable.versions.definitions).toEqual([]);
  const catalogWith = (zones: ('deck' | 'hand')[]) => ({ ...session.catalog, cards: session.catalog.cards.map(card =>
    card.effects.length ? { ...card, previousEffects: card.effects, effects: [effect(zones, '2')] } : card) });
  const legacy = { ...editor.book, nodes: { ...editor.book.nodes, [record.executable.id]: { ...record, executable: {
    ...record.executable, clauses: [{ ...record.executable.clauses[0], choices: [chosen] }] } } } };
  return { session, a, editor, record, legacy, catalogWith };
}

it.each(['cards', 'targets'] as const)('records a new %s deck origin when only the activation link pins the resolution', kind => {
  const { record } = makeLinkPinnedResolution(kind, 'deck');
  expect(record.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self' });
});

it.each(['cards', 'targets'] as const)('rejudges a corrected %s resolution from the pinned link after narrowing', kind => {
  const { session, a, editor, record, legacy, catalogWith } = makeLinkPinnedResolution(kind, 'deck');
  for (const book of [legacy, editor.book]) {
    const parent = valueOf(openBookBranch(book, editor.ref.id, session.catalog, db.getCard));
    const edit = valueOf(startActionEdit(parent, 0, 'replace'));
    const change = commitMoveDraft(edit.session, manual(session, [draw(session, a)]));
    if (change.kind !== 'complete') throw Error(change.kind);
    const revised = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
    const open = valueOf(openBookBranch(revised, editor.ref.id, session.catalog, db.getCard));
    const revision = valueOf(getBookRevision(revised, open.ref));
    const failed = revision.actions[2][1];
    const raw = valueOf(getBookArchive(revised));
    const archive = valueOf(readArchive(raw));
    const catalog = catalogWith(['hand']);
    const report = valueOf(rejudgeBranch(archive, open.ref, catalog));
    expect(report.blockedAt).toMatchObject({ nodeId: failed, code: 'deck-card-absent' });
    expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy])).toEqual(
      [revision.actions[2][2], ...revision.actions[3]].map(id => [id, failed]));
    expect(revised.nodes[failed].historical.operationsApplied).toBe(false);
    const old = valueOf(rejudgeBranch(archive, parent.ref, catalog));
    expect(old.blockedAt).toMatchObject({ nodeId: record.executable.id, code: 'selector-mismatch' });
    expect(valueOf(replayBranch(archive, parent.ref, catalog)).state).toEqual(parent.session.state);
  }
});

it.each(['cards', 'targets'] as const)('widens an unchanged hand %s resolution and reports a known mismatch for deck-only', kind => {
  const { editor, record, legacy, catalogWith } = makeLinkPinnedResolution(kind, 'hand');
  for (const book of [legacy, editor.book]) {
    const archive = valueOf(readArchive(valueOf(getBookArchive(book))));
    const widened = valueOf(rejudgeBranch(archive, editor.ref, catalogWith(['hand', 'deck'])));
    expect(widened.blockedAt).toBeUndefined();
    expect(widened.changed.map(row => row.nodeId)).not.toContain(record.executable.id);
    const narrowed = valueOf(rejudgeBranch(archive, editor.ref, catalogWith(['deck'])));
    expect(narrowed.blockedAt).toMatchObject({ nodeId: record.executable.id, code: 'selector-mismatch' });
    expect(narrowed.changed.find(row => row.nodeId === record.executable.id)?.current)
      .toMatchObject({ operationsApplied: false, judgment: { status: '条件を満たさない' } });
  }
});

it('forks the second choice after a recoverable untagged shared choice and rejects a changed origin or copy', () => {
  const mixed = { ...deck, zones: ['hand', 'deck'] as const, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006, 90006]), definition([
    clause('choose', { kind: 'choose' }, { choices: [selectorChoice('first', mixed),
      { key: 'mode', kind: 'option', optionKeys: ['one', 'two'], optionLabels: { one: '一方', two: '他方' } }] })]));
  const initial = activating(session);
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const picked = complete(fromSession(session), { ...initial, answers: [
    select(question(session, initial).candidates[0].id), name, select(a), select('one')] });
  const old = picked.session.nodes.at(-1)!;
  const [row] = old.executable.clauses;
  const first = { kind: 'cards' as const, choiceKey: 'first', cards: [a] };
  const executable = { ...old.executable, clauses: [{ ...row, choices: [first, row.choices[1]] }] };
  const book = { ...picked.book, nodes: { ...picked.book.nodes, [executable.id]: { ...old, executable } } };
  const legacy = valueOf(openBookBranch(book, picked.ref.id, session.catalog, db.getCard));
  const point = valueOf(listBookChoices(legacy, executable.id, db.search)).find(row => row.choiceKey === 'mode')!;
  const fork = valueOf(startChoiceForkDraft(legacy, point, db.search));
  const child = complete(fork.editor, { ...fork.draft, answers: [select('two')] });
  const alternative = child.session.nodes.at(-1)!.executable;
  const archive = valueOf(readArchive(valueOf(getBookArchive(child.book))));
  expect(valueOf(replayBranch(archive, child.ref, session.catalog)).state).toEqual(child.session.state);
  expect(child.book.nodes[executable.id].executable).toEqual(executable);
  const baseline = valueOf(openBookBranch(child.book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(baseline, 0, 'replace'));
  const replacement = commitMoveDraft(edit.session, { ...initial, answers: [
    select(question(edit.session, initial).candidates[0].id), name, select(a), select('two')] }, db.search);
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const preview = valueOf(prepareActionEdit(edit, replacement.session));
  expect(preview.revised.map(row => row.id)).toEqual([BASELINE_BRANCH_ID]);
  expect(preview.result.heads[child.ref.id]).toBe(child.ref.revision);
  const parent = valueOf(readArchive(valueOf(getBookArchive(book))));
  for (const changed of [{ ...first, fromDeck: [null] }, { ...first, cards: [b] }]) {
    const clause = alternative.clauses[0];
    const invalid = { ...alternative, clauses: [{ ...clause, choices: [changed, clause.choices[1]] }] };
    expect(forkBranch(parent, legacy.ref, child.ref, { kind: 'choice', nodeId: executable.id,
      choiceKey: 'mode', clauseKey: 'choose', alternative: invalid }, session.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'fork-point-invalid' } });
  }
});

it('uses the current hand location of a material selected in the deck before a move', () => {
  const namedDeck = { ...deck, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006]), definition([
    clause('add', { kind: 'move', selector: namedDeck, cause: 'effect', reason: 'addToHand', to: 'hand' },
      { choices: [selectorChoice('material', namedDeck)] }),
    clause('summon', { kind: 'summon', method: 'special', selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' },
      materials: { choiceKey: 'material', to: 'graveyard' } })]));
  const material = session.opening.remaining.main[0].instanceId;
  const draft = drive(session, activating(session), q => q.kind === 'searchName' ? name : select(q.candidates[0].id), db.search).draft;
  const picked = complete(fromSession(session), draft);
  const node = picked.session.nodes.at(-1)!;
  expect(node.historical.judgment.status).toBe('合法');
  expect(node.executable.clauses[1].operations).toMatchObject([{ kind: 'summon',
    materials: [{ card: { instanceId: material, location: hand }, to: grave }] }]);
  expect(valueOf(applyNode(session.state, node.executable, session.catalog))).toEqual(picked.session.state);
  const archive = valueOf(readArchive(valueOf(getBookArchive(picked.book))));
  expect(valueOf(replayBranch(archive, picked.ref, session.catalog)).state).toEqual(picked.session.state);
});

it('keeps an untagged evaluator-5 target in hand for pinned resolution and rejudges its original deck choice', () => {
  const mixed = { ...deck, zones: ['hand', 'deck'] as const, konamiIds: [90006] };
  const session = withEffects(scene(undefined, [90006, 90008]), definition([
    clause('aim', { kind: 'choose' }, { choices: [{ ...selectorChoice('target', mixed), kind: 'targets' }] }),
    clause('send', { kind: 'move', selector: mixed, to: 'graveyard', cause: 'effect', reason: 'send' },
      { phase: 'resolution', subjectChoice: 'target' })]));
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const initial = activating(session);
  const picked = complete(drawn, { ...initial, answers: [select(question(drawn.session, initial).candidates[0].id), name] });
  const old = picked.session.nodes.at(-1)!;
  const [aim] = old.executable.clauses;
  const target = { kind: 'targets' as const, choiceKey: 'target', cards: [a] };
  const versions = { ...old.executable.versions, evaluator: '5' };
  const executable = { ...old.executable, versions, clauses: [{ ...aim, choices: [target] }] };
  const book = { ...picked.book, nodes: { ...picked.book.nodes, [executable.id]: { executable,
    historical: { ...old.historical, versions } } } };
  const legacy = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(legacy, 0, 'replace'));
  const change = commitMoveDraft(edit.session, manual(session, [draw(session, a)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  const updated = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const revised = valueOf(openBookBranch(updated, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  expect(revised.repair).toBeUndefined();
  const bound = revised.session.state.chain!.links[0].activationChoices![0];
  expect(bound.targetLocations).toEqual([{ instanceId: a, location: hand }]);
  expect(bound.choices).toEqual([target]);
  const saved = revised.session.nodes.at(-1)!.executable;
  const choice = saved.clauses[0].choices[0];
  expect(choice).toEqual({ ...target, rejudgmentFromDeck: ['self'] });
  for (const [origin, code] of [[[], 'missing-entry'], [['self', null], 'unexpected-field']] as const) {
    const malformed = { ...saved, clauses: [{ ...saved.clauses[0], choices: [{ ...choice, rejudgmentFromDeck: origin }] }] };
    expect(decodeExecutableNode(malformed)).toMatchObject({ ok: false, diagnostic: { code } });
  }
  const action = revised.session.actions.at(-1)!;
  let beforeTarget = action.before;
  for (const id of action.nodeIds.slice(0, -1)) beforeTarget = valueOf(applyNode(beforeTarget,
    updated.nodes[id].executable, session.catalog, 'replay'));
  const explicit = { ...saved, clauses: [{ ...saved.clauses[0], choices: [{ ...target, fromDeck: 'self' as const }] }] };
  const pinned = valueOf(applyNode(beforeTarget, explicit, session.catalog, 'replay'));
  expect(pinned.chain!.links[0].activationChoices![0].targetLocations).toEqual([{ instanceId: a, location: main }]);
  const finished = complete(revised, drive(revised.session, resolving()).draft);
  const applied = finished.session.nodes.slice(revised.session.nodes.length);
  for (const intent of ['commit', 'replay'] as const) {
    let board = revised.session.state;
    for (const row of applied) board = valueOf(applyNode(board, row.executable, session.catalog, intent));
    expect(board.cards.find(row => row.instanceId === a)?.location).toEqual(grave);
    expect(board).toEqual(finished.session.state);
  }
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(finished.book))))));
  expect(valueOf(replayBranch(archive, finished.ref, session.catalog)).state).toEqual(finished.session.state);
  const judgment = valueOf(rejudgeBranch(archive, finished.ref, session.catalog));
  expect(judgment.blockedAt).toMatchObject({ code: 'deck-card-absent', nodeId: revised.session.nodes.at(-1)!.executable.id });
  expect(judgment.awaitingRecheck.map(row => row.nodeId)).toEqual(applied.map(row => row.executable.id));
  expect(valueOf(replayBranch(archive, legacy.ref, session.catalog)).state).toEqual(legacy.session.state);
});

it.each(['application', 'successfulActivation'] as const)('exchanges copies after resolution only for a released instance use (%s)', consumeOn => {
  const effect = definition([], { konamiId: 90006, usage: [{ key: 'limit', scope: 'instance', period: 'turn',
    limit: 1, reserveAt: 'activation', consumeOn }] });
  const session = withEffects(scene(undefined, [90006, 90006]), effect);
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const first = complete(fromSession(session), manual(session, [draw(session, a)]));
  const draft: MoveDraft = { request: { kind: 'activation', source: a }, answers: [] };
  const active = complete(first, drive(first.session, draft).draft);
  const use = active.session.state.usages[0];
  expect(use.subject).toMatchObject({ scope: 'instance', instanceId: a });
  expect(use.reservations).toHaveLength(1);
  const resolved = complete(active, drive(active.session, resolving()).draft);
  const released = consumeOn === 'application';
  expect(resolved.session.state.usages[0]).toMatchObject({ consumed: released ? 0 : 1, reservations: [] });
  const returned = complete(resolved, manual(session, [{ kind: 'move', cause: 'effect', reason: 'return',
    card: { instanceId: a, location: hand }, to: main }]));
  const hidden = complete(returned, manual(session, [draw(session)]));
  for (const id of [a, b]) {
    const result = commitBookDraft(hidden, manual(session, [send(id)]));
    if (!released) {
      expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-selection-unknown', status: '情報不足' } });
      continue;
    }
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    const nodes = result.session.nodes.slice(hidden.session.nodes.length);
    for (const intent of ['commit', 'replay'] as const) {
      let board = hidden.session.state;
      for (const row of nodes) board = valueOf(applyNode(board, row.executable, session.catalog, intent));
      expect(board).toEqual(result.session.state);
    }
    const archive = valueOf(readArchive(valueOf(getBookArchive(result.editor.book))));
    expect(valueOf(replayBranch(archive, result.editor.ref, session.catalog)).state).toEqual(result.session.state);
  }
});
