import { expect, it } from 'vitest';
import { annotateBookBranch, answerMoveDraft, backMoveDraft, BASELINE_BRANCH_ID, cancelMoveDraft, commitBookDraft,
  createRouteBook, deleteBookBranch, getBookBranchName, getBookRevision, listBookChoices,
  listBookIntroducedCardIds, openBookBranch, startBookFork, startChoiceForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, drive, hand, select, selectorChoice, withEffects } from './draftScene';
import { type DeckVersion, type EffectDefinition, startOpening } from '../../src/core';
import { scene } from './scene';
import { instance, play } from './routeChoices';
import { activateResponse, checkLanding, commitDraft, openFixtureBook, playBook, question } from './windowForkScene';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, ogre, ram, rat, suen } from '../fixtures/routes/zoodiacScenario';

function syntheticScene(effect: EffectDefinition) {
  const session = withEffects(scene([effect.konamiId, 90001, 90002, 90003, 90004]), effect);
  return { ...session, catalog: { ...session.catalog, evidence: [
    { ...catalog.evidence[0], id: 'evidence', derivedFrom: [] },
  ] } };
}

function discardScene() {
  const effect = definition([clause('payment', {
    kind: 'move', cause: 'cost', reason: 'discard', selector: hand, to: 'graveyard',
  }, { choices: [selectorChoice('payment-card', hand)] })]);
  const { deck, opening, catalog, getCard } = syntheticScene(effect);
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const [source, first, second] = opening.hand.map(row => row.card.instanceId);
  const request = { kind: 'activation', source } as const;
  const baseline = playBook(editor, request, { effect: effect.effectKey, cards: { payment: first } });
  return { baseline, effect, first, second, request };
}

it('accepts a fresh chain ID only for a choice at the activation that opens the chain', () => {
  const { baseline, second, request, effect } = discardScene();
  const origin = baseline.session.nodes[0].executable;
  const child = valueOf(startBookFork(baseline.book, baseline.ref.id, { kind: 'choice',
    nodeId: origin.id, clauseKey: 'payment', choiceKey: 'payment-card',
    replace: session => ({ ok: true, value: play(session, request,
      { effect: effect.effectKey, cards: { payment: second } }) }),
  }, baseline.session.catalog, baseline.session.getCard));
  const replacement = child.session.nodes[0].executable;
  expect(origin.lifecycle.kind).toBe('activate');
  expect(replacement.lifecycle.kind).toBe('activate');
  if (origin.lifecycle.kind === 'activate' && replacement.lifecycle.kind === 'activate') {
    expect(replacement.lifecycle.link.chainId).not.toBe(origin.lifecycle.link.chainId);
  }
});

const fixture = buildZoodiacSuenRoute();
const resolution = { kind: 'resolution' } as const;

