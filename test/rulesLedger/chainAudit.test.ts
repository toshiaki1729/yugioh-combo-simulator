import { expect, it } from 'vitest';
import { applyNode, type ClauseOutcome, type Selector } from '../../src/core';
import { startMoveDraft, type DraftQuestion } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, select, selectorChoice, withEffects } from '../moves/draftScene';
import { replayAction, scene } from './basicAuditScene';
import { activationDraft, directActivation, directNode, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, fieldSpellTrap, normal, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';

it('[B18] [B18.Target] [B18.ResolutionChoice] pays and targets before response, then selects a different card at resolution', () => {
  const hand = { zones: ['hand'], side: 'actor' } as const;
  const opposingMonster = { zones: ['monster'], side: 'other', face: 'up' } as const;
  const graveyard = { zones: ['graveyard'], side: 'actor' } as const;
  const effect = definition([
    clause('discard', { kind: 'move', selector: hand, to: 'graveyard', cause: 'cost', reason: 'discard' },
      { choices: [selectorChoice('discarded', hand)] }),
    clause('target', { kind: 'choose' }, { choices: [{ ...selectorChoice('targeted', opposingMonster),
      kind: 'targets' }] }),
    clause('destroy', { kind: 'move', selector: opposingMonster, to: 'graveyard',
      cause: 'effect', reason: 'destroy' }, { phase: 'resolution', subjectChoice: 'targeted' }),
    clause('recover', { kind: 'move', selector: graveyard, to: 'hand', cause: 'effect', reason: 'addToHand' },
      { phase: 'resolution', choices: [selectorChoice('recovered', graveyard)] }),
  ]);
  const base = withEffects(scene([90001, 90002, 90006, 90003, 90008]), effect);
  const [source, payment, target, recovery, otherTarget] = base.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(prepareCard(base, source, fieldMonster(0)),
    target, fieldMonster(0, 'opponent')), recovery, { zone: 'graveyard', player: 'self' }),
  otherTarget, fieldMonster(1, 'opponent'));
  const answer = (question: DraftQuestion) => question.clauseKey === 'discard' ? select(payment)
    : question.clauseKey === 'target' ? select(target) : undefined;
  const active = confirm(ready, activationDraft(ready, source, 'self', answer));
  const node = active.nodes.at(-1)!.executable;
  expect(replayAction(ready, active)).toEqual(active.state);
  expect(active.state.window?.kind).toBe('link');
  expect(node.clauses.map(entry => entry.clauseKey)).toEqual(['discard', 'target']);
  expect(active.state.cards.find(card => card.instanceId === payment)?.location.zone).toBe('graveyard');
  expect(active.state.cards.find(card => card.instanceId === target)?.location).toEqual(fieldMonster(0, 'opponent'));
  const choices = active.state.chain?.links[0].activationChoices;
  expect(choices?.find(row => row.clauseKey === 'target')).toMatchObject({
    choices: [{ kind: 'targets', cards: [target] }], targetLocations: [{ instanceId: target }],
  });
  expect(choices?.flatMap(row => row.choices).flatMap(row => 'cards' in row ? row.cards : []))
    .not.toContain(recovery);

  const done = inspectAction(active, resolution, question =>
    question.kind === 'cards' && question.clauseKey === 'recover' ? select(recovery) : undefined);
  expect(done.questions.filter(question => question.kind !== 'clauseStatus')
    .map(question => [question.kind, question.clauseKey])).toEqual([['cards', 'recover']]);
  const closed = confirm(active, done.draft);
  expect(replayAction(active, closed)).toEqual(closed.state);
  const [pass, resolved] = closed.nodes.slice(active.nodes.length).map(row => row.executable);
  const recovered = resolved.clauses.find(row => row.clauseKey === 'recover')!;
  expect(recovered.choices).toMatchObject([{ kind: 'cards', cards: [recovery] }]);
  expect(closed.state.cards.find(card => card.instanceId === target)?.location.zone).toBe('graveyard');
  expect(closed.state.cards.find(card => card.instanceId === recovery)?.location.zone).toBe('hand');

  expectDirectRefusal(ready, { ...node, clauses: node.clauses.filter(row => row.clauseKey !== 'discard') },
    'clause-missing');
  expectDirectRefusal(ready, { ...node, clauses: node.clauses.filter(row => row.clauseKey !== 'target') },
    'clause-missing');
  const ineligibleTarget = node.clauses.map(row => row.clauseKey === 'target' ? { ...row,
    choices: row.choices.map(choice => choice.kind === 'targets' ? { ...choice, cards: [source] } : choice),
  } : row);
  expectDirectRefusal(ready, { ...node, clauses: ineligibleTarget }, 'selector-mismatch');
  const outOfHand = at(ready.state.cards.find(card => card.instanceId === recovery)!);
  const ineligiblePayment = node.clauses.map(row => row.clauseKey === 'discard' ? { ...row,
    choices: row.choices.map(choice => choice.kind === 'cards'
      ? { kind: choice.kind, choiceKey: choice.choiceKey, cards: [outOfHand.instanceId] } : choice),
    operations: row.operations.map(op => op.kind === 'move' ? { ...op, card: outOfHand } : op),
  } : row);
  expectDirectRefusal(ready, { ...node, clauses: ineligiblePayment }, 'selector-mismatch');
  expectDirectRefusal(ready, { ...node, clauses: [...node.clauses, recovered] }, 'clause-phase-invalid');
  const waiting = { ...active, state: valueOf(applyNode(active.state, pass, active.catalog)) };
  expectDirectRefusal(waiting, { ...resolved, clauses: resolved.clauses.filter(row => row !== recovered) },
    'clause-missing');
  const decoy = at(waiting.state.cards.find(card => card.instanceId === otherTarget)!);
  const retargeted = resolved.clauses.map(row => row.clauseKey === 'destroy' ? { ...row,
    operations: row.operations.map(op => op.kind === 'move' ? { ...op, card: decoy } : op),
  } : row);
  expectDirectRefusal(waiting, { ...resolved, clauses: retargeted }, 'clause-choice-invalid');
  const outOfGraveyard = at(waiting.state.cards.find(card => card.instanceId === source)!);
  const ineligibleRecovery = resolved.clauses.map(row => row === recovered ? { ...row,
    choices: row.choices.map(choice => choice.kind === 'cards'
      ? { kind: choice.kind, choiceKey: choice.choiceKey, cards: [outOfGraveyard.instanceId] } : choice),
    operations: row.operations.map(op => op.kind === 'move' ? { ...op, card: outOfGraveyard } : op),
  } : row);
  expectDirectRefusal(waiting, { ...resolved, clauses: ineligibleRecovery }, 'selector-mismatch');

  const wrongCost = activationDraft(ready, source, 'self', question =>
    question.clauseKey === 'discard' ? select(recovery) : answer(question));
  expectDraftRefusal(ready, wrongCost, 'draft-answer-invalid');
  const wrongTarget = activationDraft(ready, source, 'self', question =>
    question.clauseKey === 'target' ? select(source) : answer(question));
  expectDraftRefusal(ready, wrongTarget, 'selector-mismatch');
  const wrongRecovery = inspectAction(active, resolution, question =>
    question.kind === 'cards' && question.clauseKey === 'recover' ? select(source) : undefined).draft;
  expectDraftRefusal(active, wrongRecovery, 'selector-mismatch');
});

