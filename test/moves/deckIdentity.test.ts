import { expect, it } from 'vitest';
import { applyNode, assumeDeckIdentity, checkMainDeckBinding, decodeBranchPremise, decodeExecutableNode, decodeGameState, getLayouts,
  listDeckIdentityCandidates, MAX_IDENTITY_LAYOUTS, queryDeckPresence, readArchive, rejudgeBranch, replayBranch, startOpening,
  type BranchPremise, type DeckVersion, type GameState } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookDraft, commitMoveDraft, commitPlayerAction, compareBookBranch, createRouteBook, getBookArchive, getRouteArchive,
  getBookRevision, listBookChoices, listBookIntroducedCardIds, openBookBranch, readMoveDraft, recordBookLanding,
  prepareActionEdit, publishActionEdit, restoreBookRevision, startActionEdit,
  startBookFork, startChoiceForkDraft, startRouteSession, viewBookRevision, type DraftAnswer, type RouteSession }
  from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, question, select, selectorChoice, withEffects } from './draftScene';
import { catalog, db, scene } from './scene';

const notes = { playerChoice: '手札に加えました。', evidenceNote: '本文を確認しました。' };
const finish = [select('finish'), { kind: 'notes', notes }] as const;
const target = 90006;
const label = '仮定:「その他」の 1 枚が上級';
const accept = select('assumeDeckIdentity');
const named = (konamiId: number): DraftAnswer => ({ kind: 'name', konamiId });
const search = [select('move'), select('addToHand'), select('effect'), named(target)];
const take = [...search, accept, ...finish];

function partial(copies = 3, spellSlots = 0, extra: number[] = []) {
  const ids = [90001, 90001, 90002, 90003, 90004];
  const version: DeckVersion = { deckId: 'partial', revision: '1', registration: 'partial',
    context: { format: 'MD' }, mainTotal: ids.length + copies, entries: { side: [],
      extra: extra.map(konamiId => ({ konamiId, copies: 1, certainty: 'exact' })),
      main: [...new Set(ids)].map(konamiId => ({ konamiId, certainty: 'exact' as const,
        copies: ids.filter(id => id === konamiId).length })) } };
  if (spellSlots) version.entries = { ...version.entries, main: [...version.entries.main,
    { attributes: { kinds: ['spell'] }, copies: spellSlots, certainty: 'exact' }] };
  const { opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified',
    hand: ids.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) }));
  return valueOf(startRouteSession(version, opening, { ...catalog,
    cards: catalog.cards.filter(row => ids.includes(row.konamiId)) }, db.getCard));
}

it.each([
  { extra: [90101], attributes: { kinds: ['monster'] as const } },
  { extra: [], attributes: { kinds: ['monster'] as const, linkArrows: ['up'] } },
  { extra: [], attributes: { kinds: ['monster'] as const, rank: 4 } },
])('blocks an Extra Deck identity at the S22 binding step', ({ extra, attributes }) => {
  const base = partial(3, 0, extra);
  const forbidden = { ...catalog.cards.find(row => row.konamiId === 90101)!, attributes };
  const eligible = catalog.cards.find(row => row.konamiId === target)!;
  const route = { ...base, catalog: { ...base.catalog, cards: [...base.catalog.cards,
    forbidden, eligible] } };
  const snapshot = structuredClone(route.state);
  const denied = readMoveDraft(route, manual(route, [select('move'), select('addToHand'),
    select('effect'), named(forbidden.konamiId)]), db.search);
  expect(denied.kind).toBe('refusal');
  expect(denied).not.toHaveProperty('continuation');
  const accepted = commit(route, take);
  const node = accepted.nodes.at(-1)!.executable;
  const [binding] = node.premises;
  if (binding?.kind !== 'assumeDeckIdentity') throw Error('Expected the S22 identity premise');
  expect(binding.konamiId).toBe(target);
  const forged = { ...node, premises: [{ ...binding, konamiId: forbidden.konamiId,
    cardName: forbidden.name }] };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, forged, route.catalog, intent)).toMatchObject({ ok: false,
      diagnostic: { code: 'deck-identity-invalid' } });
  }
  expect(route.state).toEqual(snapshot);
});

function manual(route: RouteSession, answers: readonly DraftAnswer[]) {
  return { request: { kind: 'manualProcedure', source: route.opening.hand[0].card.instanceId } as const, answers };
}

it('stops a saved refinement at the binding before drawing, retaining the historical judgment and suffix', () => {
  const route = withEffects(partial(1), definition([clause('draw', { kind: 'draw', count: 1 })]));
  const instanceId = route.opening.remaining.main[0].instanceId;
  const draft = activating(route);
  const result = commitMoveDraft(route, { ...draft, answers: [
    select(question(route, draft).candidates[0].id), select('specified'), select(instanceId),
  ] });
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const { lifecycle, clauses, versions } = result.session.nodes[0].executable;
  if (lifecycle.kind !== 'activate') throw Error('Expected an activation');
  const good = { kind: 'assumeAttributes', instanceId, attributes: { level: 4 },
    evidenceIds: ['evidence'], assumptions: [] } as const;
  const bad = { ...good, attributes: { monsterTypes: ['link'] } } as const;
  const action = (premise: BranchPremise) => () => ({ lifecycle, clauses, definitions: versions.definitions,
    premises: [premise], summary: 'draw', checked: 'draw' });
  const snapshot = structuredClone(route.state);
  const denied = commitPlayerAction(route, [action(bad)]);
  const diagnostic = { code: 'extra-deck-main-zone-invalid', path: ['premises', 0, 'attributes'] };
  expect(denied).toMatchObject({ ok: false, diagnostic });
  expect(route.state).toEqual(snapshot);
  const legal = valueOf(commitPlayerAction(route, [action(good)]));
  expect(legal.state.cards).toContainEqual(expect.objectContaining({ instanceId,
    location: { zone: 'hand', player: 'self' } }));
  const resolved = commitMoveDraft(legal, { request: { kind: 'resolution' }, answers: [] });
  if (resolved.kind !== 'complete') throw Error(JSON.stringify(resolved));
  const saved = valueOf(getRouteArchive(resolved.session));
  const records = saved.nodes.map((node, i) => i ? node : { ...node,
    executable: { ...node.executable, premises: [bad] } });
  const archive = valueOf(readArchive({ ...saved, nodes: records }));
  const ref = archive.index.baseline;
  const nodeId = records[0].executable.id;
  expect(replayBranch(archive, ref, route.catalog)).toMatchObject({ ok: false,
    diagnostic: { ...diagnostic, nodeId } });
  const reviewed = valueOf(rejudgeBranch(archive, ref, route.catalog));
  expect(reviewed.blockedAt).toMatchObject({ ...diagnostic, nodeId });
  expect(reviewed.changed).toMatchObject([{ nodeId, previous: { judgment: { status: '合法' } },
    current: { judgment: { status: 'ルール上不可能' } } }]);
  expect(reviewed.awaitingRecheck.map(row => row.nodeId)).toEqual(records.slice(1).map(row => row.executable.id));
  expect(archive.nodes[0].historical).toMatchObject({ ok: true, value: { judgment: { status: '合法' } } });
  const old = { ...records[0].executable, versions: { ...versions, evaluator: '6' } };
  expect(applyNode(route.state, old, route.catalog, 'replay')).toMatchObject({ ok: true });
});

