import { expect } from 'vitest';
import { applyNode, queryResponseEligibility } from '../../src/core';
import { commitBookDraft, listBookResponsePoints, listWarnedResponsePoints,
  startWindowForkDraft, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { endTurn } from '../core/helpers/ruleScenes';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { resolveSearch } from '../fixtures/trials/afterChain';
import { activateTerminus, applyNoAdd, chooseDraw, placeAcademy, searchAcademy } from '../fixtures/trials/terminus';
import { ash, droll, findCard, openTrial, resolution, terminus } from '../fixtures/trials/trialBook';
import { expectDirectRefusal, expectDraftRefusal } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { commitDraft } from './windowForkScene';

export function checkOptionalAddition() {
  // 試行とは逆に先に学都で手札に加え、同じ禁止が掛かった後で任意のサーチを処理する。
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const searched = searchAcademy(placeAcademy(start));
  const blocked = applyNoAdd(searched);
  const free = { ...blocked, session: { ...blocked.session, state: {
    ...blocked.session.state, restrictions: searched.session.state.restrictions,
  } } };
  function run(editor: BookEditor, added?: number) {
    const active = activateTerminus(editor);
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
    { clauseKey: 'reveal', status: 'skipped', operations: [] },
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

export function checkNoAddControl(field: BookEditor, active: BookEditor, landed: BookEditor) {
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

  const resolved = landed.session.nodes.at(-2)!;
  expect(resolved.historical.judgment.checkedStates).toContainEqual(checked);
  expect(resolved.executable.clauses.find(row => row.clauseKey === 'draw'))
    .toMatchObject({ status: 'skipped', code: 'addition-prohibited', operations: [] });
  expect(replayAction(field.session, landed.session)).toEqual(landed.session.state);
  expect(landed.session.nodes.at(-1)!.historical.landing!.restrictions).toEqual([
    ...state.restrictions, expect.objectContaining({ player: 'opponent',
      definition: expect.objectContaining({ action: 'activate', appliesTo: 'target' }) }),
  ]);

  // 同じリンクで制約がなければ通るドローを、制約下の下書きと直接の記録でも試す。
  const unrestricted = { ...active, session: { ...active.session,
    state: { ...active.session.state, restrictions: [] } } };
  const draw = chooseDraw(unrestricted);
  const drawn = commitDraft(unrestricted, draw.draft);
  expect(findCard(drawn, litera).location.zone).toBe('hand');
  expect(replayAction(unrestricted.session, drawn.session)).toEqual(drawn.session.state);
  expectDraftRefusal(active.session, draw.draft, 'draft-answer-invalid');
  const [passNode, attempted] = drawn.session.nodes.slice(active.session.nodes.length)
    .map(row => row.executable);
  const resolving = valueOf(applyNode(active.session.state, passNode, catalog));
  expectDirectRefusal({ ...active.session, state: resolving }, attempted, 'restriction-violated');
}
