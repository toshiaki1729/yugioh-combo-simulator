import { expect, it } from 'vitest';
import { applyNode, correctSharedStep, decodeExecutableNode, forkBranch, readArchive, rejudgeBranch, replayBranch,
  type InstanceId } from '../../src/core';
import { commitBookDraft, commitMoveDraft, getBookArchive, getBookRevision, listBookChoices, openBookBranch,
  prepareActionEdit, publishActionEdit, startActionEdit, startBookFork, startChoiceForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, drive, question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { db, scene } from './scene';
import { commitManualChoice, complete, draw, drawId, fromSession, grave, hand, makeLinkPinnedResolution,
  manual, pay, send } from './selectionScene';

for (const kind of ['cards', 'targets'] as const) for (const zone of ['deck', 'hand'] as const) {
  it.each([false, true])(`forks and reopens a ${zone} ${kind} resolution (repeat pin %s)`, repeated => {
    const { editor, record, session } = makeLinkPinnedResolution(kind, zone, repeated, [90006, 90008, 90008]);
    const [point] = valueOf(listBookChoices(editor, record.executable.id, db.search));
    const fork = valueOf(startChoiceForkDraft(editor, point, db.search));
    const choice = record.executable.clauses[0].choices[0];
    if (!('cards' in choice)) throw Error('Expected card selection');
    const answer = question(fork.editor.session, fork.draft, db.search).candidates.find(row =>
      !row.diagnostic && !choice.cards.includes(row.id as InstanceId))!;
    const child = complete(fork.editor, { ...fork.draft, answers: [select(answer.id)] });
    const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(child.book))))));
    expect(valueOf(replayBranch(archive, child.ref, session.catalog)).state).toEqual(child.session.state);
  });
}

it.each(['cards', 'targets', 'operand', 'source'] as const)(
  'blocks a corrected unknown draw before the hand %s and reopens the previous revision', kind => {
    const selector = { ...deck, zones: ['hand'] as const, konamiIds: [90008] };
    const choices = kind === 'operand' ? [] : [{ ...selectorChoice('chosen', selector),
      kind: kind === 'targets' ? 'targets' as const : 'cards' as const }];
    const effect = kind === 'source' ? definition([], { konamiId: 90008 }) : definition([
      clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector }, { choices })]);
    const session = withEffects(scene(undefined, [90006, 90008]), effect);
    const [, b] = session.opening.remaining.main;
    const start = complete(fromSession(session), manual(session, [pay]));
    const sibling = valueOf(startBookFork(start.book, start.ref.id, { kind: 'window',
      nodeId: start.session.nodes.at(-1)!.executable.id, windowId: start.session.state.window!.id }, session.catalog, db.getCard));
    const baseline = valueOf(openBookBranch(sibling.book, start.ref.id, session.catalog, db.getCard));
    const drawn = complete(baseline, manual(session, [draw(session, b.instanceId)]));
    const request = { kind: 'activation' as const, source: kind === 'source' ? b.instanceId
      : session.opening.hand[0].card.instanceId };
    const draft = drive(drawn.session, { request, answers: [] }, q => q.kind === 'effect'
      ? undefined : select(b.instanceId)).draft;
    const active = complete(drawn, draft);
    const parent = complete(active, resolving());
    const edit = valueOf(startActionEdit(parent, 1, 'replace'));
    const change = commitMoveDraft(edit.session, manual(session, [draw(session)]));
    if (change.kind !== 'complete') throw Error(change.kind);
    const updated = valueOf(publishActionEdit(parent.book, valueOf(prepareActionEdit(edit, change.session))));
    const opened = valueOf(openBookBranch(updated, parent.ref.id, session.catalog, db.getCard));
    const revision = valueOf(getBookRevision(updated, opened.ref));
    const [pass, failed] = revision.actions[2];
    expect(updated.nodes[failed].historical).toMatchObject({ operationsApplied: false, judgment: { status: '情報不足' } });
    expect(opened.repair?.firstActionIndex).toBe(2);
    const state = valueOf(applyNode(opened.session.state, updated.nodes[pass].executable, session.catalog));
    for (const intent of ['commit', 'replay'] as const) expect(applyNode(state,
      updated.nodes[failed].executable, session.catalog, intent)).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'hand-selection-unknown' } });
    const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
    const report = valueOf(rejudgeBranch(archive, opened.ref, session.catalog));
    expect(report.blockedAt).toMatchObject({ nodeId: failed, code: 'hand-selection-unknown' });
    expect(report.awaitingRecheck.map(row => row.nodeId)).toEqual(revision.actions[3]);
    expect(valueOf(replayBranch(archive, parent.ref, session.catalog)).state).toEqual(parent.session.state);
    expect(updated.heads[sibling.ref.id]).toBe(sibling.ref.revision);
    expect(valueOf(replayBranch(archive, sibling.ref, session.catalog)).state).toEqual(sibling.session.state);
    if (kind === 'source') {
      const sources = question(opened.session, { request: { kind: 'activation' }, answers: [] });
      expect(sources.candidates.find(row => row.id === drawId)?.diagnostic?.code).toBe('selector-fact-unknown');
      expect(commitBookDraft(opened, { request: { ...request, source: drawId }, answers: [] }, db.search))
        .toMatchObject({ kind: 'refusal', diagnostic: { status: '情報不足', code: 'selector-fact-unknown' } });
    } else {
      const fresh = question(opened.session, { request, answers: draft.answers.slice(0, 1) });
      expect(fresh.candidates.find(row => row.id === drawId)?.diagnostic?.status).toBe('情報不足');
    }
    expect(commitBookDraft(opened, draft, db.search).kind).toBe('refusal');
  });

