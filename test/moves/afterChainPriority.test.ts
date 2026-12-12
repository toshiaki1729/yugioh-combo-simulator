import { expect, it } from 'vitest';
import { applyNode, createInitialState, queryResponseEligibility } from '../../src/core';
import { commitBookDraft, listBookResponsePoints, openBookBranch, readMoveDraft,
  startWindowForkDraft, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { graflare, medius } from '../fixtures/routes/artmageScenario';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { prepareSearch, resolveSearch } from '../fixtures/trials/afterChain';
import { ash, droll, findCard, impermanence, nervedo, ordinary, prohibiting, resolution,
  terminus, vidrium } from '../fixtures/trials/trialBook';
import { fixtureCatalog } from './bookMedius';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { checkClosedWindow, checkTrialResponse } from './trialResponses';
import { activateResponse, openFixtureBook, playBook } from './windowForkScene';

function checkReplay(editor: BookEditor) {
  const { session: { opening, nodes, state, catalog, getCard } } = editor;
  let board = createInitialState(opening);
  for (const { executable } of nodes) {
    const direct = applyNode(board, executable, catalog, 'commit');
    if (executable.lifecycle.kind === 'activate' || executable.lifecycle.kind === 'resolve') {
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
    const replay = valueOf(applyNode(board, executable, catalog, 'replay'));
    board = valueOf(direct);
    expect(replay).toEqual(board);
    if (executable.lifecycle.kind === 'resolve' && board.chainEvents?.some(event =>
      event.from.zone === 'deck' && event.to.zone === 'hand')) {
      expect(board.window).toBeNull();
      expect(board.windowEvents).toBeUndefined();
    }
  }
  expect(board).toEqual(state);
  const restored = valueOf(openBookBranch(JSON.parse(JSON.stringify(editor.book)),
    editor.ref.id, catalog, getCard));
  expect(restored.session.state).toEqual(state);
}

function checkYield(original: BookEditor, reply: BookEditor) {
  const { actions, nodes, catalog } = reply.session;
  const { before } = actions.at(-1)!;
  const node = nodes.at(-1)!.executable;
  const link = node.lifecycle;
  if (link.kind !== 'activate' || link.respondsTo?.kind !== 'afterChain') throw Error('Expected reply');
  const prior = structuredClone(before);
  expect(link.respondsTo.turnPlayerYielded).toBe(true);
  const window = { ...link.respondsTo, turnPlayerYielded: false };
  const code = 'response-priority-required';
  const effect = link.link.effect;
  expect(queryResponseEligibility(before, link.respondsTo, effect, catalog, { player: 'opponent' }))
    .toMatchObject({ kind: 'can', facts: { firstPlayer: 'self', turnPlayerYielded: true } });
  expect(queryResponseEligibility(before, window, effect, catalog, { player: 'opponent' }))
    .toMatchObject({ kind: 'cannot', code });
  const point = valueOf(listBookResponsePoints(original)).find(row => row.windowId === window.id)!;
  const fork = valueOf(startWindowForkDraft(original, point, [effect.konamiId]));
  const held = { ...before, window };
  const session = { ...fork.editor.session, state: held };
  const refusal = { kind: 'refusal', diagnostic: { code }, preview: { operations: [] } };
  expect(readMoveDraft(session, fork.draft)).toMatchObject(refusal);
  expect(commitBookDraft({ ...fork.editor, session }, fork.draft)).toMatchObject(refusal);
  expect(queryResponseEligibility(held, link.respondsTo, effect, catalog, { player: 'opponent' }))
    .toMatchObject({ kind: 'cannot', code });
  const premature = { ...node, lifecycle: { ...link, respondsTo: window } };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(before, premature, catalog, intent)).toMatchObject({ ok: false, diagnostic: { code } });
    expect(applyNode(held, node, catalog, intent)).toMatchObject({ ok: false, diagnostic: { code } });
    expect(valueOf(applyNode(before, node, catalog, intent))).toEqual(reply.session.state);
  }
  expect(held).toEqual({ ...prior, window });
  expect(before).toEqual(prior);
}