it.each([false, true])('resolves the original registration across a result ID (custom opening IDs %s)', custom => {
  const base = partial(1);
  if (base.deck.registration !== 'partial') throw Error('Expected a partial deck');
  const deck: DeckVersion = { ...base.deck, entries: { ...base.deck.entries,
    extra: [{ attributes: { kinds: ['monster'] }, copies: 1, certainty: 'exact' }] } };
  const made = valueOf(startOpening(deck, { id: 'extra-origin', method: 'specified',
    hand: base.opening.hand.map(({ card, use }) => {
      if (card.identity.kind !== 'known') throw Error('Expected a named hand');
      return { card: { kind: 'card', konamiId: card.identity.konamiId }, use };
    }) })).opening;
  const original = made.remaining.extra[0];
  const extra = custom ? { ...original, instanceId: 'instance:saved-extra' as const } : original;
  const opening = { ...made, remaining: { ...made.remaining, extra: [extra] } };
  const opened = valueOf(startRouteSession(deck, opening, catalog, db.getCard));
  const state = valueOf(decodeGameState(JSON.parse(JSON.stringify(opened.state))));
  const main = opening.remaining.main[0];
  expect(listDeckIdentityCandidates(state, target, catalog)).toEqual([main.instanceId]);
  for (const subject of [extra, main]) {
    const alias = 'instance:result-after-change' as const;
    const previousAlias = 'instance:previous-result' as const;
    const originalIds = [subject.instanceId];
    const copies = { actual: originalIds, self: originalIds, opponent: originalIds };
    const cards = state.cards.map(card => card.instanceId === subject.instanceId ? {
      ...card, instanceId: alias, location: { zone: 'deck', player: 'self' } as const,
      possibleInstances: copies, recordedAliases: [previousAlias],
    } : card);
    const board = { ...state, identitySources: [...opening.hand.map(row => row.card), main, extra], cards };
    const slot = cards.find(card => card.instanceId === alias)!;
    for (const zone of ['deck', 'hand'] as const) {
      for (const instanceId of [alias, previousAlias]) {
        const binding = checkMainDeckBinding(board, { instanceId, identity: slot.identity,
          location: { zone, player: 'self' } }, catalog);
        expect(binding).toMatchObject(subject === extra
          ? { ok: false, diagnostic: { code: 'extra-deck-main-zone-invalid' } }
          : { ok: true, isLink: false });
      }
    }
    expect(listDeckIdentityCandidates(board, target, catalog)).toEqual([main.instanceId]);
    expect(assumeDeckIdentity(board, { kind: 'assumeDeckIdentity', instanceId: extra.instanceId,
      konamiId: target, cardName: '上級', evidenceIds: [], assumptions: [] }, catalog)).toBeUndefined();
  }
});

function commit(route: RouteSession, answers: readonly DraftAnswer[]) {
  const result = commitMoveDraft(route, manual(route, answers), db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  return result.session;
}

function drawUnknown(session: RouteSession, count: number): DraftAnswer[] {
  const candidates = session.opening.remaining.main.map(row => row.instanceId);
  return [{ kind: 'manual', status: 'applied', notes, operations: [{ kind: 'draw', player: 'self',
    results: Array.from({ length: count }, (_, i) => ({ kind: 'unknown',
      resultId: `instance:draw-${i}`, candidates })) }] }];
}

function bookWithDeckChoice(rest: number[], copies: number, firstCopy = 0) {
  const choice = { ...selectorChoice('copy', { ...deck, konamiIds: [target] }, copies), minimum: copies };
  const route = withEffects(scene(undefined, rest), definition([clause('search', { kind: 'choose' },
    { choices: [choice] })]));
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draw = commitBookDraft(editor, manual(route, drawUnknown(route, 1)));
  if (draw.kind !== 'complete') throw Error(draw.kind);
  const ids = route.opening.remaining.main.filter(row => row.identity.kind === 'known'
    && row.identity.konamiId === target).map(row => row.instanceId);
  const draft = activating(draw.session);
  const effect = select(question(draw.session, draft).candidates[0].id);
  const answers = [effect, named(target), select(...ids.slice(firstCopy, firstCopy + copies))];
  const parent = commitBookDraft(draw.editor, { ...draft, answers }, db.search);
  if (parent.kind !== 'complete') throw Error(JSON.stringify(parent.kind === 'refusal' ? parent.diagnostic : parent.question));
  return { parent, ids };
}

it.each([1, 2])('requires repair when a corrected draw no longer establishes all %i selected copies', copies => {
  const { parent, ids } = bookWithDeckChoice([...Array<number>(copies + 1).fill(target), 90008], copies);
  const { editor, session } = parent;
  const oldArchive = valueOf(readArchive(valueOf(getBookArchive(editor.book))));
  expect(valueOf(replayBranch(oldArchive, editor.ref, session.catalog)).state).toEqual(session.state);
  expect(session.nodes.at(-1)!.executable.clauses[0].choices[0]).toHaveProperty('fromDeck', 'self');
  const edit = valueOf(startActionEdit(editor, 0, 'replace'));
  const replacement = commit(edit.session, drawUnknown(edit.session, 2));
  const draft = activating(replacement);
  const answers = [select(question(replacement, draft).candidates[0].id), named(target), select(...ids.slice(0, copies))];
  expect(readMoveDraft(replacement, { ...draft, answers }, db.search))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-presence-unknown' } });
  const preview = valueOf(prepareActionEdit(edit, replacement));
  const book = valueOf(publishActionEdit(editor.book, preview));
  const reopened = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  expect(reopened.repair?.firstActionIndex).toBe(1);
  expect(valueOf(getBookRevision(book, reopened.ref)).edit?.steps.at(-1))
    .toMatchObject({ status: 'failed', diagnostic: { code: 'deck-presence-unknown' } });
  expect(reopened.session.actions).toHaveLength(1);
  expect(reopened.session.state.assumptions).toEqual([]);
  const archive = valueOf(readArchive(valueOf(getBookArchive(book))));
  expect(replayBranch(archive, reopened.ref, session.catalog).ok).toBe(false);
  expect(valueOf(replayBranch(archive, editor.ref, session.catalog)).state).toEqual(session.state);
});

it.each([0, 1])('commits and replays the other registered original when the parent chose copy %i', index => {
  const { parent, ids } = bookWithDeckChoice([target, target], 1, index);
  const snapshot = structuredClone(parent.session.state);
  const node = parent.session.nodes.at(-1)!.executable;
  const [point] = valueOf(listBookChoices(parent.editor, node.id, db.search));
  const fork = valueOf(startChoiceForkDraft(parent.editor, point, db.search));
  const alternative = ids[1 - index];
  expect(question(fork.editor.session, fork.draft, db.search).candidates.map(row => row.id)).toEqual([alternative]);
  const child = commitBookDraft(fork.editor, { ...fork.draft, answers: [select(alternative)] }, db.search);
  if (child.kind !== 'complete') throw Error(JSON.stringify(child.kind === 'refusal' ? child.diagnostic : child.kind));
  expect(child.session.nodes.at(-1)!.executable.clauses[0].choices[0])
    .toMatchObject({ cards: [alternative], fromDeck: 'self' });
  expect(child.session.state.assumptions).toEqual([]);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(child.editor.book))))));
  expect(valueOf(replayBranch(archive, child.editor.ref, child.session.catalog)).state).toEqual(child.session.state);
  expect(valueOf(replayBranch(archive, parent.editor.ref, parent.session.catalog)).state).toEqual(snapshot);
});

