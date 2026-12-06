import { expect, it } from 'vitest';
import { getDeckSelectionIdentity, queryResponseEligibility, readArchive, replayBranch, type InstanceId } from '../../src/core';
import { commitBookDraft, getBookArchive, listBookChoices, listBookResponsePoints, startChoiceForkDraft, startWindowForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, definition, drive, hand, question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { complete, fromSession, manual, notes } from './selectionScene';
import { db, scene } from './scene';

const selector = { ...hand, konamiIds: [90006] };
const results = ['instance:draw-one', 'instance:draw-two'] as const;
function afterDraw(count: number, ...effects: ReturnType<typeof definition>[]) {
  const session = withEffects(scene(undefined, [90006, 90006, 90008]), ...effects);
  return drawUnknownCards(session, count);
}

function drawUnknownCards(session: ReturnType<typeof scene>, count: number) {
  const candidates = session.opening.remaining.main.map(row => row.instanceId);
  return complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: results.slice(0, count).map(resultId => ({ kind: 'unknown', resultId, candidates })) }]));
}

it.each([0, 1])('archives hand representative %i as a manual Fusion material and can still observe B in the deck', index => {
  const initial = scene(undefined, [90006, 90006, 90008]);
  const catalog = { ...initial.catalog, cards: initial.catalog.cards.map(card => card.konamiId === 90102
    ? { ...card, attributes: { ...card.attributes, monsterTypes: ['fusion'] } } : card) };
  const editor = drawUnknownCards({ ...initial, catalog }, 2);
  const { session } = editor;
  const copies = session.opening.remaining.main.map(card => card.instanceId);
  const fusion = session.state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 90102)!;
  const start = { ...manual(session, []), answers: [select('summon'), select('fusion'), select(fusion.instanceId)] };
  const materials = question(session, start, db.search);
  expect(materials.kind).toBe('materials');
  for (const copy of copies.slice(0, 2)) {
    const rows = materials.candidates.filter(row => row.card?.instanceId === copy);
    expect(rows.map(row => row.card!.location.zone).sort()).toEqual(['deck', 'hand']);
    expect(new Set(rows.map(row => row.id)).size).toBe(2);
  }
  const chosen = materials.candidates.find(row => row.card?.instanceId === copies[index] && row.card.location.zone === 'hand')!;
  const { draft } = drive(session, { ...start, answers: [...start.answers, select(chosen.id)] }, q => {
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'position') return select('attack');
    if (q.kind === 'destination') return select('graveyard');
    if (q.kind === 'manualNotes') return { kind: 'notes', notes };
    if (q.candidates.some(row => row.id === 'finish')) return select('finish');
  }, db.search);
  const summoned = complete(editor, draft);
  const observation = { kind: 'reveal', card: { instanceId: copies[2], location: { zone: 'deck', player: 'self' } },
    toPlayer: 'self', observedInstanceId: copies[2] } as const;
  const observed = complete(summoned, manual(summoned.session, [observation]));
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(observed.book))))));
  const operations = archive.nodes.flatMap(node => valueOf(node.executable).clauses.flatMap(row => row.operations));
  expect(operations.find(op => op.kind === 'summon')).toMatchObject({ method: 'fusion', materials: [
    { card: { instanceId: copies[index], location: { zone: 'hand', player: 'self' } }, to: { zone: 'graveyard', player: 'self' } }] });
  expect(operations).toContainEqual(observation);
  expect(valueOf(replayBranch(archive, observed.ref, catalog)).state).toEqual(observed.session.state);
});

