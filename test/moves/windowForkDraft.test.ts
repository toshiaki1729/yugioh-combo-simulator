import { expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { queryResponseEligibility } from '../../src/core';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { answerMoveDraft, backMoveDraft, cancelMoveDraft, commitBookDraft, getBookBranchName,
  getBookRevision, listBookResponsePoints, listWarnedResponsePoints, openBookBranch, readMoveDraft, renameBookBranch,
  startWindowForkDraft, type BookEditor, type DraftAnswer } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, rat, ram, wildbow } from '../fixtures/routes/zoodiacScenario';
import { activateResponse, checkLanding, openFixtureBook, playBook, question } from './windowForkScene';
import { clause, definition, select } from './draftScene';
import { instance } from './routeChoices';
import { compareRoute } from './routeComparator';

const ash = 12950, impermanence = 13631, veiler = 8933;
const fixture = buildZoodiacSuenRoute();
const resolution = { kind: 'resolution' } as const;
const reply = definition([clause('pay', { kind: 'payLifePoints', amount: 500, payer: 'actor' },
  { phase: 'resolution' })], { konamiId: rat, effectKey: 'synthetic-reply',
  timing: { opportunity: 'linkResponse', phases: ['main1'] } });
const deckCatalog = { ...catalog, evidence: [...catalog.evidence, { ...catalog.evidence[0], id: 'evidence' }],
  cards: catalog.cards.map(card => card.konamiId !== rat ? card
  : { ...card, effects: [...card.effects, reply] }) };
const cardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [
  { konamiId: veiler, kinds: ['monster'], name: 'エフェクト・ヴェーラー' },
] });
const lookup = cardDb.getCard;
const getBaseDefinition = (cid: number) =>
  assembleCatalog([cid], cardDb, { cards: [], evidence: [] }).catalog.cards[0];
const start = () => openFixtureBook(fixture, deckCatalog, lookup);
const notes: DraftAnswer = { kind: 'notes', notes: { playerChoice: '手札から発動しました。', evidenceNote: '本文を確認しました。' } };

function reopen(editor: BookEditor, id: BookEditor['ref']['id']) {
  return valueOf(openBookBranch(editor.book, id, deckCatalog, lookup));
}

it('lists the eight Zoodiac response points and refuses the pending summon trigger', () => {
  const editor = start();
  const points = valueOf(listBookResponsePoints(editor));
  const references = points.map(({ branch, nodeId, windowId, description }) => {
    expect(branch).toEqual(editor.ref);
    return [nodeId, windowId, description];
  });
  expect(references).toEqual([
    ['node:send', 'window:send', '十二獣モルモラットの①の効果の発動に'],
    ['node:close-send', 'window:after-send', 'チェーンの処理後に'],
    ['node:wildbow', 'window:wildbow', '十二獣ワイルドボウのエクシーズ召喚後に'],
    ['node:grant', 'window:grant', '十二獣ワイルドボウの効果の発動に'],
    ['node:close-grant', 'window:after-grant', 'チェーンの処理後に'],
    ['node:broadbull', 'window:broadbull', '十二獣ブルホーンのエクシーズ召喚後に'],
    ['node:search', 'window:search', '十二獣ブルホーンの②の効果の発動に'],
    ['node:close-search', 'window:after-search', 'チェーンの処理後に'],
  ]);
  expect(startWindowForkDraft(editor, { ...points[0], nodeId: 'node:normal-rat', windowId: 'window:normal-rat' }, []))
    .toMatchObject({ ok: false, diagnostic: { code: 'trigger-order-invalid' } });
  expect(startWindowForkDraft(editor, { ...points[0], branch: { ...editor.ref, revision: 'old' } }, []).ok).toBe(false);
});