it('rechecks an earlier choice before using a later choice’s explicit premise in the same clause', () => {
  const base = partial(2);
  if (base.deck.registration !== 'partial') throw Error('Expected partial registration');
  const version: DeckVersion = { ...base.deck, mainTotal: base.deck.mainTotal + 3,
    entries: { ...base.deck.entries, main: [...base.deck.entries.main,
      { konamiId: target, certainty: 'minimum', copies: 2 },
      { konamiId: 90008, certainty: 'exact', copies: 1 }] } };
  const { opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified',
    hand: base.opening.hand.map(({ card, use }) => {
      if (card.identity.kind !== 'known') throw Error('Expected a registered hand');
      return { card: { kind: 'card', konamiId: card.identity.konamiId }, use };
    }) }));
  const route = withEffects(valueOf(startRouteSession(version, opening, catalog, db.getCard)), definition([
    clause('search', { kind: 'choose' }, { choices: [selectorChoice('first', deck),
      { ...selectorChoice('pair', deck, 2), minimum: 2 }] })]));
  const [first] = opening.remaining.main;
  const editor = valueOf(openBookBranch(valueOf(createRouteBook(version, opening, route.catalog)),
    BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draw = commitBookDraft(editor, manual(route, drawUnknown(route, 1)));
  if (draw.kind !== 'complete') throw Error(draw.kind);
  const draft = activating(draw.session);
  const answers = [select(question(draw.session, draft).candidates[0].id),
    named(target), select(first.instanceId), named(target), select(first.instanceId), accept,
    select(opening.remaining.main.find(card => card.identity.kind === 'anonymous')!.instanceId)];
  const parent = commitBookDraft(draw.editor, { ...draft, answers }, db.search);
  if (parent.kind !== 'complete') throw Error(JSON.stringify(parent.kind === 'refusal' ? parent.diagnostic : parent.question));
  const node = parent.session.nodes.at(-1)!.executable;
  expect(node.premises).toMatchObject([{ selection: { clauseKey: 'search', choiceKey: 'pair' } }]);
  const edit = valueOf(startActionEdit(parent.editor, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, commit(edit.session, drawUnknown(edit.session, 2))));
  const revised = valueOf(publishActionEdit(parent.editor.book, preview));
  const opened = valueOf(openBookBranch(revised, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  expect(opened.repair?.firstActionIndex).toBe(1);
  expect(opened.session.state.assumptions).toEqual([]);
});

it('refuses a named deck target whose identity is established only by the next choice', () => {
  const namedDeck = { ...deck, konamiIds: [target] };
  const choices = [{ ...selectorChoice('first', namedDeck), kind: 'targets' as const },
    selectorChoice('second', namedDeck)];
  const route = withEffects(partial(), definition([clause('pick', { kind: 'choose' }, { choices })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), named(target), accept, named(target)];
  const result = commitMoveDraft(route, { ...draft, answers }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  const original = result.session.nodes[0].executable;
  const premise = original.premises[0];
  if (premise.kind !== 'assumeDeckIdentity') throw Error('Expected the first choice to name an unknown copy');
  const row = original.clauses[0];
  const wrongDeck = { ...original, clauses: [{ ...row, choices: row.choices.map((choice, i) =>
    i === 0 ? { ...choice, fromDeck: 'opponent' as const } : choice) }] };
  expect(applyNode(route.state, wrongDeck, result.session.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'deck-card-absent' },
  });
  const delayed = { ...original, premises: [{ ...premise, selection: { clauseKey: 'pick', choiceKey: 'second' } }] };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, delayed, result.session.catalog, intent)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { path: ['clauses', 0, 'choices', 0, 'cards', 0] },
    });
  }
});

it('records only the deck original in a direct choice targeting both the hand and the deck', () => {
  const selector = { side: 'actor', zones: ['hand', 'deck'], konamiIds: [target, 90002] } as const;
  const choice = { ...selectorChoice('pair', selector, 2), kind: 'targets' as const, minimum: 2 };
  const route = withEffects(scene(undefined, [target, target]), definition([
    clause('select', { kind: 'choose' }, { choices: [choice] })]));
  const drawn = commit(route, drawUnknown(route, 1));
  const hand = route.opening.hand[2].card.instanceId, original = route.opening.remaining.main[1].instanceId;
  const draft = activating(drawn);
  const result = commitMoveDraft(drawn, { ...draft, answers: [
    select(question(drawn, draft).candidates[0].id), select(hand, original)] }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.kind));
  const node = result.session.nodes.at(-1)!.executable;
  expect(node.clauses[0].choices[0]).toMatchObject({ cards: [hand, original], fromDeck: [null, 'self'] });
  const link = result.session.state.chain!.links[0];
  expect(link.activationChoices![0].targetLocations).toEqual(expect.arrayContaining([
    { instanceId: hand, location: { zone: 'hand', player: 'self' } },
    { instanceId: original, location: { zone: 'deck', player: 'self' } },
  ]));
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getRouteArchive(result.session))))));
  expect(valueOf(replayBranch(archive, archive.index.baseline, route.catalog)).state).toEqual(result.session.state);
  for (const fromDeck of [[null], [null, 'self', null]]) {
    const malformed = { ...node, clauses: [{ ...node.clauses[0],
      choices: [{ ...node.clauses[0].choices[0], fromDeck }] }] };
    expect(decodeExecutableNode(malformed).ok).toBe(false);
  }
});

