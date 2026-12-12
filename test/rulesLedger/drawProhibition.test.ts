import { expect, it } from 'vitest';
import { applyNode, type ActiveRestriction, type InstanceId } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, deck, definition, select, selectorChoice, withEffects } from '../moves/draftScene';
import { instance } from '../moves/routeChoices';
import { activationDraft, expectDirectRefusal, expectDraftRefusal, fieldMonster, prepareCard,
  resolution, spellTrapActivation } from './activationAuditScene';
import { prepareIgnition } from './activationApplicabilityScene';
import { replayAction, scene } from './basicAuditScene';

function prohibitAdditions(route: RouteSession, instanceId: InstanceId): RouteSession {
  const source = { instanceId, location: { zone: 'graveyard', player: 'opponent' } } as const;
  const restrictions = (['self', 'opponent'] as const).map((player): ActiveRestriction => ({
    id: 'restriction:' + player, player, source, startsAt: 'node:no-add',
    definition: { key: 'no-add-' + player, action: 'move', to: 'hand', forbidden: deck,
      affectedSide: player === 'self' ? 'other' : 'actor', starts: 'application', duration: 'endOfTurn' },
  }));
  return { ...route, state: { ...route.state, restrictions } };
}

it('checks the chosen target when a mandatory draw has another resolution option', () => {
  const monsters = { side: 'actor', zones: ['monster'] } as const;
  const { ready, source } = prepareIgnition([
    clause('select', { kind: 'choose' }, { choices: [
      { ...selectorChoice('victim', monsters), kind: 'targets' },
    ] }),
    clause('decide', { kind: 'choose' }, { phase: 'resolution', choices: [
      { kind: 'option', key: 'method', optionKeys: ['take', 'remove'] },
    ] }),
    clause('take-card', { kind: 'draw', count: 1 }, { phase: 'resolution',
      whenOption: { choiceKey: 'method', optionKey: 'take' } }),
    clause('remove-card', { kind: 'move', cause: 'effect', reason: 'destroy',
      selector: monsters, to: 'graveyard' }, { phase: 'resolution', subjectChoice: 'victim',
      whenOption: { choiceKey: 'method', optionKey: 'remove' } }),
  ]);
  const [, target, trap] = ready.opening.hand.map(entry => entry.card.instanceId);
  const field = prepareCard(ready, target, fieldMonster(1));
  const active = confirm(field, activationDraft(field, source, 'self', question =>
    question.kind === 'targets' ? select(target) : undefined));
  const blocked = prohibitAdditions(prepareCard(active, trap,
    { zone: 'graveyard', player: 'opponent' }), trap);
  const attempt = (route: RouteSession) => inspectAction(route, resolution, question =>
    question.kind === 'option' ? select('take') : undefined).draft;
  expectDraftRefusal(blocked, attempt(blocked), 'restriction-violated');
  // 対象が離れた後は別のモンスターが残っていても選び直せない。
  const lost = prepareCard(blocked, target, { zone: 'graveyard', player: 'self' });
  const closed = confirm(lost, attempt(lost));
  expect(replayAction(lost, closed)).toEqual(closed.state);
  const returned = prepareCard(lost, target, { ...fieldMonster(1), occurrenceId: 'occurrence:new' });
  const ended = confirm(returned, attempt(returned));
  expect(replayAction(returned, ended)).toEqual(ended.state);
  expect(closed.nodes.at(-2)!.executable.clauses[1]).toMatchObject({
    status: 'failed', code: 'addition-prohibited', operations: [],
  });
  const [pass, resolve] = closed.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(blocked.state, pass, blocked.catalog));
  expectDirectRefusal({ ...blocked, state }, resolve, 'restriction-violated');
});