it('forks Broadbull’s search to the third Ratpier, keeps its pass, and replays both landings after sibling deletion', () => {
  const baseline = checkLanding(openFixtureBook(fixture, catalog));
  const original = JSON.stringify(baseline.book);
  const id = 'node:resolve-search';
  const [point] = valueOf(listBookChoices(baseline, id));
  expect(point).toMatchObject({ nodeId: id, clauseKey: 'add', choiceKey: 'monster' });
  expect(point.diagnostic).toBeUndefined();
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const old = instance(baseline.session, suen);
  const replacement = instance(baseline.session, rat, 3);
  const prompt = question(fork.editor, fork.draft);
  expect(prompt.kind).toBe('cards');
  expect(prompt.candidates.map(row => row.id)).toContain(replacement);
  expect(prompt.candidates.map(row => row.id)).not.toContain(old);
  const changed = answerMoveDraft(fork.draft, select(replacement));
  expect(backMoveDraft(changed)).toEqual(fork.draft);
  expect(cancelMoveDraft(changed)).toBeNull();
  expect(fork.editor.book).toBe(baseline.book);
  expect(commitBookDraft(fork.editor, answerMoveDraft(fork.draft, select(old)))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'choice-unchanged' } });
  const completed = drive(fork.editor.session, changed);
  const child = checkLanding(commitDraft(fork.editor, completed.draft));
  const revision = valueOf(getBookRevision(child.book, child.ref));
  const alternative = child.session.nodes.at(-2)!.executable;
  expect(revision.branch.fork).toEqual({ kind: 'choice', nodeId: id, clauseKey: 'add',
    choiceKey: 'monster', alternativeNodeId: alternative.id });
  expect(alternative.choiceOrigin).toEqual({ nodeId: id, clauseKey: 'add', choiceKey: 'monster' });
  expect(alternative.parentId).toBe(baseline.book.nodes[id].executable.parentId);
  expect(revision.actions.at(-1)).toEqual([alternative.parentId, alternative.id, revision.branch.tip]);
  expect(alternative.clauses.flatMap(row => row.operations.map(op => op.kind))).toEqual(['move', 'reveal', 'shuffle']);
  expect(getBookBranchName(revision)).toBe('別のサーチ先: 十二獣モルモラット');
  expect(revision.landing!.cards.find(card => card.instanceId === replacement)?.location.zone).toBe('hand');
  expect(baseline.session.nodes.at(-1)!.historical.landing!.cards.find(card => card.instanceId === old)?.location.zone)
    .toBe('hand');
  const parent = valueOf(openBookBranch(child.book, baseline.ref.id, catalog, baseline.session.getCard));
  expect(parent.session.nodes).toEqual(baseline.session.nodes);
  const sibling = activateResponse(parent, 'node:send', 12950);
  const pruned = valueOf(deleteBookBranch(sibling.book, sibling.ref.id));
  expect(pruned.nodes[id]).toEqual(baseline.book.nodes[id]);
  checkLanding(valueOf(openBookBranch(pruned, child.ref.id, catalog, baseline.session.getCard)));
  expect(JSON.stringify(baseline.book)).toBe(original);
});

it('lands a choice fork from a stopped branch and preserves the parent stop and reason', () => {
  const baseline = checkLanding(openFixtureBook(fixture, catalog));
  const book = valueOf(annotateBookBranch(baseline.book, baseline.ref.id, { kind: 'stop', reason: 'ここまで' }));
  const parent = valueOf(openBookBranch(book, baseline.ref.id, catalog, baseline.session.getCard));
  const [point] = valueOf(listBookChoices(parent, 'node:resolve-search'));
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const replacement = instance(parent.session, rat, 3);
  const completed = drive(fork.editor.session, answerMoveDraft(fork.draft, select(replacement)));
  const child = checkLanding(commitDraft(fork.editor, completed.draft));
  expect(valueOf(getBookRevision(child.book, child.ref))).toMatchObject({ parent: parent.ref, landing: expect.anything() });
  const retained = valueOf(getBookRevision(child.book, parent.ref.id));
  expect(retained).toEqual(valueOf(getBookRevision(book, parent.ref)));
  expect(retained).toMatchObject({ stopped: expect.anything(), branch: { notes: { stopReason: 'ここまで' } } });
  expect(retained.landing).toBeUndefined();
});

it('starts at the recorded activation cost, pays with the replacement and derives the clause name', () => {
  const { baseline, first, second } = discardScene();
  const [point] = valueOf(listBookChoices(baseline, baseline.session.nodes[0].executable.id));
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  expect(question(fork.editor, fork.draft)).toMatchObject({ kind: 'cards', choiceKey: 'payment-card' });
  const child = commitDraft(fork.editor, answerMoveDraft(fork.draft, select(second)));
  expect(valueOf(getBookRevision(child.book, child.ref))).toMatchObject({ parent: baseline.ref,
    derivedName: '別の選択: 捨てる' });
  expect(child.session.state.cards.find(c => c.instanceId === second)?.location.zone).toBe('graveyard');
  expect(child.session.state.cards.find(c => c.instanceId === first)?.location.zone).toBe('hand');
  expect(baseline.session.state.cards.find(c => c.instanceId === first)?.location.zone).toBe('graveyard');
});