it('nests link-pinned choice forks, keeps both children on a suffix correction and refuses changed pins', () => {
  const { editor, record, session } = makeLinkPinnedResolution('cards', 'hand');
  function branch(parent: typeof editor, id: typeof record.executable.id) {
    const [point] = valueOf(listBookChoices(parent, id, db.search));
    const start = valueOf(startChoiceForkDraft(parent, point, db.search));
    const candidate = question(start.editor.session, start.draft, db.search).candidates.find(row => !row.diagnostic)!;
    return complete(start.editor, { ...start.draft, answers: [select(candidate.id)] });
  }
  const child = branch(editor, record.executable.id);
  const alternative = child.session.nodes.find(row => row.executable.choiceOrigin)!.executable;
  const nested = branch(child, alternative.id);
  const archive = valueOf(readArchive(valueOf(getBookArchive(nested.book))));
  expect(valueOf(replayBranch(archive, nested.ref, session.catalog)).state).toEqual(nested.session.state);
  const original = valueOf(readArchive(valueOf(getBookArchive(editor.book))));
  const [pin] = alternative.versions.definitions;
  for (const bad of [{ ...pin, revision: 'other' }, { ...pin, effectKey: 'other' }]) {
    const invalid = { ...alternative, versions: { ...alternative.versions, definitions: [bad] } };
    expect(forkBranch(original, editor.ref, child.ref, { kind: 'choice', nodeId: record.executable.id,
      clauseKey: 'pick', choiceKey: 'chosen', alternative: invalid }, session.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'fork-point-invalid' } });
    expect(Object.keys(editor.book.heads)).toEqual([editor.ref.id]);
  }
  const parent = valueOf(openBookBranch(nested.book, editor.ref.id, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 2, 'replace'));
  const replacement = drive(edit.session, resolving(), q => q.kind === 'cards'
    ? select(session.opening.hand[1].card.instanceId) : undefined);
  const change = commitMoveDraft(edit.session, replacement.draft);
  if (change.kind !== 'complete') throw Error(change.kind);
  const preview = valueOf(prepareActionEdit(edit, change.session));
  // The action also replaces the leading pass shared by all three paths.
  expect(new Set(preview.revised.map(row => row.id))).toEqual(new Set([parent.ref.id, child.ref.id, nested.ref.id]));
  for (const ref of [child.ref, nested.ref]) {
    const reopened = valueOf(openBookBranch(preview.result, ref.id, session.catalog, db.getCard));
    expect(reopened.repair).toBeUndefined();
  }
  // A correction to the resolution node alone keeps the prefix and both other choices.
  const resolution = change.session.nodes.filter(row => row.executable.lifecycle.kind === 'resolve').at(-1)!.executable;
  const replacementNode = { ...record.executable, clauses: resolution.clauses, versions: resolution.versions };
  const result = valueOf(correctSharedStep(valueOf(getBookArchive(nested.book)), { kind: 'replace', node: replacementNode }, 'edited', session.catalog));
  expect(result.branches.map(row => row.branch.id)).toEqual([parent.ref.id]);
});