it('takes one of three anonymous copies, preserves the sibling and deck, and replays descendant labels', () => {
  const route = partial();
  const version = structuredClone(route.deck);
  const root = valueOf(openBookBranch(valueOf(createRouteBook(route.deck, route.opening, route.catalog)),
    BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const before = commitBookDraft(root, manual(root.session, finish));
  if (before.kind !== 'complete') throw Error(before.kind);
  const prefix = before.editor;
  const window = prefix.session.state.window!;
  const siblingFork = valueOf(startBookFork(prefix.book, prefix.ref.id, { kind: 'window',
    windowId: window.id, nodeId: prefix.session.nodes[0].executable.id }, route.catalog, db.getCard));
  const child = valueOf(startBookFork(siblingFork.book, prefix.ref.id, { kind: 'window',
    windowId: window.id, nodeId: prefix.session.nodes[0].executable.id }, route.catalog, db.getCard));
  const refused = readMoveDraft(child.session, manual(child.session, search), db.search);
  expect(refused).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-presence-unknown' },
    continuation: { candidates: [{ id: 'assumeDeckIdentity', label: '「その他」の 1 枚がこのカードだったと仮定して続ける' }] } });
  const result = commitBookDraft(child, manual(child.session, take), db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  const { state } = result.session;
  const copy = route.opening.remaining.main[0].instanceId;
  const card = state.cards.find(row => row.instanceId === copy);
  expect(card).toMatchObject({ identity: { kind: 'known', konamiId: target }, location: { zone: 'hand' } });
  expect(state.players.self.remainingDeckCount).toBe(2);
  expect(state.cards).toHaveLength(route.state.cards.length);
  const node = result.session.nodes.at(-1)!;
  expect(node.executable.premises).toEqual([{ kind: 'assumeDeckIdentity', instanceId: copy,
    konamiId: target, cardName: '上級', assumptions: [], evidenceIds: [] }]);
  expect(node.historical.labels).toContain(label);
  expect(valueOf(getBookRevision(result.editor.book, child.ref)).pathConditions).toContain(label);
  const landed = valueOf(recordBookLanding(result.editor));
  expect(landed.session.nodes.at(-1)?.historical.labels).toContain(label);
  expect(landed.session.nodes.at(-1)?.historical.landing?.unresolved).toContain(label);
  const childWindow = landed.session.state.window!;
  const descendant = valueOf(startBookFork(landed.book, child.ref.id,
    { kind: 'window', windowId: childWindow.id, nodeId: node.executable.id }, result.session.catalog, db.getCard));
  expect(valueOf(getBookRevision(descendant.book, descendant.ref)).pathConditions).toContain(label);
  const later = commitBookDraft(descendant, manual(descendant.session, finish));
  if (later.kind !== 'complete') throw Error(later.kind);
  const book = valueOf(recordBookLanding(later.editor)).book;
  expect(listBookIntroducedCardIds(book)).toEqual([target]);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(book))))));
  expect(archive.diagnostics).toEqual([]);
  for (const ref of [child.ref, descendant.ref]) {
      expect(valueOf(compareBookBranch(book, ref)).assumptions.after).toContain(label);
      expect(valueOf(viewBookRevision(book, ref)).landing?.unresolved).toContain(label);
    expect(valueOf(replayBranch(archive, ref, result.session.catalog)).state.assumptions).toContain(label);
  }
  const sibling = valueOf(openBookBranch(book, siblingFork.ref.id, route.catalog, db.getCard)).session;
  expect(valueOf(getBookRevision(book, siblingFork.ref))).toEqual(valueOf(getBookRevision(siblingFork.book, siblingFork.ref)));
  expect(sibling.state).toEqual(prefix.session.state);
  expect(sibling.state.players.self.remainingDeckCount).toBe(3);
  expect(book.deck).toEqual(version);
  expect(route.deck).toEqual(version);
});

it('refuses a later search as absent after the last compatible copy is taken', () => {
  const route = partial(3, 2);
  const first = commit(route, take);
  expect(first.state.players.self.remainingDeckCount).toBe(2);
  const refused = readMoveDraft(first, manual(first, search), db.search);
  expect(refused).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-card-absent' } });
  expect(refused).not.toHaveProperty('continuation');
});

it('offers a named choice and a named non-search operand only when the selector permits the card', () => {
  for (const choice of [true, false]) {
    const selector = { ...deck, attributes: { kinds: ['monster'] as const } };
    const base = partial();
    const forbidden = { ...catalog.cards.find(row => row.konamiId === 90002)!, konamiId: 91006 };
    const route = withEffects({ ...base, catalog: { ...base.catalog, cards: [...base.catalog.cards, forbidden] } }, definition([clause('send', { kind: 'move', selector,
      to: 'graveyard', reason: 'send', cause: 'effect' },
      { choices: choice ? [selectorChoice('pick', selector)] : [] })]));
    const draft = activating(route);
    const effect = select(question(route, draft).candidates[0].id);
    const denied = readMoveDraft(route, { ...draft, answers: [effect, named(forbidden.konamiId)] }, db.search);
    expect(denied).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-presence-unknown' } });
    expect(denied).not.toHaveProperty('continuation');
    const before = { ...draft, answers: [effect, named(target)] };
    expect(readMoveDraft(route, before, db.search)).toHaveProperty('continuation');
    const result = commitMoveDraft(route, { ...draft, answers: [...before.answers, accept] }, db.search);
    if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
    expect(result.session.state.cards.filter(row => row.location.zone === 'graveyard'))
      .toMatchObject([{ identity: { kind: 'known', konamiId: target } }]);
    expect(result.session.nodes[0].executable.premises).toHaveLength(1);
  }
});

it('keeps the assumed copy in the recorded deck without naming the earlier draw', () => {
  const route = partial();
  const drawn = commit(route, [select('draw'), select('unknown'), ...finish]);
  const drawRecord = structuredClone(drawn.nodes[0]);
  const copy = route.opening.remaining.main[1].instanceId;
  const premise = { kind: 'assumeDeckIdentity', instanceId: copy, konamiId: target,
    cardName: '上級', assumptions: [], evidenceIds: [] } as const;
  const before = structuredClone(drawn.state);
  const next = assumeDeckIdentity(drawn.state, premise, catalog)!;
  valueOf(decodeGameState(next));
  expect(next.cards.map(row => row.instanceId)).toEqual(before.cards.map(row => row.instanceId));
  expect(next.players.self.remainingDeckCount).toBe(2);
  const draw = drawRecord.executable.clauses[0].operations[0];
  if (draw.kind !== 'draw' || draw.results[0].kind !== 'unknown') throw Error('Expected unknown draw');
  const { resultId } = draw.results[0];
  const hand = next.cards.findIndex(row => row.instanceId === resultId);
  expect(hand).toBeGreaterThanOrEqual(0);
  expect(next.cards[hand].possibleInstances?.actual).not.toContain(copy);
  expect(next.cards[hand].identity.kind).not.toBe('known');
  expect(drawn.state).toEqual(before);
  const recorded = commit(drawn, [...search, accept, select(copy), ...finish]);
  expect(recorded.nodes[0]).toEqual(drawRecord);
  expect(recorded.state.players.self.remainingDeckCount).toBe(1);
  expect(recorded.state.cards.some(row => row.location.zone === 'hand'
    && row.identity.kind === 'known' && row.identity.konamiId === target)).toBe(true);
});

it('excludes reserved, mismatched kind-only, exact and Extra Deck copies and preserves distinguishable choices', () => {
  const route = partial(3, 1);
  const [spell, reserved, free] = route.opening.remaining.main;
  const state = { ...route.state, reserved: [reserved.instanceId] };
  expect(listDeckIdentityCandidates(state, target, catalog)).toEqual([free.instanceId]);
  expect(listDeckIdentityCandidates(state, 90002, catalog)).toEqual([]);
  expect(listDeckIdentityCandidates(state, 90101, catalog)).toEqual([]);
  const newSpell = { ...catalog.cards.find(row => row.konamiId === 90002)!, konamiId: 91000, name: '別の魔法' };
  const both = { ...route, state, catalog: { ...catalog, cards: [...catalog.cards, newSpell] } };
  expect(listDeckIdentityCandidates(state, 91000, both.catalog)).toEqual([spell.instanceId, free.instanceId]);
  const start = [...search.slice(0, -1), named(91000), accept];
  expect(readMoveDraft(both, manual(both, start), db.search)).toMatchObject({ kind: 'question',
    question: { candidates: [{ id: spell.instanceId }, { id: free.instanceId }] } });
  const picked = commit(both, [...start, select(free.instanceId), ...finish]);
  expect(picked.nodes[0].executable.premises[0]).toMatchObject({ instanceId: free.instanceId });
});