it('forks the author’s resolution on an Ogre window branch, explaining opponent and single-value choices', () => {
  const baseline = openFixtureBook(fixture, catalog);
  const [only] = valueOf(listBookChoices(baseline, 'node:search'));
  expect(only.diagnostic?.code).toBe('choice-only-value');
  expect(startChoiceForkDraft(baseline, only)).toMatchObject({ ok: false,
    diagnostic: { code: 'choice-only-value' } });
  const parent = activateResponse(baseline, 'node:send', ogre);
  const answered = playBook(parent, resolution, { options: { destination: 'graveyard' },
    cards: { 'identify-source': instance(parent.session, rat) } });
  const opponent = answered.session.nodes.at(-1)!.executable.id;
  const choices = valueOf(listBookChoices(answered, opponent));
  expect(choices.length).toBe(2);
  for (const point of choices) {
    expect(startChoiceForkDraft(answered, point)).toMatchObject({ ok: false,
      diagnostic: { code: 'choice-by-opponent' } });
  }
  const landed = checkLanding(playBook(answered, resolution, { cards: { send: instance(parent.session, ram) } }));
  expect(listBookIntroducedCardIds(landed.book)).toEqual([ogre]);
  const [point] = valueOf(listBookChoices(landed, landed.session.nodes.at(-2)!.executable.id));
  const fork = valueOf(startChoiceForkDraft(landed, point));
  const replacement = instance(landed.session, rat, 2);
  const completed = drive(fork.editor.session, answerMoveDraft(fork.draft, select(replacement)));
  const child = checkLanding(commitDraft(fork.editor, completed.draft));
  expect(valueOf(getBookRevision(child.book, child.ref)).parent).toEqual(landed.ref);
  expect(child.session.state.cards.find(card => card.instanceId === replacement)?.location.zone).toBe('graveyard');
  expect(valueOf(openBookBranch(child.book, landed.ref.id, catalog, landed.session.getCard)).session.state)
    .toEqual(landed.session.state);
});

it.each(['alpha', 'beta'])('keeps earlier clauses and choices and asks for a fresh draw after the %s option', prefix => {
  const selected = (key: string) => ({ kind: 'option' as const, key: prefix + key,
    optionKeys: ['one', 'two'], optionLabels: { one: '一方', two: '他方' } });
  const effect = definition([
    clause(prefix + 'pay', { kind: 'payLifePoints', amount: 200, payer: 'actor' }),
    clause(prefix + 'restriction', { kind: 'restrict', restriction: { key: prefix + 'limit',
      forbidden: { zones: ['extra'], side: 'actor' }, action: 'summon', starts: 'application',
      duration: 'endOfTurn' } }),
    clause(prefix + 'options', { kind: 'choose' }, { choices: [selected('first'), selected('second')] }),
    clause(prefix + 'draw', { kind: 'draw', count: 1 }, { whenOption: { choiceKey: prefix + 'second',
      optionKey: 'two' } }),
  ].map(row => ({ ...row, phase: 'resolution' })), { effectKey: prefix + 'effect',
    konamiId: prefix === 'alpha' ? 90001 : 90006 });
  const { deck, opening, catalog, getCard } = syntheticScene(effect);
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const initial = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const activated = playBook(initial, { kind: 'activation', source: opening.hand[0].card.instanceId },
    { effect: effect.effectKey });
  const baseline = checkLanding(playBook(activated, resolution, {
    options: { [prefix + 'first']: 'two', [prefix + 'second']: 'one' } }));
  const node = baseline.session.nodes.at(-2)!.executable;
  const points = valueOf(listBookChoices(baseline, node.id));
  expect(points.map(row => row.choiceKey)).toEqual([prefix + 'first', prefix + 'second']);
  const fork = valueOf(startChoiceForkDraft(baseline, points[1]));
  expect(question(fork.editor, fork.draft)).toMatchObject({ kind: 'option', candidates: [{ id: 'two' }] });
  const completed = drive(fork.editor.session, answerMoveDraft(fork.draft, select('two')),
    q => q.kind === 'drawMode' ? select('unknown') : undefined);
  expect(completed.questions.map(q => q.kind)).toContain('drawMode');
  const child = checkLanding(commitDraft(fork.editor, completed.draft));
  const changed = child.session.nodes.at(-2)!.executable;
  expect(changed.clauses[0]).toEqual(node.clauses[0]);
  expect(changed.clauses[1].operations[0]).toMatchObject({ restriction: { startsAt: changed.id } });
  expect(changed.clauses[2].choices[0]).toEqual(node.clauses[2].choices[0]);
  expect(changed.clauses[3].operations).toMatchObject([{ kind: 'draw', results: [{ kind: 'unknown' }] }]);
  expect(valueOf(listBookChoices(child, changed.id)).map(row => row.choiceKey))
    .toEqual([prefix + 'first', prefix + 'second']);
});

