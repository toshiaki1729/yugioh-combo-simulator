import { expect, it } from 'vitest';
import { startOpening, type DeckVersion, type GameState } from '../../src/core';
import { readMoveDraft, startRouteSession, type DraftAnswer, type MoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from './chainScene';
import { clause, deck, definition, hand, question, select, selectorChoice, withEffects } from './draftScene';
import { catalog, db } from './scene';

function partialDeck(spellCopies = 1) {
  const deck: DeckVersion = { registration: 'partial', mainTotal: 40, deckId: 'grouping',
    revision: '1', context: { format: 'MD' }, entries: { extra: [], side: [], main: [
      { konamiId: 90001, copies: 3, certainty: 'exact' },
      ...(spellCopies > 0 ? [{ attributes: { kinds: ['spell'] }, copies: spellCopies, certainty: 'exact' } as const] : []),
    ] } };
  const { opening } = valueOf(startOpening(deck, { id: 'grouping', method: 'specified',
    hand: [{ card: { kind: 'card', konamiId: 90001 }, use: 'available' },
      ...Array.from({ length: 4 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const))] }));
  return valueOf(startRouteSession(deck, opening, catalog, db.getCard));
}

const finish: DraftAnswer[] = [select('finish'), { kind: 'notes', notes: {
  playerChoice: 'カードを墓地に送ります。', evidenceNote: '本文を確認しました。' } }];
const send = [select('move'), select('send'), select('effect')];

it('groups equivalent recorded deck slots after an unknown draw and preserves the selected member', () => {
  const route = partialDeck();
  const prefix: MoveDraft = { request: { kind: 'manualProcedure', source: route.state.cards[0].instanceId },
    answers: [select('draw'), select('unknown'), ...send] };
  const choice = question(route, prefix);
  const rawSlots = choice.candidates.filter(c => c.card?.location.zone === 'deck' && c.label === '不明なカード');
  const groups = choice.groupedCandidates!.filter(c => c.card?.location.zone === 'deck' && c.label === '不明なカード');
  expect(rawSlots).toHaveLength(33);
  expect(groups).toHaveLength(2);
  const group = groups.find(row => row.count === 32)!;
  expect(groups.flatMap<string>(row => row.memberIds ?? [row.id]).sort()).toEqual(
    rawSlots.map(row => row.id).sort());
  const commit = (id: string) => confirm(route, { ...prefix, answers: [
    ...prefix.answers, select(id), select('graveyard'), ...finish
  ] }).nodes[0].executable;
  const representative = group.card!;
  const [draw] = readMoveDraft(route, prefix).preview.operations;
  const explicit = confirm(route, { request: prefix.request, answers: [{ kind: 'manual', status: 'applied',
    notes: { playerChoice: 'カードを墓地に送ります。', evidenceNote: '本文を確認しました。' },
    operations: [draw, { kind: 'move', card: representative, cause: 'effect', reason: 'send',
      to: { zone: 'graveyard', player: 'self' } }]
  }] });
  expect(commit(group.id)).toEqual(explicit.nodes[0].executable);
  const last = group.memberIds!.at(-1)!;
  expect(commit(last).clauses[0].operations[1]).toMatchObject({ kind: 'move', card: { instanceId: last } });
});

it('keeps kind-only, exact, reserved and ordered deck candidates out of the anonymous group', () => {
  const route = partialDeck();
  const [knownA, knownB, kindOnly, reserved, top, bottom] = route.opening.remaining.main;
  const player = route.state.players.self;
  const order = { knownTop: [top.instanceId], knownBottom: [bottom.instanceId],
    unordered: player.deckKnowledgeByViewer.self.unordered.filter(id => id !== top.instanceId && id !== bottom.instanceId) };
  const state: GameState = { ...route.state, reserved: [...route.state.reserved, reserved.instanceId],
    players: { ...route.state.players, self: { ...player, recordedDeckOrder: order } } };
  const prefix: MoveDraft = { request: { kind: 'manualProcedure', source: state.cards[0].instanceId }, answers: send };
  const rows = question({ ...route, state }, prefix).groupedCandidates!;
  for (const card of [knownA, knownB, kindOnly, reserved, top, bottom]) {
    expect(rows.find(row => row.id === card.instanceId)).toBeDefined();
    expect(rows.some(row => row.memberIds?.includes(card.instanceId))).toBe(false);
  }
  expect(rows.find(row => row.count)?.count).toBe(29);
});

it('keeps slots with distinct recorded aliases or candidates separately selectable', () => {
  const route = partialDeck();
  const request = { kind: 'manualProcedure', source: route.state.cards[0].instanceId } as const;
  const drawn = confirm(route, { request, answers: [select('draw'), select('unknown'), ...finish] });
  const state = drawn.state;
  const initial = question(drawn, { request, answers: send });
  const all = initial.groupedCandidates!.find(row => row.count === 32)!.memberIds!;
  const [bound, different] = all;
  const cards = state.cards.map(card => {
    if (card.instanceId === bound) return { ...card, recordedAliases: ['instance:prior-result' as const] };
    if (card.instanceId !== different) return card;
    const actual = card.possibleInstances!.actual.slice(0, 1);
    return { ...card, possibleInstances: { actual, self: actual, opponent: actual } };
  });
  const altered = { ...drawn, state: { ...state, cards } };
  const rows = question(altered, { request, answers: send }).groupedCandidates!;
  expect(rows.find(c => c.count)?.count).toBe(30);
  for (const id of [bound, different]) {
    expect(rows.find(c => c.id === id)).toBeDefined();
    expect(rows.some(c => c.memberIds?.includes(id))).toBe(false);
  }
});

it('keeps the copy chosen by a pending link distinct through both resolutions', () => {
  const route = withEffects(partialDeck(2), definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('selected',
      { ...deck, attributes: { kinds: ['spell'] } })] }),
    clause('send', { kind: 'move', selector: deck, to: 'graveyard', reason: 'send', cause: 'effect' },
      { phase: 'resolution', subjectChoice: 'selected' }),
  ]));
  const source = route.opening.hand[0].card.instanceId;
  const spells = route.state.cards.filter(card => card.identity.kind === 'anonymous'
    && card.identity.attributes.kinds?.includes('spell')).map(card => card.instanceId);
  const target = spells[1];
  const active = confirm(route, inspectAction(route, { kind: 'activation', source },
    q => q.kind === 'cards' ? select(target) : undefined).draft);
  const response: MoveDraft = { request: { kind: 'manualActivation', source,
    description: { domain: 'monster' } }, answers: send };
  const rows = question(active, response).groupedCandidates!;
  for (const id of spells) {
    expect(rows.find(row => row.id === id)).toBeDefined();
    expect(rows.some(row => row.memberIds?.includes(id))).toBe(false);
    const chained = confirm(active, { ...response, answers: [...send, select(id), select('graveyard'), ...finish] });
    const pending = confirm(chained, { request: { kind: 'resolution' }, answers: finish });
    if (id === target) {
      const tried = inspectAction(pending, { kind: 'resolution' });
      expect(tried.read.kind).toBe('refusal');
    }
    const status = id === target ? 'fail' : 'apply';
    const resolved = confirm(pending, inspectAction(pending, { kind: 'resolution' },
      q => q.kind === 'clauseStatus' ? select(status) : undefined).draft);
    const expected = id === target ? [id] : spells;
    expect(resolved.state.cards.filter(c => c.location.zone === 'graveyard').map(c => c.instanceId))
      .toEqual(expected);
    const result = resolved.nodes.find(n => n.executable.clauses.some(c => c.clauseKey === 'send'))!;
    expect(result.executable.clauses[0]).toMatchObject(id === target
      ? { status: 'failed', operations: [] }
      : { status: 'applied', operations: [{ kind: 'move', card: { instanceId: target } }] });
  }
});