it('[B19.Reverse] [B19.NoInterruption] starts resolving after both passes and only resolves links newest first', () => {
  const draw = clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' });
  const opener = definition([draw]);
  const quick = definition([draw], { konamiId: 90006,
    timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const initial = withEffects(scene([90001, 90006, 90002, 90003, 90004]), opener, quick);
  const [first, second] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(initial, first, fieldMonster(0)), second, fieldMonster(0, 'opponent'));
  const one = confirm(ready, activationDraft(ready, first));
  const two = confirm(one, activationDraft(one, second, 'opponent'));
  const [lower, top] = two.state.chain!.links.map(row => row.link);
  const drawUnknown = (question: DraftQuestion) => question.kind === 'drawMode' ? select('unknown') : undefined;
  const half = confirm(two, inspectAction(two, resolution, drawUnknown).draft);
  expect(replayAction(two, half)).toEqual(half.state);
  expect(half.nodes.slice(two.nodes.length).map(row => row.executable.lifecycle)).toEqual([
    { kind: 'pass', window: two.state.window }, { kind: 'resolve', chainId: top.chainId, linkId: top.id },
  ]);
  expect(half.state.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  expect(half.state.window).toBeNull();
  expectDraftRefusal(two, startMoveDraft({ ...resolution, linkId: lower.id }), 'draft-link-missing');
  expectDirectRefusal(two, directNode(two.state, { kind: 'resolve', chainId: top.chainId, linkId: top.id },
    top.actor), 'resolution-order-invalid');
  const [pass, valid] = half.nodes.slice(two.nodes.length).map(row => row.executable);
  const waiting = { ...two, state: valueOf(applyNode(two.state, pass, two.catalog)) };
  const quickAheadOfLower = directActivation(half.state, second, quick, 'opponent');
  expectDraftRefusal(half, activationDraft(half, second, 'opponent'), 'window-mismatch');
  expectDirectRefusal(half, quickAheadOfLower, 'window-mismatch');
  const closed = confirm(half, inspectAction(half, resolution, drawUnknown).draft);
  expect(replayAction(half, closed)).toEqual(closed.state);
  expect(closed.nodes.slice(half.nodes.length).map(row => row.executable.lifecycle.kind))
    .toEqual(['resolve', 'closeChain']);
  expect(closed.state.chain).toBeNull();
  expect(closed.state.window?.kind).toBe('afterChain');
  const lowerResolution = closed.nodes[half.nodes.length].executable;
  expectDirectRefusal(waiting, { ...lowerResolution, id: valid.id, parentId: pass.id },
    'resolution-order-invalid');
});

it('[B20.ReturnOpen] records both declines before the next open-state action after a chain closes', () => {
  const effect = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
  const base = withEffects(scene(), effect);
  const source = base.opening.hand[0].card.instanceId;
  const ready = prepareCard(base, source, fieldMonster(0));
  const first = confirm(ready, activationDraft(ready, source));
  const closed = confirm(first, inspectAction(first, resolution, question =>
    question.kind === 'drawMode' ? select('unknown') : undefined).draft);
  expect(closed.state.window?.kind).toBe('afterChain');
  expectDirectRefusal(closed, directActivation(closed.state, source, effect), 'effect-timing-invalid');
  const next = confirm(closed, activationDraft(closed, source));
  expect(replayAction(closed, next)).toEqual(next.state);
  expect(next.nodes.slice(closed.nodes.length).map(row => row.executable.lifecycle))
    .toMatchObject([{ kind: 'pass', window: closed.state.window }, { kind: 'activate' }]);
  expect(next.state.chain?.links[0].respondsTo).toBeUndefined();

  const handMonster = base.opening.hand[1].card.instanceId;
  const summoned = confirm(closed, inspectAction(closed, normal, question =>
    select(question.kind === 'source' ? handMonster : 'monster/self/1')).draft);
  const [pass, procedure] = summoned.nodes.slice(closed.nodes.length).map(row => row.executable);
  expect(pass.lifecycle).toEqual({ kind: 'pass', window: closed.state.window });
  expectDirectRefusal(closed, { ...procedure, parentId: pass.parentId }, 'window-mismatch');
  expect(replayAction(closed, summoned)).toEqual(summoned.state);
  expect(summoned.state.cards.find(row => row.instanceId === handMonster)?.location)
    .toMatchObject({ zone: 'monster', slot: 1, face: 'up' });
});

it('[B19.DirectResponse] checks the immediately preceding link for a required resolution action', () => {
  const draw = clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' });
  const opener = definition([draw]);
  const interrupt = definition([clause('pay', { kind: 'payLifePoints', amount: 500 }, { phase: 'resolution' })],
    { konamiId: 90006, effectKey: 'pay', timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const drawingResponse = { ...interrupt, effectKey: 'draw', clauses: [draw] };
  const answer = definition([], { konamiId: 90007, timing: interrupt.timing,
    conditions: [{ kind: 'respondedResolution', actions: [{ kind: 'draw' }] }] });
  const base = withEffects(scene([90001, 90006, 90007, 90003, 90004]), opener, interrupt, drawingResponse, answer);
  const [first, second, responder] = base.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(base, first, fieldMonster(0)),
    second, fieldMonster(0, 'opponent')), responder, fieldMonster(1));
  const one = confirm(ready, activationDraft(ready, first));
  const secondLink = (key: string) => confirm(one, activationDraft(one, second, 'opponent', question =>
    question.kind === 'effect' ? select(question.candidates.find(row => row.effect?.effectKey === key)!.id)
      : undefined));
  const drawing = secondLink(drawingResponse.effectKey);
  const answered = confirm(drawing, activationDraft(drawing, responder));
  expect(replayAction(drawing, answered)).toEqual(answered.state);
  expect(answered.state.chain?.links[2].respondsTo).toEqual(drawing.state.window);

  const intervening = secondLink(interrupt.effectKey);
  expectDraftRefusal(intervening, activationDraft(intervening, responder), 'activation-condition-unmet');
  expectDirectRefusal(intervening, directActivation(intervening.state, responder, answer), 'activation-condition-unmet');
});

it('[B19.CardVersusEffect] distinguishes a Counter Trap card activation from its graveyard effect', () => {
  const ignition = definition([]);
  const counterCard = spellTrapActivation(90003, 'spellTrap', 'linkResponse');
  const graveEffect = definition([], { konamiId: 90003, domain: 'spellTrap', effectKey: 'grave-effect',
    timing: { phases: ['main1'], opportunity: 'open' }, conditions: [{ kind: 'present', minimum: 1,
      selector: { zones: ['graveyard'], side: 'actor', relation: 'effectSource' } }] });
  const quick = definition([], { konamiId: 90006, timing: counterCard.timing,
    conditions: [{ kind: 'outsideCounterTrapResponse' }] });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), ignition, counterCard, graveEffect, quick);
  const start = { ...base, state: { ...base.state, turn: 3 }, catalog: { ...base.catalog,
    cards: base.catalog.cards.map(card => card.konamiId === 90003 ? { ...card, isCounterTrap: true } : card) } };
  const [opener, responder, , source] = start.opening.hand.map(row => row.card.instanceId);
  const field = prepareCard(start, opener, fieldMonster(0));
  const set = prepareCard(prepareCard(field, source, fieldSpellTrap(1, 'down', 'opponent'), 2),
    responder, fieldMonster(1));
  const first = confirm(set, activationDraft(set, opener));
  const choose = (key: string) => (question: DraftQuestion) => question.kind === 'effect'
    ? select(question.candidates.find(row => row.effect?.effectKey === key)!.id) : undefined;
  const countered = confirm(first, activationDraft(first, source, 'opponent', choose(counterCard.effectKey)));
  expectDraftRefusal(countered, activationDraft(countered, responder), 'activation-condition-unmet');
  expectDirectRefusal(countered, directActivation(countered.state, responder, quick), 'activation-condition-unmet');

  const normalTrapBoard = { ...set, catalog: { ...set.catalog, cards: set.catalog.cards.map(card =>
    card.konamiId === 90003 ? { ...card, isCounterTrap: false } : card) } };
  const opened = confirm(normalTrapBoard, activationDraft(normalTrapBoard, opener));
  const normalTrap = confirm(opened, activationDraft(opened, source, 'opponent', choose(counterCard.effectKey)));
  const normalAnswer = confirm(normalTrap, activationDraft(normalTrap, responder));
  expect(replayAction(opened, normalAnswer)).toEqual(normalAnswer.state);
  expect(normalAnswer.state.chain?.links[2].respondsTo).toEqual(normalTrap.state.window);

  const grave = prepareCard(prepareCard(field, source, { zone: 'graveyard', player: 'self' }),
    responder, fieldMonster(1, 'opponent'));
  const fromGrave = confirm(grave, activationDraft(grave, source, 'self', choose(graveEffect.effectKey)));
  const active = confirm(fromGrave, activationDraft(fromGrave, responder, 'opponent'));
  expect(replayAction(grave, fromGrave)).toEqual(fromGrave.state);
  expect(replayAction(fromGrave, active)).toEqual(active.state);
  expect(fromGrave.state.chain?.links[0].activationPlacement).toBeUndefined();
  expect(active.state.chain?.links).toHaveLength(2);
});