function checkQuickPlay(search: BookEditor, control: typeof ordinary | typeof prohibiting,
  isProhibiting: boolean) {
  const source = instance(search.session, control);
  const first = playBook(search, { kind: 'activation', source },
    { effect: 'quick-play', slot: 0, timing: 'respond' });
  const { nodes, state } = first.session;
  expect(nodes.slice(search.session.nodes.length)).toMatchObject([{ executable: {
    lifecycle: { kind: 'activate', respondsTo: search.session.state.window,
      link: { actor: 'self', number: 1, effect: { konamiId: control } } } } }]);
  expect(state.windowEvents).toEqual(search.session.state.windowEvents);
  expect(findCard(first, control).location.zone).toBe('spellTrap');
  expect(valueOf(listBookResponsePoints(first)).at(-1)?.firstPlayer).toBe('opponent');
  if (isProhibiting) checkTrialResponse(first, nodes.at(-1)!.executable.id, droll, 'N', 'monster-response-forbidden');
  else {
    const id = nodes.at(-1)!.executable.id;
    checkTrialResponse(first, id, droll, 'Y');
    const reply = activateResponse(first, id, droll);
    expect(reply.session.state.chain?.links[1].link).toMatchObject({ number: 2, actor: 'opponent' });
    const resolved = playBook(reply, resolution);
    checkClosedWindow(resolved, resolved.session.actions.length - 1, [ash, droll]);
    checkReplay(resolved);
  }
  const closed = playBook(first, resolution);
  expect(findCard(closed, control).location.zone).toBe('graveyard');
  expect(closed.session.state.windowEvents?.some(event => event.to.zone === 'hand')).toBeFalsy();
  checkTrialResponse(closed, closed.session.nodes.at(-1)!.executable.id, droll, 'N', 'activation-condition-unmet');
  checkReplay(closed);
}

it('[B20.InitialPriority][V85.Query.InitialPriority] T2-R01–03 gives the author first choice after a search and checks the response to their link', () => {
  for (const control of [ordinary, prohibiting] as const) {
    const active = prepareSearch(control);
    for (const target of [medius, vidrium]) {
      const search = resolveSearch(active, target);
      const { state, nodes } = search.session;
      const id = nodes.at(-1)!.executable.id;
      expect(state.window).toMatchObject({ kind: 'afterChain' });
      expect(valueOf(listBookResponsePoints(search))).toMatchObject([
        { nodeId: active.session.nodes[0].executable.id }, { nodeId: id, firstPlayer: 'self' },
      ]);
      const movement = { actor: 'self', chainId: active.session.state.chain!.id,
        from: { zone: 'deck', player: 'self' } };
      const fromDeck = state.windowEvents!.filter(event => event.from.zone === 'deck');
      expect(fromDeck).toMatchObject([
        { ...movement, method: 'send', instanceId: instance(search.session, nervedo),
          to: { zone: 'graveyard', player: 'self' } },
        { ...movement, method: 'addToHand', instanceId: instance(search.session, target),
          to: { zone: 'hand', player: 'self' } },
      ]);
      expect(fromDeck[0].group).not.toBe(fromDeck[1].group);
      checkTrialResponse(search, id, droll, 'Y');
      const reply = activateResponse(search, id, droll);
      checkYield(search, reply);
      expect(reply.session.state.chain?.links).toMatchObject([{ link: { number: 1, actor: 'opponent' } }]);
      checkReplay(reply);
      if (target === medius) checkQuickPlay(search, control, control === prohibiting);
    }
  }

  const baseline = openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);
  const burnish = valueOf(listBookResponsePoints(baseline)).find(point =>
    point.windowId === 'window:after-chain:burnish')!;
  expect(burnish.firstPlayer).toBe('self');
  const target = instance(baseline.session, graflare);
  const trap = activateResponse(baseline, burnish.nodeId, impermanence, prompt => {
    if (prompt.kind === 'targets') return select(target);
  });
  checkYield(baseline, trap);
  expect(trap.session.nodes.at(-1)!.executable.clauses.flatMap(clause => clause.choices))
    .toContainEqual(expect.objectContaining({ kind: 'targets', cards: [target] }));
}, 15000);

it('T2-R04, W17, W45 never open an add response on announcement, while resolving, or after a skipped or negated search', () => {
  const active = prepareSearch(ordinary);
  const id = active.session.nodes[0].executable.id;
  checkTrialResponse(active, id, droll, 'N', 'activation-condition-unmet');
  checkTrialResponse(active, id, ash, 'Y');
  const reply = activateResponse(active, id, ash);
  const negated = playBook(reply, resolution);
  checkClosedWindow(negated, negated.session.actions.length - 1, [ash, droll]);
  const closed = playBook(negated, resolution);
  const skipped = resolveSearch(active);
  expect(findCard(closed, nervedo).location.zone).toBe('deck');
  for (const result of [skipped, closed]) {
    expect(findCard(result, terminus).location.zone).toBe('graveyard');
    expect(result.session.state.windowEvents?.some(event => event.to.zone === 'hand')).toBeFalsy();
    checkTrialResponse(result, result.session.nodes.at(-1)!.executable.id, droll, 'N', 'activation-condition-unmet');
    checkReplay(result);
  }
});

it('T2-S36–37, S40–41, W39, R05 follows the prohibition data when the control IDs are swapped, then expires the event', () => {
  checkQuickPlay(resolveSearch(prepareSearch(prohibiting, false), medius), prohibiting, false);
  checkQuickPlay(resolveSearch(prepareSearch(ordinary, true), medius), ordinary, true);
});