it('decodes the premise, gates it at evaluator 6, and rejects incompatible or already consumed instances', () => {
  const route = partial(3, 1);
  const [spell, free] = route.opening.remaining.main;
  const base = commit(route, finish).nodes[0].executable;
  const premise = { kind: 'assumeDeckIdentity', instanceId: free.instanceId, konamiId: target,
    cardName: '上級', assumptions: [], evidenceIds: [] } as const;
  expect(valueOf(decodeBranchPremise(JSON.parse(JSON.stringify(premise))))).toEqual(premise);
  for (const invalid of [{ konamiId: 0 }, { instanceId: 'invalid' }, { cardName: null }]) {
    expect(decodeBranchPremise({ ...premise, ...invalid }).ok).toBe(false);
  }
  const play = (premises: readonly BranchPremise[], evaluator = '6') =>
    applyNode(route.state, { ...base, versions: { ...base.versions, evaluator }, premises }, catalog, 'replay');
  expect(play([premise], '5')).toMatchObject({ ok: false, diagnostic: { code: 'premise-unsupported' } });
  for (const invalid of [[premise, premise], [{ ...premise, konamiId: 90001 }],
    [{ ...premise, instanceId: spell.instanceId }], [{ ...premise, instanceId: route.opening.hand[0].card.instanceId }]]) {
    expect(play(invalid)).toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
  }
  expect(valueOf(play([premise])).players.self.remainingDeckCount).toBe(3);
});

it('keeps the assumed copy through a hidden draw and another operation inside the same action', () => {
  const route = partial();
  const copy = route.opening.remaining.main[0].instanceId;
  const result = commit(route, [select('draw'), select('unknown'), ...search, accept, select(copy),
    select('payLifePoints'), { kind: 'amount', value: 100 }, ...finish]);
  const node = result.nodes[0].executable;
  expect(node.premises).toHaveLength(1);
  expect(node.clauses[0].operations.map(op => op.kind)).toEqual(['draw', 'move', 'payLifePoints']);
  expect(result.state.players.self.remainingDeckCount).toBe(1);
  expect(valueOf(applyNode(route.state, node, result.catalog, 'replay'))).toEqual(result.state);
});

it('binds an assumed deck choice after an unknown draw even when the choice makes no move', () => {
  const route = partial();
  const drawn = commit(route, [select('draw'), select('unknown'), ...finish]);
  const active = withEffects(drawn, definition([clause('pick', { kind: 'choose' }, {
    choices: [selectorChoice('selected', { ...deck, konamiIds: [target] })] })]));
  const draft = activating(active);
  const copy = route.opening.remaining.main[0].instanceId;
  const result = commitMoveDraft(active, { ...draft,
    answers: [select(question(active, draft).candidates[0].id), named(target), accept,
      select(copy)] }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  const node = result.session.nodes.at(-1)!.executable;
  expect(node.premises).toHaveLength(1);
  expect(node.clauses[0]).toMatchObject({ choices: [{ kind: 'cards' }], operations: [] });
  expect(result.session.state.players.self.remainingDeckCount).toBe(2);
});

it('drops the premise when the fork replaces the choice that introduced it', () => {
  const route = withEffects(partial(3, 1), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('chosen', deck)] })]));
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draft = activating(route);
  const result = commitBookDraft(editor, { ...draft,
    answers: [select(question(route, draft).candidates[0].id), named(target), accept] }, db.search);
  if (result.kind !== 'complete') throw Error(result.kind);
  const [original] = result.session.nodes;
  const [point] = valueOf(listBookChoices(result.editor, original.executable.id, db.search));
  const fork = valueOf(startChoiceForkDraft(result.editor, point, db.search));
  const spell = route.opening.remaining.main[0].instanceId;
  const changed = commitBookDraft(fork.editor, { ...fork.draft, answers: [select(spell)] }, db.search);
  if (changed.kind !== 'complete') throw Error(JSON.stringify(changed.kind === 'refusal' ? changed.diagnostic : changed.question));
  expect(changed.session.nodes[0].executable.premises).toEqual([]);
  expect(changed.session.nodes[0].executable.clauses[0].choices[0]).toMatchObject({ cards: [spell] });
  expect(changed.session.state.assumptions).toEqual([]);
  expect(original.historical.labels).toContain(label);
  const archive = valueOf(readArchive(valueOf(getBookArchive(changed.editor.book))));
  expect(valueOf(replayBranch(archive, changed.editor.ref, result.session.catalog)).state.assumptions).toEqual([]);
});

it('undoes a manual search premise together with its operation', () => {
  const route = partial();
  const result = commit(route, [...take.slice(0, -finish.length), select('remove'), ...finish]);
  expect(result.nodes[0].executable.premises).toEqual([]);
  expect(result.state.assumptions).toEqual([]);
  expect(result.state.players.self.remainingDeckCount).toBe(3);
  const removed = [...take.slice(0, -finish.length), select('remove')];
  for (let i = 0; i <= search.length + 1; i++) {
    const pass = take.slice(0, i);
    const first = readMoveDraft(route, manual(route, pass), db.search);
    const again = readMoveDraft(route, manual(route, [...removed, ...pass]), db.search);
    const question = (step: typeof first) => {
      const row = step.kind === 'question' ? step.question : step.kind === 'refusal' && step.continuation;
      return row && { kind: row.kind, ids: row.candidates.map(candidate => candidate.id),
        groups: row.groupedCandidates };
    };
    expect(question(again)).toEqual(question(first));
  }
  expect(commit(route, [...removed, ...take]).nodes).toEqual(commit(route, take).nodes);
});