it.each(['cards', 'targets'] as const)('offers a guaranteed representative alongside two unidentified draws for %s', kind => {
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [{ ...selectorChoice('which', selector), kind }] })],
    { timing: { opportunity: 'response', phases: ['main1'] } });
  for (const count of [1, 2]) {
    const editor = afterDraw(count, effect);
    const { session } = editor;
    const start = activating(session);
    const draft = { ...start, answers: [select(question(session, start).candidates[0].id)] };
    const candidates = question(session, draft).candidates;
    const ids = session.opening.remaining.main.slice(0, 2).map(row => row.instanceId);
    expect(candidates.filter(row => ids.includes(row.id as InstanceId) && !row.diagnostic)).toHaveLength(count === 2 ? 2 : 0);
    for (const id of results.slice(0, count)) expect(candidates.find(row => row.id === id)?.diagnostic?.status).toBe('情報不足');
    const query = queryResponseEligibility(session.state, session.state.window!, effect, session.catalog, { player: 'self' });
    expect(query.kind).toBe(count === 2 ? 'can' : 'undecidable');
    if (count === 1) continue;
    for (const id of ids) {
      const active = complete(editor, { ...draft, answers: [...draft.answers, select(id)] });
      const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(active.book))))));
      expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
      for (const result of results) {
        expect(active.session.state.cards.some(card => card.recordedAliases?.includes(result)))
          .toBe(true);
      }
    }
  }
});

it.each(['source', 'grantSource'] as const)('activates an effect with a guaranteed hand %s from the normal form', field => {
  const granted = field === 'grantSource';
  const effect = definition([], { konamiId: 90006, timing: { opportunity: 'response', phases: ['main1'] },
    conditions: [{ kind: 'present', minimum: 1, selector: { ...hand, relation: 'effectSource' } }], ...(granted && { domain: 'granted', grantSource: selector }) });
  for (const count of [1, 2]) {
    const editor = afterDraw(count, effect);
    const { session } = editor;
    for (const a of session.opening.remaining.main.slice(0, 2)) {
      const source = granted ? session.opening.hand[0].card.instanceId : a.instanceId;
      const start = { request: { kind: 'activation' as const, source }, answers: [] };
      if (count === 1) {
        expect(commitBookDraft(editor, start).kind).toBe('refusal');
        continue;
      }
      if (!granted) expect(question(session, { request: { kind: 'activation' }, answers: [] }).candidates)
        .toContainEqual(expect.objectContaining({ id: source, diagnostic: undefined }));
      if (!granted) expect(queryResponseEligibility(session.state, session.state.window!, effect, session.catalog,
        { player: 'self', source: { instanceId: source, location: { zone: 'hand', player: 'self' } } }).kind).toBe('can');
      const draft = drive(session, start, q => {
        const row = q.candidates.find(item => !granted || item.grantSource?.instanceId === a.instanceId);
        expect(row).toBeDefined();
        return select(row!.id);
      }).draft;
      const active = complete(editor, draft);
      expect(active.session.state.chain?.links[0].link[field]).toMatchObject({ instanceId: a.instanceId, location: { zone: 'hand' } });
      const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
      expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
      expect(results.map(result => getDeckSelectionIdentity(active.session.state, result, 'self').kind))
        .toEqual(['unresolved', 'unresolved']);
    }
  }
});

it.each([0, 1])('queries and drafts the revealed hand target of a mixed selector in copy order %i', index => {
  const target = { ...selector, zones: ['hand', 'deck'], side: 'other' } as const;
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [
    { ...selectorChoice('which', target), kind: 'targets' }] })],
    { konamiId: 90007, timing: { opportunity: 'response', phases: ['main1'] } });
  const session = withEffects(scene(undefined, [90006, 90006, 90008]), effect);
  const selected = session.opening.remaining.main[index].instanceId;
  const origin = { instanceId: selected, location: { zone: 'hand', player: 'self' } } as const;
  const editor = complete(fromSession(session), manual(session, [
    { kind: 'draw', player: 'self', results: [{ kind: 'specified', instanceId: selected }] },
    { kind: 'reveal', card: origin, toPlayer: 'opponent', observedInstanceId: selected }]));
  const state = editor.session.state;
  const fork = valueOf(startWindowForkDraft(editor, valueOf(listBookResponsePoints(editor))[0], []));
  const draft = drive(fork.editor.session, fork.draft, q => {
    if (q.kind === 'declareName') return { kind: 'name', konamiId: 90007 };
    if (q.kind === 'targets') return select(selected);
  }, db.search).draft;
  const child = complete(fork.editor, draft);
  expect(child.session.nodes.at(-1)?.historical.judgment.status).toBe('合法');
  const result = queryResponseEligibility(state, state.window!, effect, session.catalog, { player: 'opponent' });
  expect(result).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [{ cards: [
    session.opening.remaining.main[0].instanceId,
  ] }] }] } });
});

