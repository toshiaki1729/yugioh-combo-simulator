import { expect, it } from 'vitest';
import { applyNode, listTriggerCandidates, type ActiveRestriction } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { nervedo, openTrial, resolution, terminus, vidrium } from '../fixtures/trials/trialBook';
import { placeAndDestroy } from '../fixtures/trials/vidrium';
import { expectDirectRefusal, expectDraftRefusal, prepareCard } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { deck, select } from './draftScene';
import { instance } from './routeChoices';

function activateExtraTrigger() {
  const start = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const { session } = placeAndDestroy(start);
  const source = instance(session, vidrium);
  const { draft } = inspectAction(session, { kind: 'activation', source }, question => {
    if (question.kind === 'effect') return select(question.candidates.find(candidate =>
      candidate.effect?.effectKey === 'search-on-extra')!.id);
  });
  const active = confirm(session, draft);
  const node = active.nodes.at(-1)!.executable;
  if (node.lifecycle.kind !== 'activate') throw Error('Expected T3-S08');
  return { session, source, draft, active, node, lifecycle: node.lifecycle };
}

it('T3-S07/S08 offers the monster trigger only for this face-up Extra Deck addition', () => {
  const { session, source, draft, active, node, lifecycle } = activateExtraTrigger();
  const { state, catalog } = session;
  const events = state.windowEvents!;
  expect(listTriggerCandidates(state, catalog)).toContainEqual(expect.objectContaining({
    source: lifecycle.link.source, effect: lifecycle.link.effect, triggerClass: 'turnOptional',
  }));
  expect(lifecycle).toMatchObject({ respondsTo: { kind: 'afterChain', id: events[0].windowId },
    link: { number: 1, effect: { domain: 'monster' } } });
  const direct = applyNode(state, node, catalog);
  expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(direct)).toEqual(active.state);

  const otherEvents = events.filter(event => event.instanceId !== source);
  const stale = { ...session, state: { ...state, windowEvents: otherEvents } };
  expectDraftRefusal(stale, draft, 'activation-condition-unmet');
  expectDirectRefusal(stale, node, 'activation-condition-unmet');

  for (const location of [{ zone: 'graveyard', player: 'self' },
    { zone: 'extra', face: 'down', player: 'self' }] as const) {
    const moved = prepareCard(session, source, location);
    const windowEvents = events.map(event => event.instanceId === source ? { ...event, to: location } : event);
    const blocked = { ...moved, state: { ...moved.state, windowEvents } };
    expect(listTriggerCandidates(blocked.state, catalog).some(row => row.source.instanceId === source)).toBe(false);
    expectDraftRefusal(blocked, draft, 'activation-condition-unmet');
    const link = { ...lifecycle.link, source: { instanceId: source, location } };
    expectDirectRefusal(blocked, { ...node, lifecycle: { ...lifecycle, link } }, 'activation-condition-unmet');
  }
});

it('T3-S08 requires an unused monster effect and permission to add a card to hand', () => {
  const { session, draft, active, node, lifecycle } = activateExtraTrigger();
  const consumed = active.state.usages.filter(row => row.subject.scope === 'cardName'
    && row.subject.konamiId === vidrium);
  expect(consumed.map(row => row.consumed)).toEqual([1, 1]);
  const used = { ...session, state: { ...session.state, usages: active.state.usages } };
  expectDraftRefusal(used, draft, 'usage-limit-reached');
  expectDirectRefusal(used, node, 'usage-limit-reached');

  const restriction: ActiveRestriction = { id: 'restriction:no-add', player: 'self',
    startsAt: session.state.windowEvents![0].nodeId, source: lifecycle.link.source,
    definition: { key: 'no-add', action: 'move', to: 'hand', forbidden: deck,
      starts: 'application', duration: 'endOfTurn' } };
  const blocked = { ...session, state: { ...session.state, restrictions: [restriction] } };
  expectDraftRefusal(blocked, draft, 'activation-applicability-unmet');
  expectDirectRefusal(blocked, node, 'activation-applicability-unmet');
});

it('T3-S09 adds Terminus but refuses Academy from the same Deck', () => {
  const { active } = activateExtraTrigger();
  const search = (target: number) => inspectAction(active, resolution, question => {
    if (question.kind === 'cards') return select(instance(active, target));
  }).draft;
  const completed = confirm(active, search(terminus));
  expect(replayAction(active, completed)).toEqual(completed.state);
  expect(completed.state.cards.find(card => card.instanceId === instance(active, terminus)))
    .toMatchObject({ location: { zone: 'hand' }, knownTo: expect.arrayContaining(['opponent']) });
  expectDraftRefusal(active, search(academy), 'selector-mismatch');

  const [pass, resolve] = completed.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, pass, active.catalog));
  expect(applyNode(state, resolve, active.catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const wrong = structuredClone(resolve);
  const target = instance(active, academy);
  const choice = wrong.clauses[0].choices[0];
  if (choice.kind !== 'cards') throw Error('Expected search selection');
  choice.cards = [target];
  for (const operation of wrong.clauses.flatMap(row => row.operations)) {
    if (operation.kind === 'move' || operation.kind === 'reveal') {
      operation.card = { ...operation.card, instanceId: target };
    }
  }
  expectDirectRefusal({ ...active, state }, wrong, 'selector-mismatch');
});