it.each(['new', 'untagged', 'evaluator-5'])('keeps the original hand of a hand/graveyard choice without an operand (%s)', version => {
  const selector = { ...deck, zones: ['hand', 'graveyard'] as const };
  const session = withEffects(scene(), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('chosen', selector)] })]));
  const picked = session.opening.hand[1].card.instanceId;
  const before = complete(fromSession(session), manual(session, [pay]));
  const initial = activating(session);
  const recorded = complete(before, { ...initial, answers: [select(question(before.session, initial).candidates[0].id),
    select(picked)] });
  const row = recorded.session.nodes.at(-1)!;
  const node = row.executable;
  const chosen = node.clauses[0].choices[0];
  expect(chosen).toMatchObject({ fromDeck: [null], fromHand: ['self'] });
  const versions = version === 'evaluator-5' ? { ...node.versions, evaluator: '5' } : node.versions;
  const legacy = { kind: 'cards' as const, choiceKey: 'chosen', cards: [picked], fromDeck: [null] };
  const executable = { ...node, versions, clauses: [{ ...node.clauses[0], choices: [legacy] }] };
  const book = version === 'new' ? recorded.book : { ...recorded.book, nodes: { ...recorded.book.nodes,
    [node.id]: { executable, historical: { ...row.historical, versions } } } };
  const parent = valueOf(openBookBranch(book, recorded.ref.id, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const replacement = commitMoveDraft(edit.session, manual(session, [{ kind: 'move', card: { instanceId: picked,
    location: hand }, to: grave, reason: 'send', cause: 'effect' }]));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const updated = valueOf(prepareActionEdit(edit, replacement.session)).result;
  const current = valueOf(openBookBranch(updated, recorded.ref.id, session.catalog, db.getCard));
  expect(current.repair?.firstActionIndex).toBe(version === 'evaluator-5' ? undefined : 1);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(updated))))));
  expect(valueOf(replayBranch(archive, recorded.ref, session.catalog)).state).toEqual(parent.session.state);
  const judged = valueOf(rejudgeBranch(archive, current.ref, session.catalog));
  expect(judged.blockedAt?.code).toBe('instance-not-in-origin');
  const saved = updated.nodes[valueOf(getBookRevision(updated, current.ref)).actions[1][1]].executable;
  expect(saved.clauses[0].choices[0]).toMatchObject(version === 'evaluator-5'
    ? { rejudgmentFromHand: ['self'] } : { fromHand: ['self'] });
  for (const field of ['fromHand', 'rejudgmentFromHand']) {
    const malformed = { ...node, clauses: [{ ...node.clauses[0], choices: [{ ...chosen, [field]: [] }] }] };
    expect(decodeExecutableNode(malformed)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  }
});

