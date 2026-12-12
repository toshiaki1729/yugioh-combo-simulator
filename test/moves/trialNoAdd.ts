import { expect } from 'vitest';
import { applyNode, decodeCatalog, queryResponseEligibility } from '../../src/core';
import { commitBookDraft, listBookResponsePoints, listWarnedResponsePoints, openBookBranch,
  startWindowForkDraft, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { endTurn } from '../core/helpers/ruleScenes';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { responder, resolveSearch, search } from '../fixtures/trials/afterChain';
import { placeAcademy, searchAcademy } from '../fixtures/trials/terminus';
import { activate, ash, droll, findCard, openTrial, resolution, terminus } from '../fixtures/trials/trialBook';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { inspectAction } from './chainScene';
import { clause, deck, select, withEffects } from './draftScene';
import { instance } from './routeChoices';
import { activateResponse, checkLanding, playBook } from './windowForkScene';

// T133 の定義が入るまで、T130 の誘発条件とコストに両者の制約を付ける。
const sides = ['actor', 'other'] as const;
const noAdd = { ...responder, revision: 'no-add', clauses: [...responder.clauses,
  ...sides.map(affectedSide => {
    const key = 'no-add-' + affectedSide;
    return clause(key, { kind: 'restrict', restriction: {
      action: 'move', to: 'hand', key, affectedSide, forbidden: deck,
      starts: 'application', duration: 'endOfTurn',
    } }, { phase: 'resolution' });
  }),
] };

function applyNoAdd(searched: BookEditor) {
  const { session } = searched;
  const effects = session.catalog.cards.flatMap(card => card.effects);
  const synthetic = withEffects(session, ...effects, noAdd);
  const catalog = valueOf(decodeCatalog(JSON.parse(JSON.stringify(synthetic.catalog))));
  const prepared = valueOf(openBookBranch(searched.book, searched.ref.id, catalog, session.getCard));
  const active = activateResponse(prepared, session.nodes.at(-1)!.executable.id, droll);
  const ended = playBook(active, resolution);
  const applied = ended.session.nodes.at(-2)!;
  expect(applied.historical.judgment.status).toBe('合法');
  const { state } = ended.session;
  const restrictions = state.restrictions.slice(session.state.restrictions.length);
  expect(restrictions.map(rule => rule.player)).toEqual(['opponent', 'self']);
  const source = active.session.state.chain!.links[0].link.source;
  for (const rule of restrictions) {
    expect(rule).toMatchObject({ startsAt: applied.executable.id, source,
      definition: { action: 'move', to: 'hand', forbidden: deck, duration: 'endOfTurn' } });
  }
  for (const intent of ['commit', 'replay'] as const) {
    expect(replayAction(prepared.session, ended.session, intent)).toEqual(state);
  }
  return ended;
}

export function checkOptionalAddition() {
  // 試行とは逆に先に学都で手札に加え、同じ禁止が掛かった後で任意のサーチを処理する。
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const effects = start.session.catalog.cards.flatMap(card => card.effects);
  const session = withEffects(start.session, ...effects, search);
  const searched = searchAcademy(placeAcademy({ ...start, session }));
  const blocked = applyNoAdd(searched);
  const free = { ...blocked, session: { ...blocked.session, state: {
    ...blocked.session.state, restrictions: searched.session.state.restrictions,
  } } };
  function run(editor: BookEditor, added?: number) {
    const active = playBook(editor, { kind: 'activation', source: instance(session, terminus) },
      { effect: search.effectKey, slot: 0 });
    expect(active.session.nodes.at(-1)!.historical.judgment.status).toBe('合法');
    const ended = resolveSearch(active, added);
    for (const intent of ['commit', 'replay'] as const) {
      expect(replayAction(editor.session, ended.session, intent)).toEqual(ended.session.state);
    }
    const [pass, resolved] = ended.session.nodes.slice(active.session.nodes.length).map(row => row.executable);
    const state = valueOf(applyNode(active.session.state, pass, active.session.catalog));
    return { state, resolved };
  }
  const allowed = run(free, medius);
  const denied = run(blocked);
  expect(denied.resolved.clauses).toMatchObject([
    { clauseKey: 'send', status: 'applied' },
    { clauseKey: 'search', status: 'skipped', code: 'addition-prohibited', operations: [] },
    { clauseKey: 'show', status: 'skipped', operations: [] },
    { clauseKey: 'shuffle', status: 'applied' },
  ]);
  const before = structuredClone(denied.state);
  expect(applyNode(denied.state, allowed.resolved, blocked.session.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'restriction-violated' },
  });
  expect(denied.state).toEqual(before);
}