it('refuses to publish a choice fork targeting an unproved card in hand', () => {
  const effect = definition([clause('choose-target', { kind: 'choose' }, { choices: [{
    kind: 'targets', key: 'which', selector: { ...hand, konamiIds: [90001] }, minimum: 1, maximum: 1,
  }] })]);
  const base = syntheticScene(effect);
  const deck: DeckVersion = { ...base.deck, registration: 'partial', mainTotal: 8, entries: {
    main: base.deck.entries.main.map(row => ({ ...row, certainty: 'exact' })), extra: [], side: [] } };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'partial',
    hand: [{ card: { kind: 'card', konamiId: 90001 }, use: 'available' },
      { card: { kind: 'unregistered' }, use: 'available' },
      ...[90002, 90003, 90004].map(konamiId => ({ card: { kind: 'card' as const, konamiId }, use: 'available' as const }))] }));
  const { catalog, getCard } = base;
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const [source, unknown] = opening.hand.map(row => row.card.instanceId);
  const draft = drive(editor.session, { request: { kind: 'activation', source }, answers: [] },
    q => q.kind === 'targets' ? select(source) : undefined);
  const baseline = commitDraft(editor, draft.draft);
  const [point] = valueOf(listBookChoices(baseline, baseline.session.nodes[0].executable.id));
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const q = question(fork.editor, fork.draft);
  expect(q.candidates).toMatchObject([{ id: unknown, match: 'informationMissing' }]);
  expect(q.candidates[0].diagnostic?.code).toBe('selector-fact-unknown');
  const result = commitBookDraft(fork.editor, answerMoveDraft(fork.draft, select(unknown)));
  expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'selector-fact-unknown' } });
  expect(Object.keys(baseline.book.heads)).toEqual([baseline.ref.id]);
});

it('uses the pinned name selector for both the catalog and external name search', () => {
  const effect = definition([clause('name', { kind: 'declareName' }, { choices: [{
    kind: 'declareName', key: 'fixed', selector: { konamiIds: [90001] },
  }] }), clause('again', { kind: 'declareName' }, { choices: [{
    kind: 'declareName', key: 'vary', selector: { konamiIds: [90001, 90002] },
  }] })]);
  const { deck, opening, catalog, getCard } = syntheticScene(effect);
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const baseline = playBook(editor, { kind: 'activation', source: opening.hand[0].card.instanceId },
    { name: 90001, effect: effect.effectKey });
  const search = () => [getCard(90001)!, getCard(90002)!, getCard(90003)!];
  const [fixed, varying] = valueOf(listBookChoices(baseline, baseline.session.nodes[0].executable.id, search));
  expect(fixed.diagnostic?.code).toBe('choice-only-value');
  expect(varying.diagnostic).toBeUndefined();
  const fork = valueOf(startChoiceForkDraft(baseline, varying, search));
  const prompt = question(fork.editor, fork.draft, search);
  expect(prompt.candidates.map(row => row.konamiId)).toEqual([90002]);
  expect(prompt.search!('魔法').map(row => row.konamiId)).toEqual([90002]);
  const child = commitDraft(fork.editor, answerMoveDraft(fork.draft, { kind: 'name', konamiId: 90002 }));
  expect(child.session.state.declarations.map(row => row.konamiId)).toEqual([90001, 90002]);
});