it.each(['cards', 'targets'] as const)('uses an independent draw alias as origin evidence for an untagged manual %s', kind => {
  const session = scene(undefined, [90008, 90006, 90006]);
  const [b, a, other] = session.opening.remaining.main.map(card => card.instanceId);
  const ordered = { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [b], unordered: [a, other], knownBottom: [] } } as const;
  const secondId = 'instance:second';
  const prefix = complete(fromSession(session), manual(session, [ordered,
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates: [b] }] },
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: secondId, candidates: [a, other] }] }]));
  const choice = { kind, choiceKey: 'pick', cards: [a] };
  const operations = (id: InstanceId) => [{ kind: 'move', card: { instanceId: id, location: hand },
    to: grave, cause: 'effect', reason: 'send' } as const, send(a)];
  const outcomes = ([b, drawId] as const).map(spelling => {
    const editor = valueOf(commitManualChoice(prefix, choice, operations(spelling)));
    const last = editor.session.nodes.at(-1)!;
    expect(last.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self' });
    const archive = valueOf(readArchive(valueOf(getBookArchive(editor.book))));
    const replay = valueOf(replayBranch(archive, editor.ref, session.catalog));
    expect(replay.state).toEqual(editor.session.state);
    const discarded = replay.state.cards.filter(card => card.location.zone === 'graveyard');
    expect(discarded.map(card => card.identity)).toEqual(expect.arrayContaining([
      { kind: 'known', konamiId: 90006 }, { kind: 'known', konamiId: 90008 }]));
    return replay.state.cards.map(({ identity, location }) => ({ identity, location }));
  });
  expect(outcomes[0]).toEqual(outcomes[1]);
  expect(commitManualChoice(prefix, choice, operations(secondId))).toMatchObject({
    ok: false, diagnostic: { code: 'deck-choice-origin-unknown' } });
  const limited = { ...prefix, session: { ...prefix.session, state: { ...prefix.session.state,
    limitedViews: ['self' as const] } } };
  expect(commitManualChoice(limited, choice, operations(drawId))).toMatchObject({
    ok: false, diagnostic: { code: 'deck-choice-origin-unknown' } });
});

it('requires independent name evidence for a choice on an unknown opponent draw result', () => {
  const opponentHand = { side: 'other' as const, zones: ['hand'] as const };
  const make = (named: boolean) => definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('chosen', { ...opponentHand, ...(named && { konamiIds: [90008] }) })] })]);
  const session = withEffects(scene(), make(false));
  const editor = complete(fromSession(session), manual(session, [{
    kind: 'draw', player: 'opponent', results: [{ kind: 'unknown', resultId: drawId, candidates: [] }] }]));
  const request = activating(session);
  const draft = drive(editor.session, request, q => q.kind === 'cards' ? select(drawId) : undefined).draft;
  const result = complete(editor, draft);
  const [pass, record] = result.session.nodes.slice(-2);
  const named = withEffects(editor.session, make(true));
  const board = valueOf(applyNode(named.state, pass.executable, named.catalog));
  const choice = question(named, { ...draft, answers: draft.answers.slice(0, 1) });
  expect(choice.candidates.find(row => row.id === drawId)?.diagnostic?.code).toBe('selector-fact-unknown');
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(board, record.executable, named.catalog, intent)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { code: 'selector-fact-unknown' } });
  }
});

it('proves an unchosen manual hand operand before moving it, using only earlier observations', () => {
  const session = scene(undefined, [90006, 90008]);
  const [, b] = session.opening.remaining.main;
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const discard = { kind: 'move', cause: 'effect', reason: 'discard', to: grave,
    card: { instanceId: b.instanceId, location: hand } } as const;
  const reveal = { kind: 'reveal', card: { instanceId: drawId, location: hand },
    observedInstanceId: b.instanceId, toPlayer: 'self' } as const;
  expect(commitBookDraft(prefix, manual(session, [discard, reveal]), db.search)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'hand-selection-unknown' } });
  const accepted = complete(prefix, manual(session, [reveal, discard]));
  const archive = valueOf(readArchive(valueOf(getBookArchive(accepted.book))));
  expect(valueOf(replayBranch(archive, accepted.ref, session.catalog)).state).toEqual(accepted.session.state);
});