it.each([false, true])('retains the prefix assumption when replacing a later choice (same clause: %s)', sameClause => {
  const first = selectorChoice('first', deck), second = selectorChoice('second', deck);
  const pick = { kind: 'choose' as const };
  const clauses = sameClause ? [clause('both', pick, { choices: [first, second] })]
    : [clause('one', pick, { choices: [first] }), clause('two', pick, { choices: [second] })];
  const route = withEffects(partial(4, 1), definition(clauses));
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draft = activating(route);
  const spell = route.opening.remaining.main[0].instanceId;
  const other = 90007;
  const answers = [select(question(route, draft).candidates[0].id), named(target), accept, named(other), accept];
  const result = commitBookDraft(editor, { ...draft, answers }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  const [original] = result.session.nodes;
  const points = valueOf(listBookChoices(result.editor, original.executable.id, db.search));
  const point = points.find(row => row.choiceKey === 'second')!;
  const fork = valueOf(startChoiceForkDraft(result.editor, point, db.search));
  const changed = commitBookDraft(fork.editor, { ...fork.draft, answers: [select(spell)] }, db.search);
  if (changed.kind !== 'complete') throw Error(changed.kind);
  expect(changed.session.state.assumptions).toEqual([label]);
  expect(changed.session.nodes[0].executable.premises).toEqual(original.executable.premises.slice(0, 1));
  const archive = valueOf(readArchive(valueOf(getBookArchive(changed.editor.book))));
  expect(valueOf(replayBranch(archive, changed.editor.ref, result.session.catalog)).state).toEqual(changed.session.state);
});

it('refuses a fourth assumption in the composer, commit and replay with two anonymous copies left', () => {
  const original = partial(5);
  let route = original;
  for (let i = 0; i < 3; i++) route = commit(route, take);
  const refused = readMoveDraft(route, manual(route, search), db.search);
  expect(refused).toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-card-absent' } });
  expect(refused).not.toHaveProperty('continuation');
  const next = commit(route, finish);
  const action = next.nodes.at(-1)!.executable;
  const state = next.actions.at(-1)!.before;
  const prefix = next.nodes.slice(route.nodes.length, -1);
  let before = state;
  for (const row of prefix) before = valueOf(applyNode(before, row.executable, route.catalog, 'replay'));
  const premise = { ...route.nodes.at(-1)!.executable.premises[0],
    instanceId: original.opening.remaining.main[3].instanceId };
  for (const mode of ['commit', 'replay'] as const) {
    expect(applyNode(before, { ...action, premises: [premise] }, route.catalog, mode))
      .toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
  }
});

it('commits and replays an unknown draw followed by a named deck choice in the same activation', () => {
  const route = withEffects(partial(), definition([clause('draw', { kind: 'draw', count: 1 }),
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('selected', deck)] })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), select('unknown'), named(target),
    accept, select(route.opening.remaining.main[0].instanceId)];
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const preview = readMoveDraft(editor.session, { ...draft, answers }, db.search);
  expect(preview.kind).toBe('complete');
  const result = commitBookDraft(editor, { ...draft, answers }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const record = result.session.nodes[0].executable;
  const [copy] = record.clauses[1].choices;
  if (!('cards' in copy)) throw Error('Expected card choice');
  const layouts = (state: GameState) => getLayouts(state, 'actual').map(layout => layout.domains);
  expect(layouts(result.session.state)).toEqual(layouts(preview.preview.state));
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(result.editor.book))))));
  const replay = valueOf(replayBranch(archive, result.editor.ref, result.session.catalog));
  expect(replay.state).toEqual(result.session.state);
  expect(replay.state.cards.filter(row => row.location.zone === 'hand').every(row =>
    !row.possibleInstances?.actual.includes(copy.cards[0]))).toBe(true);
});

it('counts named originals across main, Extra and side once when applying the copy limit', () => {
  const base = partial(5);
  if (base.deck.registration !== 'partial') throw Error('Expected partial deck');
  const namedEntry = { konamiId: target, copies: 1, certainty: 'minimum' } as const;
  for (const extra of [[], [namedEntry]]) {
    const version: DeckVersion = { ...base.deck, context: { format: 'OCG' }, entries: {
      main: [...base.deck.entries.main, namedEntry], extra, side: [namedEntry] } };
    const { state, opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified',
      hand: base.opening.hand.map(({ card, use }) => {
        if (card.identity.kind !== 'known') throw Error('Expected registered opening');
        return { card: { kind: 'card', konamiId: card.identity.konamiId }, use };
      }) }));
    const anonymous = opening.remaining.main.filter(card => card.identity.kind === 'anonymous');
    const candidates = listDeckIdentityCandidates(state, target, catalog);
    if (extra.length) expect(candidates).toEqual([]);
    else {
      expect(candidates).toEqual(anonymous.map(card => card.instanceId));
      const next = assumeDeckIdentity(state, { kind: 'assumeDeckIdentity', instanceId: candidates[0],
        konamiId: target, cardName: '上級', assumptions: [], evidenceIds: [] }, catalog)!;
      expect(listDeckIdentityCandidates(next, target, catalog)).toEqual([]);
    }
  }
});

it('requires an explicit premise per copy in a named two-card selection', () => {
  const choice = { ...selectorChoice('selected', deck, 2), minimum: 2 };
  const route = withEffects(partial(), definition([clause('pick', { kind: 'choose' },
    { choices: [choice] })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), named(target), accept];
  expect(readMoveDraft(route, { ...draft, answers }, db.search)).toHaveProperty('continuation');
  const result = commitMoveDraft(route, { ...draft, answers: [...answers, accept] }, db.search);
  if (result.kind !== 'complete') throw Error(result.kind);
  const node = result.session.nodes[0].executable;
  const copies = route.opening.remaining.main.slice(0, 2).map(row => row.instanceId);
  expect(node.premises).toMatchObject(copies.map(instanceId => ({ kind: 'assumeDeckIdentity', instanceId })));
  expect(node.clauses[0].choices[0]).toMatchObject({ cards: copies });
});

it('adds only the missing copy to a two-card choice with one registered minimum copy', () => {
  const base = partial(4);
  const version: DeckVersion = { ...base.deck, registration: 'partial', entries: {
    ...base.opening.registeredDeck.entries, side: [], extra: [],
    main: [...base.opening.registeredDeck.entries.main.map(entry => ({ ...entry, certainty: 'exact' as const })),
      { konamiId: target, copies: 1, certainty: 'minimum' }] } };
  const { opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified',
    hand: base.opening.hand.map(({ card, use }) => {
      if (card.identity.kind !== 'known') throw Error('Expected registered opening');
      return { card: { kind: 'card', konamiId: card.identity.konamiId }, use };
    }) }));
  const session = valueOf(startRouteSession(version, opening, catalog, db.getCard));
  const choice = { ...selectorChoice('selected', deck, 2), minimum: 2 };
  const route = withEffects(session, definition([clause('pick', { kind: 'choose' }, { choices: [choice] })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), named(target)];
  expect(readMoveDraft(route, { ...draft, answers }, db.search)).toHaveProperty('continuation');
  const result = commitMoveDraft(route, { ...draft, answers: [...answers, accept] }, db.search);
  if (result.kind !== 'complete') throw Error(result.kind);
  const node = result.session.nodes[0].executable;
  expect(node.premises).toHaveLength(1);
  expect(node.clauses[0].choices[0]).toMatchObject({ cards: opening.remaining.main.slice(0, 2)
    .map(card => card.instanceId) });
});

it('lets a one-to-two-card choice finish with one assumption or explicitly take two', () => {
  const route = withEffects(partial(), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('selected', deck, 2)] })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), named(target), accept];
  expect(readMoveDraft(route, { ...draft, answers }, db.search)).toMatchObject({ kind: 'question',
    question: { candidates: [{ id: 'finish' }, { id: 'assumeDeckIdentity' }] } });
  for (const [count, last] of [[1, select('finish')], [2, accept]] as const) {
    const result = commitMoveDraft(route, { ...draft, answers: [...answers, last] }, db.search);
    if (result.kind !== 'complete') throw Error(result.kind);
    const node = result.session.nodes[0].executable;
    expect(node.premises).toHaveLength(count);
    expect(node.clauses[0].choices[0]).toMatchObject({ cards: route.opening.remaining.main
      .slice(0, count).map(card => card.instanceId) });
  }
});