it('commits the defined conditional response the query can prove from the responded link source', () => {
  const conditional = { ...reply, timing: { phases: ['main1'], opportunity: 'open',
    conditional: { opportunity: 'linkResponse', condition: { kind: 'present', minimum: 1,
      selector: { side: 'other', zones: ['monster'], relation: 'triggerSource' } } } } } as const;
  const definitions = { ...deckCatalog, cards: deckCatalog.cards.map(card => ({
    ...card, effects: card.effects.map(effect => effect === reply ? conditional : effect),
  })) };
  const editor = openFixtureBook(fixture, definitions, lookup);
  const point = valueOf(listBookResponsePoints(editor)).find(row => row.nodeId === 'node:send')!;
  const fork = valueOf(startWindowForkDraft(editor, point, []));
  const { state } = fork.editor.session;
  expect(queryResponseEligibility(state, state.window!, conditional, definitions,
    { player: 'opponent' })).toMatchObject({ kind: 'can' });
  const named = answerMoveDraft(fork.draft, { kind: 'name', konamiId: rat });
  const candidate = question(fork.editor, named).candidates.find(row =>
    row.effect?.effectKey === conditional.effectKey);
  expect(candidate).toBeDefined();
  const committed = commitBookDraft(fork.editor, answerMoveDraft(named, select(candidate!.id)));
  expect(committed).toMatchObject({ kind: 'complete' });
  if (committed.kind !== 'complete') throw Error('Expected the defined response');
  expect(committed.editor.session.state.chain?.links.at(-1)?.link.effect.effectKey)
    .toBe(conditional.effectKey);
});

it('orders warned, defined and searched cards, and discards the tentative instance on back or cancel', () => {
  const editor = start();
  const before = JSON.stringify(editor.book);
  const point = valueOf(listBookResponsePoints(editor))[0];
  const fork = valueOf(startWindowForkDraft(editor, point, [veiler, ash, ash]));
  const prompt = question(fork.editor, fork.draft, text => text === 'ヴェーラー' ? [lookup(veiler)!] : []);
  expect(prompt.legendText).toBe('相手が発動するカードを選んでください');
  expect(prompt.cardGroups!.map(group => group.label)).toEqual(['警戒している誘発', '定義のある誘発', '名前で探す']);
  expect(prompt.cardGroups![0].candidates.map(row => row.konamiId)).toEqual([veiler, ash]);
  const other = prompt.cardGroups![1].candidates.map(row => row.konamiId);
  expect(other).toContain(impermanence);
  expect(other).not.toContain(ash);
  expect(prompt.search!('ヴェーラー')).toEqual([{ id: String(veiler), label: 'エフェクト・ヴェーラー', konamiId: veiler }]);
  const picked = answerMoveDraft(fork.draft, { kind: 'name', konamiId: ash });
  const effect = readMoveDraft(fork.editor.session, picked);
  if (effect.kind !== 'question') throw Error('Expected effect');
  expect(effect.preview.state.cards.filter(card => card.owner === 'opponent')).toHaveLength(1);
  expect(question(fork.editor, backMoveDraft(picked)).cardGroups).toBeDefined();
  expect(question(fork.editor, picked).candidates.map(row => row.id)).toContain('manual');
  expect(cancelMoveDraft(picked)).toBeNull();
  expect(JSON.stringify(editor.book)).toBe(before);
  const invalid = answerMoveDraft(fork.draft, { kind: 'name', konamiId: -1 });
  expect(commitBookDraft(fork.editor, invalid)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
});

it('negates Ratpier, preserves the author hand and deck, and keeps two Ash replies and a nested Impermanence', () => {
  const baseline = start();
  const baselineJson = JSON.stringify(baseline.book);
  let first = activateResponse(baseline, 'node:send', ash);
  const source = instance(first.session, rat);
  const before = first.session.actions.at(-1)!.before;
  expect(first.session.state.players.self).toEqual(before.players.self);
  expect(first.session.state.cards.filter(c => c.owner === 'self')).toEqual(before.cards.filter(c => c.owner === 'self'));
  const name = '灰流うらら（十二獣モルモラットの①の効果に）';
  expect(getBookBranchName(valueOf(getBookRevision(first.book, first.ref)))).toBe(name);
  first = checkLanding(playBook(playBook(first, resolution), resolution));
  expect(first.session.state.cards.find(card => card.instanceId === instance(first.session, ram))?.location.zone).toBe('deck');
  const firstNodes = first.session.nodes.map(row => row.executable);
  expect(firstNodes.slice(-4).map(row => [row.lifecycle.kind, row.actor])).toEqual([
    ['pass', 'opponent'], ['resolve', 'opponent'], ['resolve', 'self'], ['closeChain', 'self']]);
  let second = activateResponse(reopen(first, baseline.ref.id), 'node:send', ash);
  expect(second.ref.id).not.toBe(first.ref.id);
  second = playBook(second, { kind: 'activation', source }, { effect: reply.effectKey });
  expect(second.session.state.chain!.links.map(row => row.link.actor)).toEqual(['self', 'opponent', 'self']);
  second = checkLanding(playBook(playBook(playBook(second, resolution), resolution), resolution));
  expect(second.session.state.players.self.lifePoints).toBe(before.players.self.lifePoints - 500);
  const secondTip = second.session.nodes.at(-1)!.executable.id;
  const nested = activateResponse(second, secondTip, impermanence,
    q => q.kind === 'targets' ? select(source) : undefined);
  expect(valueOf(getBookRevision(nested.book, nested.ref)).parent).toEqual(second.ref);
  const trap = nested.session.state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === impermanence)!;
  expect(trap.location).toMatchObject({ zone: 'spellTrap', controller: 'opponent' });
  const cleared = checkLanding(playBook(nested, resolution));
  expect(cleared.session.state.cards.find(c => c.instanceId === trap.instanceId)?.location)
    .toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(reopen(cleared, first.ref.id).session.state).toEqual(first.session.state);
  expect(reopen(cleared, second.ref.id).session.state).toEqual(second.session.state);
  expect(reopen(cleared, baseline.ref.id).session.state).toEqual(baseline.session.state);
  const renamed = valueOf(renameBookBranch(cleared.book, second.ref.id, '別の応手'));
  const revision = valueOf(getBookRevision(JSON.parse(JSON.stringify(renamed)), second.ref));
  expect(revision.derivedName).toBe(name);
  expect(getBookBranchName(revision)).toBe('別の応手');
  expect(getBookBranchName(valueOf(getBookRevision(renamed, first.ref)))).toBe(name);
  expect(JSON.stringify(baseline.book)).toBe(baselineJson);
  const continued = playBook(reopen(cleared, first.ref.id), { kind: 'procedure', procedure: 'xyz' },
    { source: instance(first.session, wildbow), cards: { 'xyz-summon': source }, slot: 0 });
  checkLanding(continued);
});

