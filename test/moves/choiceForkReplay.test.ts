import { expect, it } from 'vitest';
import { correctSharedStep, readArchive, replayBranch, startOpening,
  type DeckVersion, type EffectDefinition } from '../../src/core';
import { answerMoveDraft, BASELINE_BRANCH_ID, commitBookDraft, createRouteBook, getBookArchive,
  listBookChoices, openBookBranch, startChoiceForkDraft, startMoveDraft } from '../../src/moves';
import { catalog as artmage } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { clause, definition, drive, hand, select, selectorChoice, withEffects } from './draftScene';
import { complete, manual } from './selectionScene';
import { scene } from './scene';
import { checkLanding, commitDraft, openFixtureBook, playBook, question } from './windowForkScene';

function option(key: string) {
  return { kind: 'option' as const, key, optionKeys: ['one', 'two'],
    optionLabels: { one: '一方', two: '他方' } };
}

function openScene(effect: EffectDefinition, base = scene()) {
  const { deck, opening, getCard, catalog } = withEffects(base, effect);
  const combined = { ...catalog, evidence: [{ ...artmage.evidence[0], id: 'evidence', derivedFrom: [] }] };
  const book = valueOf(createRouteBook(deck, opening, combined));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, combined, getCard));
}

function openMedius() {
  const archive = buildMediusBaselineRoute();
  const evidence = new Map([...artmage.evidence, ...archive.evidence].map(row => [row.id, row]));
  const catalog = { ...artmage, evidence: [...evidence.values()] };
  return checkLanding(openFixtureBook(archive, catalog));
}

it.each(['destination', 'monster'])('replays Medius’s %s choice with the field-entry effect only on the summoning branch', key => {
  const parent = openMedius();
  const id = 'node:resolve-link:medius';
  const point = valueOf(listBookChoices(parent, id)).find(row => row.choiceKey === key)!;
  expect(point.diagnostic).toBeUndefined();
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const monster = key === 'monster' ? 'instance:main-cid-22520-1' : 'instance:main-cid-21423-1';
  const draft = answerMoveDraft(fork.draft, select(key === 'monster' ? monster : 'hand'));
  const result = drive(fork.editor.session, draft, q => q.kind === 'option' ? select('hand') : undefined);
  const child = checkLanding(commitDraft(fork.editor, result.draft));
  const origin = parent.book.nodes[id].executable;
  const changed = child.session.nodes.find(row => row.executable.choiceOrigin?.nodeId === id)!.executable;
  expect(origin.versions.definitions.length).toBeGreaterThan(changed.versions.definitions.length);
  expect(changed.versions.definitions).toEqual([origin.versions.definitions[0]]);
  expect(child.session.state.cards.find(card => card.instanceId === monster)?.location.zone).toBe('hand');
  const reopened = valueOf(openBookBranch(child.book, parent.ref.id, parent.session.catalog, parent.session.getCard));
  expect(reopened.session.nodes).toEqual(parent.session.nodes);
  expect(reopened.session.state).toEqual(parent.session.state);
});

it('keeps each Medius outcome’s own definition pins when a correction updates the shared rules version', () => {
  const parent = openMedius();
  const origin = parent.book.nodes['node:resolve-link:medius'].executable;
  const point = valueOf(listBookChoices(parent, origin.id)).find(row => row.choiceKey === 'destination')!;
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const draft = drive(fork.editor.session, answerMoveDraft(fork.draft, select('hand')));
  const child = commitDraft(fork.editor, draft.draft);
  const alternative = child.session.nodes.at(-2)!.executable;
  const versions = { ...alternative.versions, rules: 'amended' };
  const { catalog } = child.session;
  const corrected = valueOf(correctSharedStep(valueOf(getBookArchive(child.book)), {
    kind: 'replace', node: { ...alternative, versions } }, 'corrected', catalog));
  expect(corrected.branches).toHaveLength(2);
  const read = valueOf(readArchive(corrected.archive));
  for (const { branch } of corrected.branches) {
    const original = branch.id === parent.ref.id ? origin : alternative;
    const result = valueOf(replayBranch(read, branch, catalog));
    expect(result.path.find(node => node.revisionOf === original.id)?.versions)
      .toEqual({ ...original.versions, rules: 'amended' });
  }
});