it('keeps the assumption on the corrected revision and restores the original landing without it', () => {
  const route = partial();
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const first = commitBookDraft(editor, manual(editor.session, finish));
  if (first.kind !== 'complete') throw Error(first.kind);
  const original = valueOf(recordBookLanding(first.editor));
  const edit = valueOf(startActionEdit(original, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, commit(edit.session, take)));
  const updated = valueOf(publishActionEdit(original.book, preview));
  const revised = preview.revised[0];
  expect(valueOf(getBookRevision(updated, revised)).pathConditions).toContain(label);
  expect(valueOf(viewBookRevision(updated, revised)).landing?.unresolved).toContain(label);
  const restored = valueOf(restoreBookRevision(updated, original.ref));
  expect(valueOf(openBookBranch(restored, BASELINE_BRANCH_ID, route.catalog, db.getCard))
    .session.state.assumptions).toEqual([]);
  expect(valueOf(viewBookRevision(restored, revised)).landing?.unresolved).toContain(label);
});

it('keeps bounded layouts and uses only a retained feasible history after compaction', () => {
  const route = partial(MAX_IDENTITY_LAYOUTS + 1);
  const [copy] = route.opening.remaining.main;
  const premise = { kind: 'assumeDeckIdentity', instanceId: copy.instanceId, konamiId: target,
    cardName: '上級', assumptions: [], evidenceIds: [] } as const;
  const initial = assumeDeckIdentity(route.state, { ...premise, konamiId: 90007,
    instanceId: route.opening.remaining.main.at(-1)!.instanceId, cardName: '最上級' }, catalog, '6')!;
  const layouts = getLayouts(initial, 'actual');
  const first = layouts[0], slots = first.orders.self.unordered;
  const alternatives = slots.map(slot => ({ ...first, orders: { ...first.orders,
    self: { knownTop: [slot], unordered: slots.filter(i => i !== slot), knownBottom: [] } } }));
  const state: GameState = { ...initial, layouts: { ...initial.layouts!, actual: alternatives } };
  const bounded = valueOf(decodeGameState(state));
  expect(bounded.limitedViews).toContain('actual');
  const next = assumeDeckIdentity(bounded, premise, catalog, '6')!;
  expect(decodeGameState(next).ok).toBe(true);
  expect(next.limitedViews).toContain('actual');
  expect(next.layouts!.actual).toHaveLength(1);
  expect(Object.values(next.layouts!).every(rows => rows.length <= MAX_IDENTITY_LAYOUTS)).toBe(true);
  expect(next.players.self.remainingDeckCount).toBe(slots.length);
});

it('reopens and replays both corrected choice branches with their own suffix premises', () => {
  const route = withEffects(partial(5, 2), definition([
    clause('a', { kind: 'choose' }, { choices: [selectorChoice('first', deck)] }),
    clause('b', { kind: 'choose' }, { choices: [selectorChoice('second', deck)] }),
    clause('c', { kind: 'choose' }, { choices: [selectorChoice('last', deck)] })]));
  const book = valueOf(createRouteBook(route.deck, route.opening, route.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draft = activating(route);
  const effect = select(question(route, draft).candidates[0].id);
  const [first, second] = route.opening.remaining.main;
  const parent = commitBookDraft(editor, { ...draft, answers: [effect, named(target), accept,
    named(90007), accept, select(first.instanceId)] }, db.search);
  if (parent.kind !== 'complete') throw Error(parent.kind);
  const point = valueOf(listBookChoices(parent.editor, parent.session.nodes[0].executable.id, db.search))[1];
  const fork = valueOf(startChoiceForkDraft(parent.editor, point, db.search));
  const child = commitBookDraft(fork.editor, { ...fork.draft, answers: [select(first.instanceId),
    named(90008), accept] }, db.search);
  if (child.kind !== 'complete') throw Error(child.kind);
  const suffix = child.session.nodes[0].executable.premises.slice(1);
  expect(suffix).toMatchObject([{ konamiId: 90008, selection: { clauseKey: 'c', choiceKey: 'last' } }]);
  const open = valueOf(openBookBranch(child.editor.book, BASELINE_BRANCH_ID, child.session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(open, 0, 'replace'));
  const replacement = commitMoveDraft(edit.session, { ...activating(edit.session),
    answers: [effect, select(second.instanceId), named(90007), accept, select(first.instanceId)] }, db.search);
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const preview = valueOf(prepareActionEdit(edit, replacement.session));
  const published = valueOf(publishActionEdit(child.editor.book, preview));
  expect(preview.revised).toHaveLength(2);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(published))))));
  for (const ref of preview.revised) {
    const reopened = valueOf(openBookBranch(published, ref.id, replacement.session.catalog, db.getCard));
    expect(reopened.repair).toBeUndefined();
    const [node] = reopened.session.nodes;
    expect(node.executable.premises).toEqual(ref.id === BASELINE_BRANCH_ID
      ? replacement.session.nodes[0].executable.premises : suffix);
    expect(node.executable.clauses[0].choices[0]).toMatchObject({ cards: [second.instanceId] });
    expect(valueOf(replayBranch(archive, ref, replacement.session.catalog)).state).toEqual(reopened.session.state);
  }
});

it('counts different CIDs with the same Japanese name for presence, offer, commit and replay', () => {
  const base = partial();
  const cards = catalog.cards.map(row => [90001, 90002, target].includes(row.konamiId)
    ? { ...row, name: '同じ名前' } : row);
  const route = { ...base, catalog: { ...catalog, cards } };
  expect(queryDeckPresence(route.state, target, route.catalog).presence).toBe('absent');
  expect(readMoveDraft(route, manual(route, search), db.search))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'deck-card-absent' } });
  const original = commit(route, finish).nodes[0].executable;
  const premise = { kind: 'assumeDeckIdentity', instanceId: route.opening.remaining.main[0].instanceId,
    konamiId: target, cardName: '同じ名前', assumptions: [], evidenceIds: [] } as const;
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, { ...original, premises: [premise] }, route.catalog, intent))
      .toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
  }
});