it('refuses an old non-deck choice when its original hand or graveyard cannot be recovered', () => {
  const session = scene(undefined, [90006, 90008]);
  const [, b] = session.opening.remaining.main;
  const start = complete(fromSession(session), manual(session, [draw(session)]));
  const slot = start.session.state.cards.find(card => card.location.zone === 'deck')!;
  const editor = complete(start, manual(session, [send(slot.instanceId)]));
  const choice = { kind: 'cards', choiceKey: 'pick', fromDeck: [null] } as const;
  const other = session.opening.hand[2].card.instanceId;
  const accepted = valueOf(commitManualChoice(editor, { ...choice, cards: [other] }, []));
  const [pass, operation] = accepted.session.nodes.slice(-2);
  const board = valueOf(applyNode(editor.session.state, pass.executable, session.catalog));
  const node = { ...operation.executable, clauses: [{ ...operation.executable.clauses[0],
    choices: [{ ...choice, cards: [b.instanceId] }] }] };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(board, node, session.catalog, intent)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { code: 'hand-choice-origin-unknown' } });
  }
});

it('activates the identified result of drawing one of two interchangeable sources from the normal form', () => {
  const effect = definition([], { konamiId: 90006 });
  const session = withEffects(scene(undefined, [90006, 90006]), effect);
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const start = { request: { kind: 'activation' as const }, answers: [] };
  const draft = drive(prefix.session, start, q => q.kind === 'source' ? select(drawId) : undefined);
  const active = complete(prefix, draft.draft);
  const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
  expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
});

it('blocks a target-only hand activation and its successors when a correction removes the reveal', () => {
  const selector = { ...deck, zones: ['hand'] as const, konamiIds: [90008] };
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [
    { ...selectorChoice('chosen', selector), kind: 'targets' }] })]);
  const session = withEffects(scene(undefined, [90006, 90008]), effect);
  const drawn = complete(fromSession(session), manual(session, [draw(session)]));
  const b = session.opening.remaining.main[1].instanceId;
  const seen = complete(drawn, manual(session, [{ kind: 'reveal', card: { instanceId: drawId, location: hand },
    observedInstanceId: b, toPlayer: 'self' }]));
  const active = complete(seen, drive(seen.session, activating(session), q =>
    q.kind === 'targets' ? select(drawId) : undefined).draft);
  const parent = complete(active, resolving());
  const edit = valueOf(startActionEdit(parent, 1, 'replace'));
  const replacement = commitMoveDraft(edit.session, manual(session, [pay]));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const book = valueOf(publishActionEdit(parent.book, valueOf(prepareActionEdit(edit, replacement.session))));
  const reopened = valueOf(openBookBranch(book, parent.ref.id, session.catalog, db.getCard));
  const revision = valueOf(getBookRevision(book, reopened.ref));
  const failure = revision.actions[2].at(-1)!;
  expect(book.nodes[failure].historical).toMatchObject({ operationsApplied: false,
    judgment: { status: '情報不足', finding: { code: 'selector-fact-unknown' } } });
  expect(reopened.repair?.firstActionIndex).toBe(2);
  expect(revision.edit?.steps.filter(step => revision.actions[3].includes(step.nodeId))
    .map(step => step.status)).toEqual(revision.actions[3].map(() => 'awaiting-recheck'));
  expect(valueOf(openBookBranch(parent.book, parent.ref.id, session.catalog, db.getCard)).session.state)
    .toEqual(parent.session.state);
});

for (const kind of ['cards', 'targets'] as const) {
  it.each([true, false])(`commits and replays a mixed ${kind} choice with the hand result first: %s`, handFirst => {
    const selector = { side: 'actor' as const, zones: ['hand', 'deck'] as const };
    const effect = definition([clause('pick', { kind: 'choose' }, { choices: [{
      ...selectorChoice('chosen', selector, 2), kind, minimum: 2 }] })]);
    const session = withEffects(scene(undefined, [90006, 90006]), effect);
    const drawn = complete(fromSession(session), manual(session, [draw(session)]));
    const representative = session.opening.remaining.main[0].instanceId;
    const ids = handFirst ? [drawId, representative] : [representative, drawId];
    const draft = drive(drawn.session, activating(session), q => q.kind === kind ? select(...ids) : undefined);
    const active = complete(drawn, draft.draft);
    const choice = active.session.nodes.at(-1)!.executable.clauses[0].choices[0];
    expect(choice).toMatchObject({ kind, cards: ids, fromDeck: handFirst ? [null, 'self'] : ['self', null] });
    const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
    expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
  });
}