it('groups refused deck slots and returns each explicit member’s own refusal', () => {
  const route = partialDeck();
  const source = route.opening.hand[0].card.instanceId;
  const drawn = confirm(route, { request: { kind: 'manualProcedure', source },
    answers: [select('draw'), select('unknown'), ...finish] });
  const active = withEffects(drawn, definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('hand-card', hand)] })]));
  const request = { kind: 'activation', source } as const;
  const effect = question(active, { request, answers: [] }).candidates[0].id;
  const answers = [select(effect)];
  const choice = question(active, { request, answers });
  const raw = choice.candidates.filter(row => row.card?.location.zone === 'deck');
  const group = choice.groupedCandidates?.find(row => row.count);
  expect(raw).toHaveLength(34);
  expect(group?.count).toBe(32);
  expect(group?.memberIds?.every(id => raw.some(row => row.id === id))).toBe(true);
  for (const row of [raw[0], raw.at(-1)!]) {
    expect(row.diagnostic?.code).toBe('selector-mismatch');
    expect(readMoveDraft(active, { request, answers: [...answers, select(row.id)] }))
      .toMatchObject({ kind: 'refusal', diagnostic: row.diagnostic });
  }
});

it('groups specified draw originals before and after an unknown draw and records the chosen ID', () => {
  const route = partialDeck();
  const request = { kind: 'manualProcedure', source: route.opening.hand[0].card.instanceId } as const;
  const drawn = confirm(route, { request, answers: [select('draw'), select('unknown'), ...finish] });
  const answers = [select('draw'), select('specified')];
  const known = route.opening.remaining.main.find(card => card.identity.kind === 'known')!;
  const specified = confirm(route, { request, answers: [...answers, select(known.instanceId), ...finish] });
  for (const session of [route, drawn, specified]) {
    const choice = question(session, { request, answers });
    const ids = choice.candidates.filter(row => row.label === 'その他').map(row => row.id);
    expect(ids).toHaveLength(32);
    const group = choice.groupedCandidates?.find(row => row.count);
    if (session === drawn) {
      expect(group).toBeUndefined();
    } else {
      expect(group).toMatchObject({ id: ids[0], count: ids.length, memberIds: ids });
    }
    for (const id of [ids[0], ids.at(-1)!]) {
      const result = confirm(session, { request, answers: [...answers, select(id), ...finish] });
      expect(result.nodes.at(-1)?.executable.clauses[0].operations).toMatchObject([
        { kind: 'draw', results: [{ kind: 'specified', instanceId: id }] },
      ]);
    }
  }
});