it.each(['activation', 'resolution'] as const)('replays both closed chains after correcting a shared %s option', phase => {
  const effect = definition([
    clause('mode', { kind: 'choose' }, { choices: [option('early')] }),
    ...(phase === 'resolution' ? [clause('limit', { kind: 'restrict', restriction: { key: 'limit',
      forbidden: { zones: ['extra'], side: 'actor' }, action: 'summon', starts: 'application',
      duration: 'endOfTurn' } })] : []),
    clause('mode-later', { kind: 'choose' }, { choices: [option('late')] }),
  ].map(row => ({ ...row, phase })));
  const initial = openScene(effect);
  const source = initial.session.opening.hand[0].card.instanceId;
  const answers = { effect: effect.effectKey, options: { early: 'one', late: 'one' } };
  const activation = playBook(initial, { kind: 'activation', source }, answers);
  const resolution = { kind: 'resolution' } as const;
  const parent = playBook(activation, resolution, answers);
  const originIndex = phase === 'activation' ? 0 : 2;
  const origin = parent.session.nodes[originIndex].executable;
  const point = valueOf(listBookChoices(parent, origin.id)).find(row => row.choiceKey === 'late')!;
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const committed = commitDraft(fork.editor, answerMoveDraft(fork.draft, select('two')));
  const child = phase === 'activation' ? playBook(committed, resolution) : committed;
  const clauses = origin.clauses.map(row => row.clauseKey === 'mode' ? { ...row,
    choices: [{ kind: 'option' as const, choiceKey: 'early', optionKey: 'two' }] } : row);
  const archive = valueOf(getBookArchive(child.book));
  const { catalog } = initial.session;
  const corrected = valueOf(correctSharedStep(archive, { kind: 'replace', node: { ...origin, clauses } },
    'corrected', catalog));
  expect(corrected.branches).toHaveLength(2);
  expect(corrected.steps.filter(row => row.status !== 'replayed')).toEqual([]);
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(corrected.archive))));
  for (const { branch, replay } of corrected.branches) {
    const revised = valueOf(replayBranch(read, branch, catalog));
    expect(revised).toEqual(valueOf(replay));
    const previous = branch.id === parent.ref.id ? parent : child;
    const original = previous.session.nodes[0].executable.lifecycle;
    if (original.kind !== 'activate') throw Error('Expected activation');
    const [activation, pass, resolve, close] = revised.path;
    const chainId = original.link.chainId;
    expect(activation.lifecycle).toMatchObject({ link: { chainId }, opens: { chainId } });
    expect(pass.lifecycle).toMatchObject({ kind: 'pass', window: { chainId } });
    expect(resolve.lifecycle).toMatchObject({ kind: 'resolve', chainId });
    expect(close.lifecycle).toMatchObject({ kind: 'closeChain', chainId });
    const changed = revised.path[originIndex];
    expect(changed.clauses[0].choices[0]).toMatchObject({ optionKey: 'two' });
    expect(changed.clauses.at(-1)!.choices).toEqual(previous.session.nodes[originIndex].executable.clauses.at(-1)!.choices);
    if (phase === 'resolution') expect(revised.state.restrictions).toMatchObject([{ startsAt: changed.id }]);
  }
});