function checkAbsentResponses(field: BookEditor, allowed: BookEditor) {
  const { session: { state, catalog, getCard }, ref, book } = field;
  const cards = [ash, droll];
  const points = valueOf(listBookResponsePoints(field));
  const warned = valueOf(listWarnedResponsePoints(book, ref, cards, catalog, getCard));
  const next = allowed.session.nodes.slice(field.session.nodes.length);
  const openers = next.map(row => row.executable).filter(node => 'opens' in node.lifecycle);
  expect(openers.map(node => node.lifecycle.kind)).toEqual(['activate', 'closeChain']);
  for (const node of openers) {
    if (!('opens' in node.lifecycle)) throw Error('Expected window');
    const window = node.lifecycle.opens;
    const point = { ...points.at(-1)!, nodeId: node.id, windowId: window.id };
    for (const list of [points, warned]) expect(list.some(row => row.nodeId === node.id)).toBe(false);
    for (const ids of [cards, []]) expect(startWindowForkDraft(field, point, ids).ok).toBe(false);
    for (const cid of cards) {
      const effect = catalog.cards.find(card => card.konamiId === cid)!.effects[0];
      expect(queryResponseEligibility(state, window, effect, catalog, { player: 'opponent' }))
        .toMatchObject({ kind: 'cannot', code: 'window-mismatch' });
      const opportunity = cid === ash ? allowed.session.actions.at(-1)!.before : allowed.session.state;
      const reply = respond(opportunity, effect, catalog);
      if (!reply.ok || reply.executable.lifecycle.kind !== 'activate') throw Error('Expected legal response');
      const illegal = { ...reply.executable, parentId: state.history!.at(-1)!.nodeId,
        lifecycle: { ...reply.executable.lifecycle, respondsTo: window } };
      expect(applyNode(state, illegal, catalog)).toMatchObject({ ok: false,
        diagnostic: { code: 'window-mismatch' } });
    }
  }
}

export function checkNoAddControl(searched: BookEditor, target: number) {
  const answered = applyNoAdd(searched);
  expect(findCard(answered, target).location.zone).toBe('hand');
  const field = placeAcademy(answered);
  const { session } = field;
  const { state, catalog } = session;
  const before = structuredClone(state);
  const request = { kind: 'activation', source: instance(session, academy) } as const;
  const draft = inspectAction(session, request, question => {
    if (question.kind === 'effect') return select(question.candidates.find(row =>
      row.effect?.effectKey === 'declare-and-search')!.id);
  });
  expect(draft.questions.map(question => question.kind)).toEqual(['effect']);
  const diagnostic = { code: 'activation-applicability-unmet' };
  const refusal = { kind: 'refusal', diagnostic, preview: { operations: [] } };
  expect(draft.read).toMatchObject(refusal);
  expect(commitBookDraft(field, draft.draft)).toMatchObject(refusal);
  expect(commitBookDraft(field, { request: resolution, answers: [] }))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-link-missing' } });
  // 禁止だけを外した同じ盤面で、支払い・宣言まで済んだ合法な手順を得る。
  const free = { ...session, state: { ...state, restrictions: [] } };
  const allowed = searchAcademy({ ...field, session: free });
  expect(replayAction(free, allowed.session)).toEqual(allowed.session.state);
  const [pass, activation, , resolve] = allowed.session.nodes.slice(session.nodes.length)
    .map(row => row.executable);
  expect(pass.lifecycle.kind).toBe('pass');
  const passed = valueOf(applyNode(state, pass, catalog));
  const snapshot = structuredClone(passed);
  const { id, startsAt } = state.restrictions.find(rule => rule.player === 'self')!;
  const checked = { kind: 'restriction', id, startsAt };
  expect(applyNode(passed, activation, catalog)).toMatchObject({ ok: false, diagnostic,
    judgment: { checkedStates: [checked] } });
  expect(applyNode(passed, { ...resolve, parentId: pass.id }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'resolution-order-invalid' } });
  expect(passed).toEqual(snapshot);
  checkAbsentResponses(field, allowed);
  expect(state).toEqual(before);
  expect(state.chain).toBeNull();
  expect(findCard(field, maecenas).location.zone).toBe('hand');
  expect(findCard(field, graflare).location.zone).toBe('deck');
  expect(endTurn(state, catalog).restrictions).toEqual([]);

  const active = activate(field, fineMelt, 'summon-and-draw');
  const summoned = playBook(active, resolution, { slot: 0 });
  expect(summoned.session.nodes.at(-2)!.historical.judgment.checkedStates).toContainEqual(checked);
  expect(summoned.session.nodes.at(-2)!.executable.clauses.find(row => row.clauseKey === 'draw'))
    .toMatchObject({ status: 'skipped', code: 'addition-prohibited', operations: [] });
  expect(findCard(summoned, fineMelt).location.zone).toBe('monster');
  expect(findCard(summoned, litera).location.zone).toBe('deck');
  expect(replayAction(field.session, summoned.session)).toEqual(summoned.session.state);
  const landed = checkLanding(summoned);
  expect(landed.session.nodes.at(-1)!.historical.landing!.restrictions).toEqual([
    ...state.restrictions, expect.objectContaining({ player: 'opponent',
      definition: expect.objectContaining({ action: 'activate', appliesTo: 'target' }) }),
  ]);
}