it('selects the surviving registered original after a hidden draw and assumes only the missing copy', () => {
  const base = partial(4);
  if (base.deck.registration !== 'partial') throw Error('Expected a partial deck');
  const version: DeckVersion = { ...base.deck, entries: { ...base.deck.entries,
    main: [...base.deck.entries.main, { konamiId: target, certainty: 'minimum', copies: 2 }] } };
  const { opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified',
    hand: base.opening.hand.map(({ card, use }) => {
      if (card.identity.kind !== 'known') throw Error('Expected a registered hand');
      return { card: { kind: 'card', konamiId: card.identity.konamiId }, use };
    }) }));
  const pair = { ...selectorChoice('pair', deck, 2), minimum: 2 };
  const session = withEffects(valueOf(startRouteSession(version, opening, catalog, db.getCard)),
    definition([clause('pick', { kind: 'choose' }, { choices: [pair] })]));
  const ids = opening.remaining.main.filter(row => row.identity.kind === 'known').map(row => row.instanceId);
  const drawn = commit(session, [{ kind: 'manual', status: 'applied', notes, operations: [
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:unknown-a', candidates: ids }] }] }]);
  const draft = activating(drawn);
  const start = [select(question(drawn, draft).candidates[0].id), named(target)];
  expect(readMoveDraft(drawn, { ...draft, answers: start }, db.search))
    .toMatchObject({ kind: 'question', question: { minimum: 1, maximum: 1 } });
  expect(readMoveDraft(drawn, { ...draft, answers: [...start, select(...ids)] }, db.search))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  for (const id of ids) {
    const answers = [...start, select(id)];
    expect(readMoveDraft(drawn, { ...draft, answers }, db.search)).toHaveProperty('continuation');
    const result = commitMoveDraft(drawn, { ...draft, answers: [...answers, accept] }, db.search);
    if (result.kind !== 'complete') throw Error(result.kind);
    const node = result.session.nodes.at(-1)!.executable;
    expect(node.premises).toHaveLength(1);
    expect(node.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self',
      cards: [id, opening.remaining.main[2].instanceId] });
    const frozen = valueOf(readArchive(valueOf(getRouteArchive(result.session))));
    expect(valueOf(replayBranch(frozen, frozen.index.baseline, result.session.catalog)).state)
      .toEqual(result.session.state);
    const hand = result.session.state.cards.find(row => row.instanceId === 'instance:unknown-a')!;
    expect(hand.possibleInstances?.actual).toEqual(ids.filter(other => other !== id));
  }
});

it('offers a choice-bound premise after the only compatible slot returns to the deck in that node', () => {
  const version = partial(3, 2).deck;
  const { opening } = valueOf(startOpening(version, { id: 'opening', method: 'specified', hand: [
    ...[90001, 90002, 90003, 90004].map(konamiId =>
      ({ card: { kind: 'card' as const, konamiId }, use: 'available' as const })),
    { card: { kind: 'unregistered' }, use: 'available' }] }));
  const id = opening.hand[4].card.instanceId;
  const hand = { side: 'actor', zones: ['hand'] } as const;
  const route = withEffects(valueOf(startRouteSession(version, opening, catalog, db.getCard)), definition([
    clause('putBack', { kind: 'move', selector: hand, to: 'deck', reason: 'return', cause: 'effect' },
      { choices: [selectorChoice('put', hand)] }),
    clause('choose', { kind: 'choose' }, { choices: [selectorChoice('pick', deck)] })]));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), select(id), named(target)];
  expect(readMoveDraft(route, { ...draft, answers }, db.search)).toHaveProperty('continuation');
  const result = commitMoveDraft(route, { ...draft, answers: [...answers, accept] }, db.search);
  if (result.kind !== 'complete') throw Error(result.kind);
  const node = result.session.nodes[0].executable;
  expect(node.premises).toMatchObject([{ instanceId: id, selection: { clauseKey: 'choose', choiceKey: 'pick' } }]);
  expect(valueOf(applyNode(route.state, node, route.catalog, 'replay'))).toEqual(result.session.state);
});

it('preserves recorded premise order across a fork with choice-bound and entry premises', () => {
  const route = withEffects(partial(5, 1), definition([
    clause('one', { kind: 'choose' }, { choices: [selectorChoice('first', deck)] }),
    clause('two', { kind: 'move', selector: deck, to: 'graveyard', reason: 'send', cause: 'effect' }),
    clause('three', { kind: 'choose' }, { choices: [selectorChoice('third', deck)] })]));
  const editor = valueOf(openBookBranch(valueOf(createRouteBook(route.deck, route.opening, route.catalog)),
    BASELINE_BRANCH_ID, route.catalog, db.getCard));
  const draft = activating(route);
  const answers = [select(question(route, draft).candidates[0].id), named(target), accept,
    named(90007), accept, select(route.opening.remaining.main[0].instanceId)];
  const parent = commitBookDraft(editor, { ...draft, answers }, db.search);
  if (parent.kind !== 'complete') throw Error(parent.kind);
  const node = parent.session.nodes[0].executable;
  const point = valueOf(listBookChoices(parent.editor, node.id, db.search)).find(row => row.choiceKey === 'third')!;
  const fork = valueOf(startChoiceForkDraft(parent.editor, point, db.search));
  const alternative = question(fork.editor.session, fork.draft, db.search).candidates[0].id;
  const child = commitBookDraft(fork.editor, { ...fork.draft, answers: [select(alternative)] }, db.search);
  if (child.kind !== 'complete') throw Error(JSON.stringify(child.kind === 'refusal' ? child.diagnostic : child.kind));
  expect(child.session.nodes[0].executable.premises).toEqual(node.premises);
  const archive = valueOf(readArchive(valueOf(getBookArchive(child.editor.book))));
  expect(valueOf(replayBranch(archive, child.editor.ref, parent.session.catalog)).state).toEqual(child.session.state);
});

it('applies a reveal operand’s explicit identity premise at the reveal and replays it', () => {
  const session = withEffects(partial(), definition([clause('show',
    { kind: 'reveal', selector: { ...deck, konamiIds: [target] }, recipient: 'other' })]));
  const draft = activating(session);
  const effect = select(question(session, draft).candidates[0].id);
  expect(readMoveDraft(session, { ...draft, answers: [effect, named(target)] }, db.search)).toMatchObject({
    kind: 'refusal', continuation: { candidates: [{ id: 'assumeDeckIdentity' }] } });
  const result = commitMoveDraft(session, { ...draft, answers: [effect, named(target), accept] }, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const node = result.session.nodes.at(-1)!.executable;
  expect(node.premises).toMatchObject([{ kind: 'assumeDeckIdentity', selection: { clauseKey: 'show' } }]);
  expect(node.clauses[0].operations).toMatchObject([{ kind: 'reveal', toPlayer: 'opponent' }]);
  expect(valueOf(applyNode(session.state, node, result.session.catalog, 'replay'))).toEqual(result.session.state);
});

it('offers the anonymous opening slot for an unrestricted deck choice', () => {
  const session = withEffects(partial(1), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('any', deck)] })]));
  const slot = session.opening.remaining.main[0].instanceId;
  const initial = activating(session);
  const answers = [select(question(session, initial).candidates[0].id)];
  expect(question(session, { ...initial, answers }, db.search).candidates.map(row => row.id)).toContain(slot);
  const result = commitMoveDraft(session, { ...initial, answers: [...answers, select(slot)] }, db.search);
  if (result.kind !== 'complete') throw Error(result.kind);
  expect(result.session.nodes.at(-1)!.historical.judgment.status).toBe('合法');
  expect(result.session.nodes.at(-1)!.executable.premises).toEqual([]);
  expect(result.session.state.cards.find(card => card.instanceId === slot)?.identity).toEqual({ kind: 'anonymous', attributes: {} });
  expect(result.session.state.layouts).toEqual(session.state.layouts);
  const archive = valueOf(readArchive(valueOf(getRouteArchive(result.session))));
  expect(valueOf(replayBranch(archive, archive.index.branches[0], session.catalog)).state).toEqual(result.session.state);
});