it('restores the selected deck instance after a name and deck-owner question when forking a later option', () => {
  const effect = definition([clause('selection', { kind: 'choose' }, { choices: [
    selectorChoice('from-deck', { zones: ['deck'], side: 'either' }), option('mode')] })]);
  const editor = openScene(effect);
  const { getCard, opening } = editor.session;
  const search = () => [getCard(90008)!];
  const request = startMoveDraft({ kind: 'activation', source: opening.hand[0].card.instanceId });
  const original = drive(editor.session, request, q => {
    if (q.kind === 'searchName') return { kind: 'name', konamiId: 90008 };
    if (q.kind === 'recipient') return select('self');
    if (q.kind === 'option') return select('one');
  }, search);
  expect(original.questions.map(row => row.kind)).toEqual(['effect', 'searchName', 'recipient', 'option']);
  const committed = commitBookDraft(editor, original.draft, search);
  if (committed.kind !== 'complete') throw Error('Expected complete activation');
  const parent = committed.editor;
  const node = parent.session.nodes[0].executable;
  const [, point] = valueOf(listBookChoices(parent, node.id, search));
  expect(point.diagnostic).toBeUndefined();
  const fork = valueOf(startChoiceForkDraft(parent, point, search));
  expect(question(fork.editor, fork.draft, search)).toMatchObject({ kind: 'option', choiceKey: 'mode' });
  const child = commitBookDraft(fork.editor, answerMoveDraft(fork.draft, select('two')), search);
  if (child.kind !== 'complete') throw Error(JSON.stringify(child.kind === 'refusal' && child.diagnostic));
  const reopened = valueOf(openBookBranch(child.editor.book, child.editor.ref.id, parent.session.catalog, getCard));
  expect(reopened.session.nodes[0].executable.clauses[0].choices).toEqual([
    node.clauses[0].choices[0], { kind: 'option', choiceKey: 'mode', optionKey: 'two' }]);
});

it('rejects an unnamed graveyard target and replays a grandchild with a recorded target', () => {
  const effect = definition([clause('selection', { kind: 'choose' }, { choices: [
    { kind: 'targets', key: 'which', selector: { ...hand, zones: ['hand', 'graveyard'], konamiIds: [90001, 90004] }, minimum: 1, maximum: 1 },
    option('mode')] })]);
  const base = scene();
  const deck: DeckVersion = { ...base.deck, registration: 'partial', mainTotal: 8, entries: {
    extra: [], side: [], main: base.deck.entries.main.map(row => ({ ...row, certainty: 'exact' })) } };
  const { state, opening } = valueOf(startOpening(deck, { method: 'specified', id: 'partial',
    hand: [{ card: { kind: 'card', konamiId: 90001 }, use: 'available' },
      { card: { kind: 'unregistered' }, use: 'available' },
      ...[90002, 90003, 90004].map(konamiId => ({ card: { kind: 'card' as const, konamiId }, use: 'available' as const }))] }));
  const empty = openScene(effect, { ...base, deck, opening, state });
  const [source, unknown, , , known] = opening.hand.map(row => row.card.instanceId);
  const initial = complete(empty, manual(empty.session, [unknown, known].map(instanceId => ({
    kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId, location: { zone: 'hand', player: 'self' } },
    to: { zone: 'graveyard', player: 'self' },
  }))));
  const draft = drive(initial.session, startMoveDraft({ kind: 'activation', source }), q => {
    if (q.kind === 'targets') return select(source);
    if (q.kind === 'option') return select('one');
  });
  const parent = commitDraft(initial, draft.draft);
  const [target] = valueOf(listBookChoices(parent, parent.session.nodes.at(-1)!.executable.id));
  const first = valueOf(startChoiceForkDraft(parent, target));
  const before = structuredClone(first.editor.book);
  const refused = answerMoveDraft(answerMoveDraft(first.draft, select(unknown)), select('one'));
  expect(commitBookDraft(first.editor, refused)).toMatchObject({
    kind: 'refusal', diagnostic: { status: '情報不足', code: 'selector-fact-unknown' },
  });
  expect(first.editor.book).toEqual(before);
  const child = commitDraft(first.editor, answerMoveDraft(answerMoveDraft(first.draft, select(known)), select('one')));
  const node = child.session.nodes.at(-1)!.executable;
  expect(child.session.nodes.at(-1)!.historical.judgment.status).toBe('合法');
  const [, later] = valueOf(listBookChoices(child, node.id));
  expect(later.diagnostic).toBeUndefined();
  const next = valueOf(startChoiceForkDraft(child, later));
  const grandchild = commitDraft(next.editor, answerMoveDraft(next.draft, select('two')));
  const reopened = valueOf(openBookBranch(grandchild.book, grandchild.ref.id, initial.session.catalog, base.getCard));
  expect(reopened.session.nodes.at(-1)!).toMatchObject({ historical: { judgment: { status: '合法' } },
    executable: { choiceOrigin: { nodeId: node.id }, clauses: [{ choices: [
      { kind: 'targets', cards: [known] }, { kind: 'option', optionKey: 'two' }] }] } });
});