it.each([[99001, 'first-response'], [99002, 'renamed-response']] as const)(
  'keeps dual-timing card %i at the selected window and excludes its open-only effect', (konamiId, effectKey) => {
    const cost = clause('cost-' + effectKey, { kind: 'move', selector: {
      zones: ['hand'], side: 'actor', relation: 'effectSource' }, reason: 'discard', cause: 'cost', to: 'graveyard' },
      { evidenceId: catalog.evidence[0].id });
    const response = definition([cost], { konamiId, effectKey, timing: { phases: ['main1'], opportunity: ['open', 'response'] },
      activationContract: { obligation: 'optional', requirement: { kind: 'none' },
        evidenceIds: [catalog.evidence[0].id] } });
    const card = { ...catalog.cards.find(c => c.konamiId === ash)!, konamiId, name: 'テスト用の誘発',
      effects: [response, definition([], { konamiId, effectKey: 'open-only' })] };
    const baseline = openFixtureBook(fixture, { ...catalog, cards: [...catalog.cards, card] });
    const editor = activateResponse(baseline, 'node:wildbow', konamiId, q => {
      if (q.kind !== 'effect') return;
      expect(q.candidates.map(row => row.effect?.effectKey)).toEqual([effectKey, undefined]);
      return select(q.candidates[0].id);
    });
    const node = editor.session.nodes.at(-1)!.executable;
    expect(node.lifecycle).toMatchObject({ kind: 'activate', respondsTo: { id: 'window:wildbow' },
      link: { effect: { konamiId, effectKey }, number: 1 } });
    expect(node.clauses[0].operations[0]).toMatchObject({ kind: 'move', reason: 'discard', cause: 'cost' });
    checkLanding(playBook(editor, resolution));
  });

it('refuses an invalid Impermanence target without publishing the staged branch', () => {
  const editor = start();
  const snapshot = JSON.stringify(editor.book);
  const point = valueOf(listBookResponsePoints(editor))[0];
  const fork = valueOf(startWindowForkDraft(editor, point, []));
  let draft = answerMoveDraft(fork.draft, { kind: 'name', konamiId: impermanence });
  const effects = question(fork.editor, draft);
  draft = answerMoveDraft(draft, select(effects.candidates.find(row => row.effect)!.id));
  const placement = question(fork.editor, draft);
  expect(placement.kind).toBe('slot');
  draft = answerMoveDraft(draft, select(placement.candidates[0].id));
  expect(question(fork.editor, draft).kind).toBe('targets');
  draft = answerMoveDraft(draft, select(instance(editor.session, ram)));
  expect(commitBookDraft(fork.editor, draft)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'selector-mismatch' } });
  expect(JSON.stringify(editor.book)).toBe(snapshot);
});