it('[P17] F-P81-DrawProhibition refuses Card Destruction before placement (Q12854)', () => {
  // 発動する魔法を除き、双方の手札とデッキを各 1 枚に固定する。
  const spell = spellTrapActivation(90002, 'hand', 'open');
  const sides = ['actor', 'other'] as const;
  const effect = definition([...spell.clauses,
    ...sides.map(side => clause('discard-' + side, { kind: 'move', reason: 'discard', cause: 'effect',
      selector: { side, zones: ['hand'] }, to: 'graveyard' }, { phase: 'resolution' })),
    ...sides.map(recipient => clause('draw-' + recipient, { kind: 'draw', count: 1, recipient },
      { phase: 'resolution' })),
  ], { konamiId: spell.konamiId, domain: spell.domain, requiresSourceCleanup: true,
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'all', requirements: sides.map(side =>
        ({ kind: 'process', clauseKey: 'draw-' + side })) } } });
  const initial = withEffects(scene([90002, 90001, 90003, 90004, 90006], [90008]), effect);
  const [source, mine, theirs, top, trap] = initial.opening.hand.map(entry => entry.card.instanceId);
  let ready = prepareCard(initial, theirs, { zone: 'hand', player: 'opponent' });
  ready = prepareCard(ready, top, { zone: 'deck', player: 'opponent' });
  ready = prepareCard(ready, trap, { zone: 'graveyard', player: 'opponent' });
  const order = { knownTop: [top], unordered: [], knownBottom: [] };
  const players = ready.state.players;
  const opponent = { ...players.opponent, remainingDeckCount: 1, recordedDeckOrder: order,
    deckKnowledgeByViewer: { self: order, opponent: order } };
  ready = { ...ready, state: { ...ready.state, players: { ...players, opponent } } };
  const active = confirm(ready, activationDraft(ready, source));
  expect(active.nodes[0].historical.judgment.status).toBe('合法');
  expect(replayAction(ready, active)).toEqual(active.state);
  const closed = confirm(active, inspectAction(active, resolution, question => {
    if (question.kind === 'operand') return select(question.clauseKey === 'discard-actor' ? mine : theirs);
    if (question.kind === 'drawMode') return select('specified');
    if (question.kind === 'drawCard') return select(question.candidates[0].id);
  }).draft);
  expect(replayAction(active, closed)).toEqual(closed.state);
  expect(closed.state.cards.filter(card => card.location.zone === 'hand').map(card => card.instanceId)
    .sort()).toEqual([top, instance(ready, 90008)].sort());

  const both = prohibitAdditions(ready, trap);
  // 相手のドローだけが禁止されても発動できない。
  for (const restrictions of [both.state.restrictions, both.state.restrictions.slice(1)]) {
    const blocked = { ...ready, state: { ...ready.state, restrictions } };
    const attempt = inspectAction(blocked, { kind: 'activation', source });
    expect(attempt.questions.map(row => row.kind)).not.toContain('slot');
    expectDraftRefusal(blocked, attempt.draft, 'activation-applicability-unmet');
    expectDirectRefusal(blocked, active.nodes[0].executable, 'activation-applicability-unmet');
  }
});

