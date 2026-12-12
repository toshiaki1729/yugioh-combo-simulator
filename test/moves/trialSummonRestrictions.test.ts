import { expect, it } from 'vitest';
import { applyNode, decodeCatalog } from '../../src/core';
import { BASELINE_BRANCH_ID, createRouteBook, openBookBranch, prepareActionEdit, publishActionEdit, startActionEdit, type RouteSession } from '../../src/moves';
import { catalog, pass } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { specify } from '../core/helpers/reducerBoards';
import { endTurn } from '../core/helpers/ruleScenes';
import { academy, beast, burnish, diactorus, graflare, medius } from '../fixtures/routes/artmageScenario';
import { activate, findCard, impermanence, maiden, nervedo, resolution } from '../fixtures/trials/trialBook';
import { expectDirectRefusal, expectDraftRefusal } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { at, clause, deck, definition, hand, select, withEffects } from './draftScene';
import { instance, play } from './routeChoices';
import { findCards, scene } from './scene';
import { activateResponse, playBook } from './windowForkScene';

const outsider = 90001, link = 90101;

function prepareSummonControl(authored = catalog) {
  const recruit = clause('recruit', { kind: 'summon', method: 'special',
    selector: { ...hand, attributes: { kinds: ['monster'] } } }, { phase: 'resolution' });
  const control = withEffects(scene(), definition([recruit], {
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'process', clauseKey: recruit.key } },
  })).catalog;
  const cards = control.cards.filter(card => [outsider, link].includes(card.konamiId))
    .map(card => ({ ...card, attributes: { ...card.attributes, archetypes: [] } }));
  const combined = { evidence: [...authored.evidence, ...control.evidence], cards: [...authored.cards, ...cards] };
  const openingHand = [medius, burnish, nervedo, academy, outsider];
  const entries = (ids: number[]) => ids.map(konamiId => ({ konamiId, copies: 1 }));
  const main = entries([...openingHand, beast, graflare]);
  const deck = { ...fullDeck, mainTotal: main.length,
    entries: { main, side: [], extra: entries([link, diactorus, maiden]) } };
  const { opening } = start(deck, specify(openingHand.map(konamiId => ({ kind: 'card', konamiId }))));
  const book = valueOf(createRouteBook(deck, opening, combined));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, combined, () => undefined));
}

function attemptLink(route: RouteSession, material: number) {
  return inspectAction(route, { kind: 'procedure', procedure: 'link' }, question => {
    if (question.kind === 'source') return select(instance(route, link));
    if (question.kind === 'materials') return select(instance(route, material));
    if (question.kind === 'slot') return select(question.candidates.find(row => row.slot?.zone === 'extraMonster')!.id);
  }).draft;
}

function nextMainPhase(route: RouteSession): RouteSession {
  const opponent = endTurn(route.state, route.catalog);
  const next = endTurn(opponent, route.catalog);
  return { ...route, state: { ...next, phase: 'main1' } };
}

it('T1-R01 no-add requires Medius to summon instead of failing the mandatory hand option', () => {
  checkMandatorySummon(prepareSummonControl());
});

it('T1-R01 no-add still requires the summon when its dependent shuffle repeats the option guard', () => {
  const guarded = structuredClone(catalog);
  const effect = guarded.cards.find(card => card.konamiId === medius)!.effects
    .find(row => row.effectKey === 'on-summon')!;
  const shuffle = effect.clauses.find(row => row.key === 'shuffle-after-summon')!;
  expect(shuffle.requiresApplied).toBe('summon');
  shuffle.whenOption = { choiceKey: 'destination', optionKey: 'summon' };
  checkMandatorySummon(prepareSummonControl(valueOf(decodeCatalog(guarded))));
});