it.each(['operand', 'cards', 'mixed targets'] as const)('pays a move cost with a hand representative chosen as %s', kind => {
  const selection = kind === 'mixed targets' ? { ...selector, zones: ['hand', 'deck'] as const } : selector;
  const choices = kind === 'operand' ? [] : [{ ...selectorChoice('chosen', selection),
    kind: kind === 'cards' ? 'cards' as const : 'targets' as const }];
  const effect = definition([clause('cost', { kind: 'move', reason: 'discard', cause: 'cost', selector, to: 'graveyard' },
    { choices })], { timing: { opportunity: 'response', phases: ['main1'] } });
  const editor = afterDraw(2, effect);
  const { session } = editor;
  const [a] = session.opening.remaining.main;
  const draft = drive(session, activating(session), q => {
    if (q.kind === 'effect') return;
    const row = q.candidates.find(row => !row.diagnostic && row.card?.instanceId === a.instanceId
      && row.card.location.zone === 'hand');
    expect(row).toBeDefined();
    return select(row!.id);
  }).draft;
  const active = complete(editor, draft);
  expect(active.session.state.cards.find(card => card.instanceId === a.instanceId)?.location.zone).toBe('graveyard');
  const query = queryResponseEligibility(session.state, session.state.window!, effect, session.catalog, { player: 'self' });
  expect(query).toMatchObject({ kind: 'can', facts: { clauses: [{ operations: [{ kind: 'move',
    card: { instanceId: a.instanceId, location: { zone: 'hand', player: 'self' } } }] }] } });
  if (kind === 'operand') {
    expect(query).toMatchObject({ facts: { clauses: [{ choices: [] }] } });
    const uncertain = afterDraw(1, effect).session;
    expect(queryResponseEligibility(uncertain.state, uncertain.state.window!, effect, uncertain.catalog,
      { player: 'self' }).kind).toBe('undecidable');
  }
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(active.book))))));
  expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
});

it('retains the hand origin of a representative when forking a later option on a mixed choice', () => {
  const selected = { ...selector, zones: ['deck', 'hand'] as const };
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [
    selectorChoice('card', selected), { kind: 'option', key: 'mode', optionKeys: ['one', 'two'], optionLabels: { one: 'one', two: 'two' } }] })]);
  const editor = afterDraw(2, effect);
  const { session } = editor;
  const [a] = session.opening.remaining.main;
  const draft = drive(session, activating(session), q => {
    if (q.kind === 'option') return select('one');
    if (q.kind === 'cards') return select(q.candidates.find(row => row.card?.instanceId === a.instanceId
      && row.card.location.zone === 'hand')!.id);
  }).draft;
  const active = complete(editor, draft);
  const node = active.session.nodes.at(-1)!.executable;
  const option = valueOf(listBookChoices(active, node.id, db.search)).find(row => row.choiceKey === 'mode')!;
  const fork = valueOf(startChoiceForkDraft(active, option, db.search));
  const child = complete(fork.editor, { ...fork.draft, answers: [select('two')] });
  const archived = valueOf(readArchive(valueOf(getBookArchive(child.book))));
  expect(valueOf(replayBranch(archived, child.ref, session.catalog)).state).toEqual(child.session.state);
  expect(child.session.nodes.at(-1)!.executable.clauses[0].choices[0]).toEqual(node.clauses[0].choices[0]);
});