it('[B22.ResolvedSource] resolves an already activated monster effect after destruction of its source', () => {
  const target: Selector = { zones: ['monster'], side: 'other' };
  const draw = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
  const destroy = definition([clause('target', { kind: 'choose' }, { choices: [
    { ...selectorChoice('targeted', target), kind: 'targets' },
  ] }), clause('destroy', { kind: 'move', selector: target, cause: 'effect', reason: 'destroy',
    to: 'graveyard' }, { phase: 'resolution', subjectChoice: 'targeted' })],
  { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), draw, destroy);
  const [source, responder] = base.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(base, source, fieldMonster(0)), responder, fieldMonster(0, 'opponent'));
  const one = confirm(ready, activationDraft(ready, source));
  const two = confirm(one, activationDraft(one, responder, 'opponent', question =>
    question.clauseKey === 'target' ? select(source) : undefined));
  const half = confirm(two, inspectAction(two, resolution).draft);
  expect(replayAction(two, half)).toEqual(half.state);
  expect(half.state.cards.find(card => card.instanceId === source)?.location.zone).toBe('graveyard');
  expect(half.state.chain?.links[0].status).toBe('pending');
  const done = confirm(half, inspectAction(half, resolution, question =>
    question.kind === 'drawMode' ? select('unknown') : undefined).draft);
  expect(replayAction(half, done)).toEqual(done.state);
  const [resolved] = done.nodes.slice(half.nodes.length).map(row => row.executable);
  expect(resolved.clauses).toMatchObject([{ status: 'applied', operations: [{ kind: 'draw' }] }]);
  expect(done.state.players.self.remainingDeckCount).toBe(half.state.players.self.remainingDeckCount! - 1);
  const skipped: ClauseOutcome = { ...resolved.clauses[0], status: 'skipped', operations: [],
    code: 'effect-negated', reason: '発動元が移動しました。' };
  expectDirectRefusal(half, { ...resolved, clauses: [skipped] }, 'clause-outcome-invalid');
});