function checkMandatorySummon(initial: ReturnType<typeof prepareSummonControl>) {
  const summoned = playBook(initial, { kind: 'procedure', procedure: 'normal' },
    { source: instance(initial.session, medius), slot: 0 });
  const { session } = summoned;
  const restriction = {
    id: 'restriction:no-add', player: 'self', startsAt: session.nodes.at(-1)!.executable.id,
    source: at(findCard(summoned, academy)),
    definition: { key: 'no-add', action: 'move', to: 'hand', forbidden: deck,
      starts: 'application', duration: 'endOfTurn' },
  } as const;
  const blocked = { ...summoned, session: { ...session, state: { ...session.state, restrictions: [restriction] } } };
  const active = activate(blocked, medius, 'on-summon', 'respond').session;
  expect(active.nodes.at(-1)!.historical.judgment.status).toBe('合法');
  expect(replayAction(blocked.session, active)).toEqual(active.state);
  const cards = { select: instance(active, beast) };
  const recruited = play(active, resolution, { cards, options: { destination: 'summon' }, slot: 1 });
  expect(findCards(recruited, beast, 'monster')).toHaveLength(1);
  expect(recruited.nodes.at(-2)!.executable.clauses).toContainEqual(expect.objectContaining({
    clauseKey: 'shuffle-after-summon', status: 'applied', operations: [expect.objectContaining({ kind: 'shuffle' })],
  }));
  expect(replayAction(active, recruited)).toEqual(recruited.state);

  const unrestricted = { ...active, state: { ...active.state, restrictions: [] } };
  const added = play(unrestricted, resolution, { cards, options: { destination: 'hand' } });
  expect(findCards(added, beast, 'hand')).toHaveLength(1);
  expect(replayAction(unrestricted, added)).toEqual(added.state);
  const [passNode, add] = added.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, passNode, active.catalog));
  expectDirectRefusal({ ...active, state }, add, 'restriction-violated');

  // 発動後に特殊召喚も禁止されたときだけ、どちらも行わず解決できる。
  const noSummon = { ...restriction, id: 'restriction:no-summon',
    startsAt: active.nodes.at(-1)!.executable.id,
    definition: { key: 'no-summon', action: 'summon', methods: ['special'], forbidden: deck,
      starts: 'application', duration: 'endOfTurn' } } as const;
  const neither = { ...active, state: { ...active.state, restrictions: [restriction, noSummon] } };
  const prevented = play(neither, resolution, { cards, options: { destination: 'hand' } });
  expect(findCards(prevented, beast, 'deck')).toHaveLength(1);
  expect(replayAction(neither, prevented)).toEqual(prevented.state);
  const failed = prevented.nodes.at(-2)!.executable;
  expect(failed.clauses).toContainEqual(expect.objectContaining({ clauseKey: 'add',
    status: 'failed', code: 'addition-prohibited', operations: [] }));
  expectDirectRefusal({ ...active, state }, failed, 'restriction-violated');
  const handOption = inspectAction(active, resolution, question => {
    if (question.kind === 'cards') return select(cards.select);
    if (question.kind === 'option') return select('hand');
  });
  expectDraftRefusal(active, handOption.draft, 'restriction-violated');
}

it('T1-R01 admits Maiden, blocks Link until the Beast leaves or is negated, then restores the limit at expiry', () => {
  const initial = prepareSummonControl();
  const card = (id: number) => instance(initial.session, id);
  const summoned = playBook(initial, { kind: 'procedure', procedure: 'normal' }, { source: card(medius), slot: 0 });
  const active = activate(summoned, medius, 'on-summon', 'respond');
  const locked = playBook(active, resolution, {
    options: { destination: 'summon' }, cards: { select: card(beast) }, slot: 1,
  });
  expect(replayAction(active.session, locked.session)).toEqual(locked.session.state);
  const restriction = locked.session.state.restrictions[0];
  expect(restriction).toMatchObject({ source: { instanceId: card(beast), location: findCard(locked, beast).location },
    definition: { duration: 'whileFaceUp', starts: 'fieldEntry' } });
  const procedure = inspectAction(locked.session, { kind: 'specialProcedure' }, question => {
    switch (question.kind) {
      case 'source': return select(card(maiden));
      case 'operand': return select(card(burnish));
      case 'cards': return select(card(nervedo));
      case 'slot': return select('monster/self/2');
      case 'position': return select('attack');
    }
  });
  const admitted = confirm(locked.session, procedure.draft);
  expect(replayAction(locked.session, admitted)).toEqual(admitted.state);
  expect(admitted.nodes.at(-1)!.historical.judgment.status).toBe('合法');
  expect(admitted.nodes.at(-1)!.historical.judgment.checkedStates).toContainEqual({
    kind: 'restriction', id: restriction.id, startsAt: restriction.startsAt,
  });
  expect(findCards(admitted, maiden, 'monster')).toHaveLength(1);

  const reply = activateResponse(locked, locked.session.nodes.at(-1)!.executable.id, impermanence,
    question => question.kind === 'targets' ? select(card(beast)) : undefined);
  const negated = playBook(reply, resolution).session;
  expect(negated.state.negatedEffects).toMatchObject([{ occurrence: { instanceId: card(beast) } }]);
  const fuse = activate(locked, beast, 'fusion-summon');
  const gone = playBook(fuse, resolution, { options: { recipe: 'artmage-pair' }, slot: 0,
    cards: { 'cards/artmage-pair': [card(beast), card(medius)], 'operand/artmage-pair': card(diactorus) } });
  expect(findCard(gone, beast).location.zone).toBe('graveyard');
  const afterNegation = confirm(negated, attemptLink(negated, medius));
  expect(afterNegation.nodes.at(-1)!.historical.judgment.checkedStates).toMatchObject([
    { kind: 'negation', occurrenceId: negated.state.negatedEffects[0].occurrence.occurrenceId },
  ]);
  const afterDeparture = confirm(gone.session, attemptLink(gone.session, diactorus));
  for (const [before, after] of [[negated, afterNegation], [gone.session, afterDeparture]]) {
    expect(findCards(after, link, 'extraMonster')).toHaveLength(1);
    expect(replayAction(before, after)).toEqual(after.state);
  }
  for (const route of [locked.session, nextMainPhase(negated)]) {
    expectDraftRefusal(route, attemptLink(route, medius), 'restriction-violated');
    const state = route.state.window ? pass(route.state) : route.state;
    expectDirectRefusal({ ...route, state }, { ...afterNegation.nodes.at(-1)!.executable,
      parentId: state.history!.at(-1)!.nodeId }, 'restriction-violated');
  }
});