it('[P17] F-P81-DrawProhibition resolves Minerva through the top three but prevents its draw (Q15790)', () => {
  // デッキの上 3 枚のうち 1 枚だけがライトロードで、処理前の自分の墓地にはない。
  const material = { side: 'actor', zones: ['material'], relation: 'itsMaterial' } as const;
  const effect = definition([
    clause('detach', { kind: 'detach', selector: material }),
    clause('send', { kind: 'move', cause: 'effect', reason: 'send', selector: deck, to: 'graveyard' },
      { phase: 'resolution', choices: [{ ...selectorChoice('top', deck, 3), minimum: 3 }] }),
    clause('found', { kind: 'checkPresence', subject: 'condition',
      condition: { kind: 'present', minimum: 1, selector: { zones: ['graveyard'], side: 'actor',
        attributes: { archetypes: ['ライトロード'] } } } }, { phase: 'resolution', requiresApplied: 'send' }),
    clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution', requiresApplied: 'found' }),
  ], { konamiId: 90103, activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
    requirement: { kind: 'process', clauseKey: 'send' } } });
  const initial = withEffects(scene([90001, 90002, 90003, 90004, 90006], [90007, 90002, 90003, 90008]), effect);
  const source = instance(initial, 90103);
  const [cost, trap] = initial.opening.hand.map(entry => entry.card.instanceId);
  const location = fieldMonster(0);
  let ready = prepareCard(initial, source, location);
  ready = prepareCard(ready, cost, { zone: 'material', host: { instanceId: source,
    occurrenceId: location.occurrenceId } });
  ready = prepareCard(ready, trap, { zone: 'graveyard', player: 'opponent' });
  const top = [instance(ready, 90007), instance(ready, 90002, 2), instance(ready, 90003, 2)];
  const next = instance(ready, 90008);
  const players = ready.state.players;
  const self = { ...players.self,
    recordedDeckOrder: { knownTop: [...top, next], unordered: [], knownBottom: [] } };
  const cards = ready.catalog.cards.map(card => card.konamiId === 90007
    ? { ...card, attributes: { ...card.attributes, archetypes: ['ライトロード'] } } : card);
  ready = { ...ready, catalog: { ...ready.catalog, cards },
    state: { ...ready.state, players: { ...players, self } } };
  function resolve(route: RouteSession) {
    const active = confirm(route, activationDraft(route, source, 'self', question =>
      question.kind === 'operand' ? select(cost) : undefined));
    expect(active.nodes[0].historical.judgment.status).toBe('合法');
    expect(replayAction(route, active)).toEqual(active.state);
    const draft = inspectAction(active, resolution, question => {
      if (question.kind === 'cards') return select(...top);
      if (question.kind === 'drawMode') return select('specified');
      if (question.kind === 'drawCard') return select(next);
    });
    const closed = confirm(active, draft.draft);
    expect(replayAction(active, closed)).toEqual(closed.state);
    expect(closed.nodes[2].historical.judgment.status).toBe('合法');
    expect(closed.state.cards.filter(card => card.location.zone === 'graveyard' && card.owner === 'self')
      .map(card => card.instanceId).sort()).toEqual([cost, ...top].sort());
    const [pass, resolutionNode] = closed.nodes.slice(1).map(row => row.executable);
    expect(resolutionNode.clauses[1]).toMatchObject({ status: 'applied', clauseKey: 'found' });
    return { active, pass, resolutionNode, questions: draft.questions,
      last: closed.state.cards.find(card => card.instanceId === next)!.location.zone };
  }
  const allowed = resolve(ready);
  expect(allowed.last).toBe('hand');
  const blocked = resolve(prohibitAdditions(ready, trap));
  expect(blocked.last).toBe('deck');
  expect(blocked.questions.some(row => row.clauseKey === 'draw')).toBe(false);
  expect(blocked.resolutionNode.clauses[2]).toMatchObject({
    clauseKey: 'draw', status: 'failed', code: 'addition-prohibited', operations: [],
  });
  const { active, pass } = blocked;
  const state = valueOf(applyNode(active.state, pass, active.catalog));
  expectDirectRefusal({ ...active, state }, allowed.resolutionNode, 'restriction-violated');
  const unrestricted = valueOf(applyNode(allowed.active.state, allowed.pass, allowed.active.catalog));
  expectDirectRefusal({ ...allowed.active, state: unrestricted }, blocked.resolutionNode,
    'clause-outcome-invalid');
});

it('evaluates the source deck relative to the player receiving an addition', () => {
  const { ready, source } = prepareIgnition([clause('transfer', { kind: 'move', to: 'hand',
    destinationSide: 'other', reason: 'addToHand', selector: deck, cause: 'effect' },
  { phase: 'resolution' })], { activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
    requirement: { kind: 'process', clauseKey: 'transfer' } } });
  const trap = ready.opening.hand[1].card.instanceId;
  const route = prohibitAdditions(prepareCard(ready, trap, { zone: 'graveyard', player: 'opponent' }), trap);
  const active = confirm(route, activationDraft(route, source));
  const added = instance(route, 90006, 2);
  const result = confirm(active, inspectAction(active, resolution, question =>
    question.kind === 'operand' ? select(added) : undefined).draft);
  expect(result.state.cards.find(row => row.instanceId === added)?.location)
    .toEqual({ zone: 'hand', player: 'opponent' });
  expect(replayAction(route, result)).toEqual(result.state);
  const rule = route.state.restrictions[1];
  const forbidden = { ...deck, side: 'other' as const };
  const restrictions = [{ ...rule, definition: { ...rule.definition, forbidden } }];
  const blocked = { ...route, state: { ...route.state, restrictions } };
  expectDraftRefusal(blocked, activationDraft(blocked, source), 'activation-applicability-unmet');
  expectDirectRefusal(blocked, active.nodes[0].executable, 'activation-applicability-unmet');
});