function checkManualResponse(baseline: BookEditor, konamiId: number, displayName: string,
  baseDefinition: typeof getBaseDefinition) {
  const cardInBook = baseline.session.state.cards.some(card => card.identity.kind === 'known' && card.identity.konamiId === konamiId);
  expect(cardInBook).toBe(false);
  expect(baseline.session.catalog.cards.some(card => card.konamiId === konamiId)).toBe(false);
  const child = activateResponse(baseline, 'node:wildbow', konamiId, q => {
    switch (q.kind) {
      case 'effect': return select('manual');
      case 'manualClause': return select(q.candidates.some(c => c.id === 'remove') ? 'finish' : 'move');
      case 'moveReason': return select('send');
      case 'moveCause': return select('cost');
      case 'operand': return select(q.source!.instanceId);
      case 'destination': return select('graveyard');
      case 'manualNotes': return notes;
    }
  }, undefined, baseDefinition);
  const activated = child.session.nodes.at(-1)!;
  expect(activated.historical.judgment.status).toBe('自動判定未対応');
  expect(activated.historical.labels).toContain('手動処理');
  expect(activated.executable).toMatchObject({ actor: 'opponent', lifecycle: { kind: 'activate',
    link: { effect: { kind: 'playerDescribed', konamiId } } } });
  const landed = checkLanding(playBook(child, resolution));
  expect(landed.session.nodes.at(-1)!.historical.labels).toContain('手動処理を含む');
  expect(landed.session.nodes.at(-1)!.historical.landing!.cards).toContainEqual(expect.objectContaining(
    { owner: 'opponent', location: { zone: 'graveyard', player: 'opponent' }, displayName }));
}

it('records the searched Veiler by manual processing outside both decks at a fixed non-link window', () => {
  checkManualResponse(start(), veiler, 'エフェクト・ヴェーラー', getBaseDefinition);
});

it('T132 keeps the live Part A manual branch available with Maxx C after defining Veiler', () => {
  const authored = valueOf(loadAuthoredCatalog());
  const konamiId = 9455;
  const name = '増殖するＧ';
  const database = createCardDb({ version: 1, generatedAt: 'test', cards: [
    { konamiId, kinds: ['monster'], name, monsterTypes: ['effect'] },
  ] });
  const baseline = openFixtureBook(fixture, authored, database.getCard);
  const points = valueOf(listWarnedResponsePoints(baseline.book, baseline.ref, [veiler, konamiId],
    authored, database.getCard));
  const point = points.find(row => row.nodeId === 'node:wildbow')!;
  expect(point.cards).toMatchObject([{ konamiId: veiler, kind: 'can' }, { konamiId, kind: 'manual-only' }]);
  checkManualResponse(baseline, konamiId, name, id =>
    assembleCatalog([id], database, { cards: [], evidence: [] }).catalog.cards[0]);
});

it('rejects comparing a response that pays its cost with the wrong introduced instance', () => {
  const first = activateResponse(start(), 'node:send', ash);
  const second = activateResponse(first, first.session.nodes.at(-1)!.executable.id, veiler, q => {
    if (q.kind === 'effect') return select('manual');
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied', notes: notes.notes,
      operations: [{ kind: 'move', card: q.source!, cause: 'cost', reason: 'send',
        to: { zone: 'graveyard', player: 'opponent' } }] };
  }, undefined, getBaseDefinition);
  const path = second.session.nodes.map(row => row.executable);
  const last = path.at(-1)!;
  const earlier = first.session.nodes.at(-1)!.executable.lifecycle;
  if (earlier.kind !== 'activate') throw Error('Missing Ash');
  const edited = { ...last, clauses: last.clauses.map(c => ({ ...c, operations: c.operations.map(op =>
    op.kind === 'move' ? { ...op, card: { ...op.card, instanceId: earlier.link.source.instanceId } } : op) })) };
  expect(() => compareRoute(second.session.opening, path, [...path.slice(0, -1), edited], deckCatalog))
    .toThrow('record at ' + last.id);
});