it('rejects the same set in reverse order and keeps a shared member of a different multi-card selection', () => {
  const effect = definition([clause('select', { kind: 'choose' }, { choices: [
    { ...selectorChoice('pair', hand, 2), minimum: 2 }] })]);
  const { deck, opening, catalog, getCard } = syntheticScene(effect);
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const [a, b, c] = opening.hand.map(row => row.card.instanceId);
  const baseline = playBook(editor, { kind: 'activation', source: a },
    { cards: { select: [a, b] }, effect: effect.effectKey });
  const [point] = valueOf(listBookChoices(baseline, baseline.session.nodes[0].executable.id));
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  expect(commitBookDraft(fork.editor, answerMoveDraft(fork.draft, select(b, a)))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'choice-unchanged' } });
  const child = commitDraft(fork.editor, answerMoveDraft(fork.draft, select(a, c)));
  expect(child.session.nodes[0].executable.clauses[0].choices[0]).toMatchObject({ cards: [a, c] });
});

it('keeps the existing chain and response window when replacing a choice at link three', () => {
  const reply = definition([clause('mode', { kind: 'choose' }, { choices: [{
    kind: 'option', key: 'reply', optionKeys: ['one', 'two'], optionLabels: { one: '一方', two: '他方' },
  }], evidenceId: catalog.evidence[0].id })], { konamiId: rat, effectKey: 'reply',
    timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const combined = { ...catalog, cards: catalog.cards.map(card => card.konamiId === rat
    ? { ...card, effects: [...card.effects, reply] } : card) };
  const start = openFixtureBook(fixture, combined);
  const window = activateResponse(start, 'node:send', ogre);
  const request = { kind: 'activation', source: instance(start.session, rat) } as const;
  const parent = playBook(window, request, { effect: reply.effectKey, options: { reply: 'one' } });
  const origin = parent.session.nodes.at(-1)!.executable;
  const [point] = valueOf(listBookChoices(parent, origin.id));
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const child = commitDraft(fork.editor, answerMoveDraft(fork.draft, select('two')));
  expect(child.session.nodes.at(-1)!.executable.lifecycle).toMatchObject({ kind: 'activate',
    respondsTo: window.session.state.window, link: { number: 3, chainId: window.session.state.chain!.id } });
  const bad = startBookFork(parent.book, parent.ref.id, { ...point, kind: 'choice', replace: prefix => {
    const played = play(prefix, request, { effect: reply.effectKey, options: { reply: 'two' } });
    const row = played.nodes.at(-1)!;
    const { lifecycle } = row.executable;
    if (lifecycle.kind !== 'activate') throw Error('Expected activation');
    const changed = { ...row, executable: { ...row.executable, lifecycle: { ...lifecycle,
      link: { ...lifecycle.link, chainId: 'chain:unrelated' as const } } } };
    return { ok: true, value: { ...played, nodes: [...played.nodes.slice(0, -1), changed] } };
  } }, combined, parent.session.getCard);
  expect(bad).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
});

it('starts an authored Xyz procedure at its material and asks where to put the replacement summon', () => {
  const baseline = openFixtureBook(fixture, catalog);
  const [point] = valueOf(listBookChoices(baseline, 'node:broadbull'));
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const q = question(fork.editor, fork.draft);
  expect(q).toMatchObject({ kind: 'cards', choiceKey: 'material' });
  const completed = drive(fork.editor.session, answerMoveDraft(fork.draft, select(q.candidates[0].id)),
    next => next.kind === 'slot' || next.kind === 'position' ? select(next.candidates[0].id) : undefined);
  const child = commitDraft(fork.editor, completed.draft);
  expect(child.session.nodes.at(-1)!.executable.choiceOrigin?.nodeId).toBe('node:broadbull');
  checkLanding(child);
});
