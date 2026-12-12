import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { startRouteSession, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { faceUpExtra, graveyard, hand, specify } from '../core/helpers/reducerBoards';
import { academy, fineMelt, graflare, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { findCard, nervedo, ogre, openTrial, resolution, terminus, vidrium } from '../fixtures/trials/trialBook';
import { activatePendulum, activateScale, summonNervedo } from '../fixtures/trials/vidrium';
import { activationDraft, expectDirectRefusal, expectDraftRefusal, prepareCard }
  from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { activateResponse, playBook } from './windowForkScene';

const nerva = 21444;

// 「その他」が送れる可能性を残さず、エクストラデッキの 1 枚だけで発動の可否を分ける。
function prepareTerminus() {
  const openingHand = [terminus, terminus, academy, maecenas, fineMelt];
  const { catalog, getCard } = openTrial([terminus, academy, maecenas, fineMelt, medius], []).session;
  const main = [terminus, academy, maecenas, fineMelt, medius, graflare]
    .map(konamiId => ({ konamiId, copies: konamiId === terminus ? 2 : 1 }));
  const deck = { ...fullDeck, mainTotal: 7, entries: { main, extra: [{ konamiId: nerva, copies: 1 }], side: [] } };
  const { opening } = start(deck, specify(openingHand.map(konamiId => ({ kind: 'card', konamiId }))));
  return valueOf(startRouteSession(deck, opening, catalog, getCard));
}

function resolveTerminus(active: RouteSession, target?: number) {
  return inspectAction(active, resolution, question => {
    if (question.kind === 'clauseStatus' && question.clauseKey === 'search' && !target) return select('skip');
    if (question.kind === 'cards' && question.clauseKey === 'send') return select(instance(active, nerva));
    if (question.kind === 'cards' && target) return select(instance(active, target));
  }).draft;
}

it('T128 Terminus needs a sendable monster before placement and allows an Extra Deck send without adding', () => {
  const route = prepareTerminus();
  const source = instance(route, terminus);
  const active = confirm(route, activationDraft(route, source));
  expect(replayAction(route, active)).toEqual(active.state);
  expect(active.nodes[0].historical.judgment.status).toBe('合法');
  const noSend = prepareCard(route, instance(route, nerva), graveyard);
  const denied = inspectAction(noSend, { kind: 'activation', source });
  expect(denied.questions.map(row => row.kind)).toEqual(['effect']);
  expect(denied.read).toMatchObject({ kind: 'refusal', preview: { operations: [] } });
  expectDraftRefusal(noSend, denied.draft, 'activation-applicability-unmet');
  expectDirectRefusal(noSend, active.nodes[0].executable, 'activation-applicability-unmet');
  expect(noSend.state.cards.find(row => row.instanceId === source)?.location).toEqual(hand);

  const done = confirm(active, resolveTerminus(active));
  expect(replayAction(active, done)).toEqual(done.state);
  expect(done.state.cards.find(row => row.instanceId === instance(route, nerva))?.location).toEqual(graveyard);
  expect(done.state.cards.find(row => row.instanceId === source)?.location).toEqual(graveyard);
  expect(done.state.restrictions).toEqual([]);
  expect(done.nodes.at(-2)!.executable.clauses.flatMap(row => row.operations.map(operation => operation.kind)))
    .toEqual(['move']);
});

it('T128 Terminus adds a DARK Fairy after an Extra Deck send, refuses a LIGHT Dragon and a second copy', () => {
  const route = prepareTerminus();
  const active = confirm(route, activationDraft(route, instance(route, terminus)));
  const done = confirm(active, resolveTerminus(active, medius));
  expect(replayAction(active, done)).toEqual(done.state);
  expect(done.state.cards.find(row => row.instanceId === instance(route, medius))?.location).toEqual(hand);
  const [pass, resolved] = done.nodes.slice(active.nodes.length).map(row => row.executable);
  const passed = valueOf(applyNode(active.state, pass, active.catalog));
  expect(resolved.clauses.flatMap(row => row.operations.map(operation => operation.kind)))
    .toEqual(['move', 'move', 'reveal', 'shuffle']);
  const skipped = confirm(active, resolveTerminus(active)).nodes.at(-2)!.executable;
  for (const [original, other] of [[resolved, skipped], [skipped, resolved]]) {
    const clauses = original.clauses.map(row => row.clauseKey === 'shuffle'
      ? other.clauses.find(step => step.clauseKey === 'shuffle')! : row);
    expectDirectRefusal({ ...active, state: passed }, { ...original, clauses }, 'clause-outcome-invalid');
  }
  const selected = instance(active, medius), invalid = instance(active, graflare);
  const wrong = JSON.parse(JSON.stringify(resolved, (_key, value) => value === selected ? invalid : value));
  expectDirectRefusal({ ...active, state: passed }, wrong, 'selector-mismatch');
  expectDraftRefusal(active, resolveTerminus(active, graflare), 'selector-mismatch');

  const copy = instance(done, terminus, 2);
  const ready = prepareCard(done, instance(route, nerva), { zone: 'extra', face: 'down', player: 'self' });
  const free = { ...ready, state: { ...ready.state, usages: [] } };
  const draft = activationDraft(free, copy, 'self', question =>
    question.kind === 'windowTiming' ? select('pass') : undefined);
  const allowed = confirm(free, draft);
  expect(replayAction(free, allowed)).toEqual(allowed.state);
  const [yieldWindow, again] = allowed.nodes.slice(free.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(ready.state, yieldWindow, ready.catalog));
  expectDirectRefusal({ ...ready, state }, again, 'usage-limit-reached');
  expectDraftRefusal(ready, draft, 'usage-limit-reached');
});

it('T128 a failed send disables the search and shuffle, leaving the battle-only rule dormant', () => {
  const route = prepareTerminus();
  const active = confirm(route, activationDraft(route, instance(route, terminus)));
  const lost = prepareCard(active, instance(route, nerva), graveyard);
  const failure = inspectAction(lost, resolution, question => {
    if (question.kind === 'clauseStatus' && question.clauseKey === 'send') return select('fail');
  });
  expect(failure.questions.map(row => row.clauseKey)).not.toContain('search');
  const done = confirm(lost, failure.draft);
  expect(replayAction(lost, done)).toEqual(done.state);
  expect(done.state.restrictions).toEqual([]);
  const [pass, resolved] = done.nodes.slice(lost.nodes.length).map(row => row.executable);
  expect(resolved.clauses.find(row => row.clauseKey === 'search')).toMatchObject({ status: 'skipped', operations: [] });
  expect(resolved.clauses.find(row => row.clauseKey === 'shuffle')).toMatchObject({ status: 'skipped', operations: [] });
  const success = confirm(active, resolveTerminus(active, medius)).nodes.at(-2)!.executable;
  const clauses = resolved.clauses.map(row => row.clauseKey === 'search'
    ? success.clauses.find(step => step.clauseKey === 'search')! : row);
  const state = valueOf(applyNode(lost.state, pass, lost.catalog));
  expectDirectRefusal({ ...lost, state }, { ...resolved, clauses }, 'clause-outcome-invalid');
});

function placeScale() {
  const start = openTrial([vidrium, maecenas, nervedo, medius, academy], []);
  return playBook(activateScale(start), resolution);
}

it('T3-S06/S07 Vidrium can summon from hand or Graveyard but needs a monster in one of them', () => {
  const placed = placeScale();
  const { session } = placed;
  const recruit = instance(session, nervedo);
  const source = instance(session, vidrium);
  for (const origin of [hand, graveyard]) {
    const ready = prepareCard(session, recruit, origin);
    const active = activatePendulum({ ...placed, session: ready });
    const summoned = playBook(active, resolution, { slot: 0, cards: { summon: recruit } });
    expect(replayAction(ready, summoned.session)).toEqual(summoned.session.state);
    expect(findCard(summoned, nervedo).location).toMatchObject({ zone: 'monster', slot: 0 });
    expect(findCard(summoned, vidrium).location).toEqual(faceUpExtra);
    expect(summoned.session.state.windowEvents?.at(-1)?.from).toEqual(origin);
    expect(summoned.session.nodes.at(-2)!.historical.judgment.status).toBe('合法');
  }
  const noMonster = prepareCard(session, recruit, { zone: 'banished', player: 'self', face: 'up' });
  const draft = activationDraft(noMonster, source, 'self', question => {
    if (question.kind === 'effect') return select(question.candidates.find(row =>
      row.effect?.effectKey === 'destroy-and-summon')!.id);
    if (question.kind === 'windowTiming') return select('pass');
  });
  expectDraftRefusal(noMonster, draft, 'activation-applicability-unmet');
  const activated = activatePendulum(placed).session;
  const [pass, activation] = activated.nodes.slice(session.nodes.length)
    .map(row => row.executable);
  const state = valueOf(applyNode(noMonster.state, pass, session.catalog));
  expectDirectRefusal({ ...noMonster, state }, activation, 'activation-applicability-unmet');
  const used = { ...session, state: { ...session.state, usages: activated.state.usages } };
  expectDraftRefusal(used, draft, 'usage-limit-reached');
  const passed = valueOf(applyNode(used.state, pass, session.catalog));
  expectDirectRefusal({ ...used, state: passed }, activation, 'usage-limit-reached');
});

it('T3-S07 Vidrium cannot summon if Ghost Ogre destroyed the scale first', () => {
  const active = activatePendulum(placeScale());
  const summoned = summonNervedo(active);
  const response = activateResponse(active, active.session.nodes.at(-1)!.executable.id, ogre);
  const destroyed = playBook(response, resolution, { options: { destination: 'extra' },
    cards: { 'identify-source': instance(active.session, vidrium) } });
  const done = playBook(destroyed, resolution);
  expect(replayAction(destroyed.session, done.session)).toEqual(done.session.state);
  expect(findCard(done, vidrium).location).toEqual(faceUpExtra);
  expect(findCard(done, nervedo).location).toEqual(hand);
  expect(done.session.nodes.at(-2)!.historical.judgment.status).toBe('合法');
  const resolved = done.session.nodes.at(-2)!.executable;
  const followup = summoned.session.nodes.at(-2)!.executable.clauses.find(row => row.clauseKey === 'summon')!;
  const clauses = resolved.clauses.map(row => row.clauseKey === 'summon' ? followup : row);
  expectDirectRefusal(destroyed.session, { ...resolved, clauses }, 'clause-outcome-invalid');
});