it('separates specified draw originals whose recorded slots differ', () => {
  const route = partialDeck();
  const request = { kind: 'manualProcedure', source: route.opening.hand[0].card.instanceId } as const;
  const drawn = confirm(route, { request, answers: [select('draw'), select('unknown'), ...finish] });
  const answers = [select('draw'), select('specified')];
  const rows = question(drawn, { request, answers });
  expect(rows.groupedCandidates).toBeUndefined();
  expect(rows.candidates.filter(row => row.label === 'その他')).toHaveLength(32);
});

it('keeps the chosen copy separate while paying a cost in the same activation', () => {
  const spells = { ...deck, attributes: { kinds: ['spell'] } } as const;
  const route = withEffects(partialDeck(2), definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('selected', spells)] }),
    clause('cost', { kind: 'move', selector: spells, to: 'graveyard', reason: 'send', cause: 'cost' }),
    clause('send', { kind: 'move', selector: deck, to: 'graveyard', reason: 'send', cause: 'effect' },
      { phase: 'resolution', subjectChoice: 'selected' }),
  ]));
  const copies = route.state.cards.filter(c => c.identity.kind === 'anonymous'
    && c.identity.attributes.kinds?.includes('spell')).map(c => c.instanceId);
  const target = copies[1];
  const request = { kind: 'activation', source: route.opening.hand[0].card.instanceId } as const;
  for (const cost of copies) {
    const draft = inspectAction(route, request, q => {
      if (q.kind === 'cards') return select(target);
      if (q.kind === 'operand') {
        const rows = q.groupedCandidates ?? q.candidates;
        for (const id of copies) expect(rows.find(row => row.id === id)?.memberIds).toBeUndefined();
        expect(rows.filter(row => copies.some(id => row.id === id))).toHaveLength(2);
        return select(cost);
      }
    }).draft;
    const active = confirm(route, draft);
    expect(active.nodes.at(-1)!.executable.clauses).toMatchObject([
      { choices: [{ cards: [target] }] }, { operations: [{ card: { instanceId: cost }, cause: 'cost' }] }
    ]);
    if (cost === target) expect(inspectAction(active, { kind: 'resolution' }).read.kind).toBe('refusal');
    const resolve = inspectAction(active, { kind: 'resolution' }, q =>
      q.kind === 'clauseStatus' ? select(cost === target ? 'fail' : 'apply') : undefined);
    const resolved = confirm(active, resolve.draft);
    expect(resolved.nodes.at(-2)!.executable.clauses[0]).toMatchObject(cost === target
      ? { status: 'failed', operations: [] }
      : { status: 'applied', operations: [{ card: { instanceId: target } }] });
    expect(resolved.state.cards.filter(c => c.location.zone === 'graveyard').map(c => c.instanceId))
      .toEqual(cost === target ? [target] : copies);
  }
});