it('T1-S11 exempts Artmage, Medius and the Extra Deck and blocks other Special Summons until turn end', () => {
  const initial = prepareSummonControl();
  const card = (id: number) => instance(initial.session, id);
  const activated = playBook(initial, { kind: 'activation', source: card(academy) },
    { effect: 'activate-field-spell', cards: { 'check-face-up-activation': card(academy) } });
  const field = playBook(activated, resolution);
  const declared = playBook(field, { kind: 'activation', source: card(academy) },
    { effect: 'declare-and-search', name: graflare, cards: { discard: card(burnish) } });
  const search = { cards: { 'check-academy-source': card(academy), search: card(graflare) } };
  const added = playBook(declared, resolution, search);
  const locked = added.session;
  expect(replayAction(declared.session, locked)).toEqual(locked.state);
  expect(locked.state.restrictions).toMatchObject([{
    source: { instanceId: card(academy) }, definition: { starts: 'application', duration: 'endOfTurn' },
  }]);
  const editor = playBook(added, { kind: 'procedure', procedure: 'normal' }, { source: card(outsider), slot: 0 });
  const normal = editor.session;
  const edit = valueOf(startActionEdit(editor, declared.session.actions.length, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, resolution, search)));
  const book = valueOf(publishActionEdit(editor.book, preview));
  const corrected = valueOf(openBookBranch(book, editor.ref.id, normal.catalog, normal.getCard)).session;
  expect(corrected.state.restrictions[0].startsAt).not.toBe(normal.state.restrictions[0].startsAt);
  for (const route of [normal, corrected]) {
    const { id, startsAt } = route.state.restrictions[0];
    expect(route.nodes.at(-1)!.historical.judgment.checkedStates).toEqual([{ kind: 'restriction', id, startsAt }]);
  }
  const fromExtra = confirm(normal, attemptLink(normal, outsider));
  expect(replayAction(locked, fromExtra)).toEqual(fromExtra.state);
  expect(findCards(fromExtra, link, 'extraMonster')).toHaveLength(1);
  const request = { kind: 'activation', source: card(outsider) } as const;
  const active = play(locked, request, { effect: 'ability' });
  const expired = nextMainPhase(locked);
  expect(expired.state.restrictions).toEqual([]);
  const later = play(expired, request, { effect: 'ability' });
  for (const [route, cid] of [[active, medius], [active, graflare], [later, outsider]] as const) {
    const result = play(route, resolution, { slot: 0, cards: { recruit: card(cid) } });
    expect(findCards(result, cid, 'monster')).toHaveLength(1);
    expect(replayAction(route, result)).toEqual(result.state);
  }
  const blocked = inspectAction(active, resolution, question => {
    if (question.kind === 'operand') return select(card(outsider));
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
  });
  expectDraftRefusal(active, blocked.draft, 'restriction-violated');
  const valid = play(active, resolution, { slot: 0, cards: { recruit: card(medius) } });
  const [passNode, resolve] = valid.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, passNode, active.catalog));
  const wrong = { ...resolve, clauses: resolve.clauses.map(row => ({ ...row,
    operations: row.operations.map(operation => operation.kind === 'summon' ? { ...operation,
      card: { ...operation.card, instanceId: card(outsider) } } : operation) })) };
  expect(applyNode({ ...state, restrictions: [] }, wrong, active.catalog).ok).toBe(true);
  expectDirectRefusal({ ...active, state }, wrong, 'restriction-violated');
});