it.each(['manual', 'defined', 'defined with a cards choice'] as const)('archives a %s reveal from the selected hand and preserves a later deck observation', mode => {
  const mixed = { ...hand, zones: ['hand', 'deck'] as const };
  const choices = mode === 'defined with a cards choice' ? [selectorChoice('shown', mixed)] : [];
  const effect = definition([clause('show', { kind: 'reveal', selector: mixed, recipient: 'other' }, { choices })]);
  const editor = afterDraw(2, effect);
  const { session } = editor;
  const [a, , b] = session.opening.remaining.main;
  const start = mode !== 'manual' ? activating(session) : { ...manual(session, []), answers: [select('reveal')] };
  const { draft, questions } = drive(session, start, q => {
    if (q.kind === 'operand' || q.kind === 'cards') return select(q.candidates.find(row => row.card?.location.zone === 'hand'
      && row.card.instanceId === a.instanceId)!.id);
    if (q.kind === 'observedCard') return select(a.instanceId);
    if (q.kind === 'recipient') return select('opponent');
    if (q.kind === 'manualNotes') return { kind: 'notes', notes };
    if (q.candidates.some(row => row.id === 'finish')) return select('finish');
  }, db.search);
  const revealed = complete(editor, draft);
  const handReveal = { kind: 'reveal', card: { instanceId: a.instanceId, location: { zone: 'hand', player: 'self' } },
    toPlayer: 'opponent' };
  expect(revealed.session.nodes.at(-1)!.executable.clauses.flatMap(row => row.operations)).toEqual([handReveal]);
  expect(questions.map(q => q.kind)).not.toContain('observedCard');
  const ready = mode !== 'manual' ? complete(revealed, resolving()) : revealed;
  const observation = { kind: 'reveal', card: { instanceId: b.instanceId, location: { zone: 'deck', player: 'self' } },
    observedInstanceId: b.instanceId, toPlayer: 'self' } as const;
  const observed = complete(ready, manual(ready.session, [observation]));
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(observed.book))))));
  expect(archive.nodes.flatMap(node => valueOf(node.executable).clauses.flatMap(row => row.operations))).toEqual(expect.arrayContaining([handReveal, observation]));
  expect(valueOf(replayBranch(archive, observed.ref, session.catalog)).state).toEqual(observed.session.state);
});

it.each([0, 1])('trials the mixed target that can pay the hand discard in copy order %i', index => {
  const mixed = { ...selector, zones: ['deck', 'hand'] as const };
  const effect = definition([clause('cost', { kind: 'move', reason: 'discard', cause: 'cost', selector, to: 'graveyard' },
    { choices: [{ ...selectorChoice('chosen', mixed), kind: 'targets' }] })],
    { timing: { opportunity: 'response', phases: ['main1'] } });
  const initial = withEffects(scene(undefined, [90006, 90006, 90008]), effect);
  const selected = initial.opening.remaining.main[index].instanceId;
  const editor = complete(fromSession(initial), manual(initial, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'specified', instanceId: selected }] }]));
  const { session } = editor;
  const draft = drive(session, activating(session), q => q.kind === 'targets' ? select(selected) : undefined).draft;
  const active = complete(editor, draft);
  const { operations } = active.session.nodes.at(-1)!.executable.clauses[0];
  expect(operations).toMatchObject([{ kind: 'move', card: { instanceId: selected, location: { zone: 'hand' } } }]);
  const query = queryResponseEligibility(session.state, session.state.window!, effect, session.catalog, { player: 'self' });
  expect(query).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [{ cards: [selected] }], operations }] } });
  const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
  expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
});

it('keeps an effectSource hand discard bound to the activation source when another copy could pay', () => {
  const effect = definition([clause('discard', { kind: 'move', reason: 'discard', cause: 'cost',
    selector: { ...hand, relation: 'effectSource' }, to: 'graveyard' })],
    { konamiId: 90006, timing: { opportunity: 'response', phases: ['main1'] } });
  const editor = afterDraw(2, effect);
  const { session } = editor;
  const source = session.opening.remaining.main[1].instanceId;
  const location = { zone: 'hand', player: 'self' } as const;
  const query = queryResponseEligibility(session.state, session.state.window!, effect, session.catalog,
    { player: 'self', source: { instanceId: source, location } });
  const draft = drive(session, { request: { kind: 'activation', source }, answers: [] }).draft;
  const active = complete(editor, draft);
  const { operations } = active.session.nodes.at(-1)!.executable.clauses[0];
  expect(operations).toMatchObject([{ card: { instanceId: source, location } }]);
  expect(query).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [], operations }] } });
});