it('keeps a copy selected earlier in the activation separate in a specified draw', () => {
  const route = withEffects(partialDeck(3), definition([
    clause('pick', { kind: 'choose' }, { choices: [selectorChoice('selected',
      { ...deck, attributes: { kinds: ['spell'] } })] }),
    clause('draw', { kind: 'draw', count: 1 }),
  ]));
  const copies = route.state.cards.filter(c => c.identity.kind === 'anonymous'
    && c.identity.attributes.kinds?.includes('spell')).map(c => c.instanceId);
  const target = copies[1];
  const action = inspectAction(route, { kind: 'activation', source: route.opening.hand[0].card.instanceId }, q => {
    if (q.kind === 'cards') return select(target);
    if (q.kind === 'drawMode') return select('specified');
    if (q.kind === 'drawCard') {
      const rows = q.groupedCandidates!;
      expect(rows.find(row => row.id === target)).toMatchObject({ id: target });
      expect(rows.find(row => row.id === copies[0])?.memberIds).toEqual([copies[0], copies[2]]);
      return select(copies[2]);
    }
  });
  expect(confirm(route, action.draft).nodes.at(-1)!.executable.clauses[1].operations)
    .toMatchObject([{ kind: 'draw', results: [{ kind: 'specified', instanceId: copies[2] }] }]);
});

it('keeps instances named only by manual operations out of the next specified draw group', () => {
  const route = withEffects(partialDeck(2), definition([
    { key: 'manual', phase: 'activation', isMandatory: true, choices: [], capability: 'unsupported',
      evidenceId: 'evidence', sourceText: 'manual' },
    clause('draw', { kind: 'draw', count: 1 }),
  ]));
  const copies = route.state.cards.filter(c => c.identity.kind === 'anonymous'
    && c.identity.attributes.kinds?.includes('spell'));
  const action = inspectAction(route, { kind: 'activation', source: route.opening.hand[0].card.instanceId }, q => {
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied',
      notes: { playerChoice: 'reveal', evidenceNote: 'manual' },
      operations: copies.map(({ instanceId, location }) => ({
        kind: 'reveal', card: { instanceId, location }, toPlayer: 'self'
      })) };
    if (q.kind === 'drawMode') return select('specified');
    if (q.kind === 'drawCard') {
      const rows = q.groupedCandidates!;
      expect(rows.some(row => row.count === 31)).toBe(true);
      for (const copy of copies) {
        const row = rows.find(candidate => candidate.id === copy.instanceId);
        expect(row).toBeDefined();
        expect(row?.memberIds).toBeUndefined();
      }
      return select(copies[1].instanceId);
    }
  });
  expect(confirm(route, action.draft).nodes.at(-1)!.executable.clauses[1].operations)
    .toMatchObject([{ kind: 'draw', results: [{ instanceId: copies[1].instanceId }] }]);
});

it('offers only the recorded alternatives for a reveal after an unknown draw', () => {
  const route = partialDeck(0);
  const request = { kind: 'manualProcedure', source: route.opening.hand[0].card.instanceId } as const;
  const drawn = confirm(route, { request, answers: [select('draw'), select('unknown'), ...finish] });
  const operand = question(drawn, { request, answers: [select('reveal')] });
  const slot = operand.candidates.find(row => row.card?.location.zone === 'deck' && row.label === '不明なカード')!;
  const answers = [select('reveal'), select(slot.id), select('self')];
  const observed = question(drawn, { request, answers });
  const recorded = drawn.state.cards.find(card => card.instanceId === slot.id)!;
  const candidates = recorded.possibleInstances!.actual;
  expect(observed.kind).toBe('observedCard');
  expect(candidates).toHaveLength(2);
  expect(observed.candidates.map(row => row.id)).toEqual(candidates);
  for (const id of candidates) {
    const result = confirm(drawn, { request, answers: [...answers, select(id), ...finish] });
    expect(result.nodes.at(-1)!.executable.clauses[0].operations).toEqual([
      { kind: 'reveal', card: slot.card, toPlayer: 'self', observedInstanceId: id },
    ]);
  }
});
