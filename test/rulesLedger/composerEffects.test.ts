import { expect, it } from 'vitest';
import { applyNode, type Selector } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, startMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { inspectAction } from '../moves/chainScene';
import { at, clause, definition, hand, reference, select, selectorChoice,
  withEffects } from '../moves/draftScene';
import { scene } from './basicAuditScene';
import { directActivation, fieldMonster, fieldSpellTrap, prepareCard, spellTrapActivation }
  from './activationAuditScene';
import { auditCommit, auditRead, auditRefusal, draftWith, finishManual } from './composerAuditScene';

it('[C84.Request.Activation] [C84.Question.Effect] [C84.Filter.ActivationController] [C84.Complete.Activation] checks the source controller and pins the selected effect', () => {
  const effect = definition([]);
  const start = withEffects(scene(), effect);
  const source = start.state.cards[0].instanceId;
  const route = prepareCard(start, source, fieldMonster(0));
  const request = { kind: 'activation', source } as const;
  const draft = startMoveDraft(request);
  const prompt = auditRead(route, draft);
  expect(prompt).toMatchObject({ kind: 'effect', candidates: [{ effect: reference(effect) }] });
  const selected = answerMoveDraft(draft, select(prompt.candidates[0].id));
  const after = auditCommit(route, selected);
  expect(after.nodes[0].executable.versions.definitions).toEqual([reference(effect)]);
  const opponent = prepareCard(start, source, fieldMonster(0, 'opponent'));
  const offered = auditRead(opponent, startMoveDraft({ kind: 'activation' }));
  expect(offered.candidates.map(row => row.id)).not.toContain(source);
  auditRefusal(opponent, selected, 'draft-answer-invalid',
    directActivation(opponent.state, source, effect), 'source-mismatch');
});

it('[C84.Question.Option] [C84.Filter.OptionGate] rejects an undeclared option and applies only its enabled clause', () => {
  const effect = definition([
    clause('select', { kind: 'choose' }, { choices: [
      { kind: 'option', key: 'mode', optionKeys: ['one', 'two'],
        optionLabels: { one: '甲', two: '乙' } },
    ] }),
    ...(['one', 'two'] as const).map((optionKey, index) => clause(optionKey,
      { kind: 'payLifePoints', amount: (index + 1) * 100, payer: 'actor' }, {
        requiresApplied: 'select', whenOption: { choiceKey: 'mode', optionKey },
      })),
  ]);
  const route = withEffects(scene(), effect);
  const request = { kind: 'activation', source: route.state.cards[0].instanceId } as const;
  const initial = startMoveDraft(request);
  const draft = answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id));
  expect(auditRead(route, draft)).toMatchObject({ kind: 'option',
    candidates: [{ id: 'one' }, { id: 'two' }] });
  const one = auditCommit(route, answerMoveDraft(draft, select('one')));
  const two = auditCommit(route, answerMoveDraft(draft, select('two')));
  expect(one.state.players.self.lifePoints).toBe(7900);
  expect(two.state.players.self.lifePoints).toBe(7800);
  const { executable } = one.nodes[0];
  const [choice, applied, skipped] = executable.clauses;
  expect([choice.status, applied.status, skipped.status]).toEqual(['applied', 'applied', 'skipped']);
  auditRefusal(route, answerMoveDraft(draft, select('other')), 'draft-answer-invalid', {
    ...executable, clauses: [{ ...choice,
      choices: [{ kind: 'option', choiceKey: 'mode', optionKey: 'other' }] }, applied, skipped],
  }, 'clause-choice-invalid');
  expect(applyNode(route.state, { ...executable, clauses: [choice, applied,
    { ...two.nodes[0].executable.clauses[2] }] }, route.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-outcome-invalid' },
  });
});

it('[C84.Filter.OptionGate] picks the mandatory placement for the current source zone', () => {
  const handSpell = spellTrapActivation(90002, 'hand', 'open');
  const placements = (['hand', 'spellTrap'] as const).map(zone => ({
    ...spellTrapActivation(90002, zone, 'open').clauses[0], key: zone,
    whenOption: { choiceKey: 'origin', optionKey: zone },
  }));
  const effect = { ...handSpell, clauses: [
    clause('origin', { kind: 'choose' }, { choices: [{
      kind: 'option', key: 'origin', optionKeys: ['hand', 'spellTrap'],
    }] }),
    ...placements,
  ] };
  const fromHand = withEffects(scene(), effect);
  const source = fromHand.state.cards[2].instanceId;
  const fromSet = prepareCard(fromHand, source, fieldSpellTrap(2, 'down'), 1);
  const request = { kind: 'activation', source } as const;
  const hand = inspectAction(fromHand, request,
    question => question.kind === 'slot' ? select('spellTrap/self/2') : undefined);
  const set = inspectAction(fromSet, request);
  expect(hand.questions.map(row => row.kind)).toEqual(['effect', 'slot']);
  expect(set.questions.map(row => row.kind)).toEqual(['effect']);
  const handNode = auditCommit(fromHand, hand.draft).nodes[0].executable;
  const setNode = auditCommit(fromSet, set.draft).nodes[0].executable;
  expect(handNode.clauses[0].choices).toEqual([
    { kind: 'option', choiceKey: 'origin', optionKey: 'hand' },
  ]);
  expect(setNode.clauses[0].choices).toEqual([
    { kind: 'option', choiceKey: 'origin', optionKey: 'spellTrap' },
  ]);
  const [choice, applied, skipped] = handNode.clauses;
  const wrongKey = { ...handNode, clauses: [
    { ...choice, choices: setNode.clauses[0].choices },
    { ...skipped, clauseKey: 'hand' },
    { ...applied, clauseKey: 'spellTrap' },
  ] };
  const [pickEffect, pickSlot] = hand.draft.answers;
  auditRefusal(fromHand, draftWith(request, pickEffect, select('spellTrap'), pickSlot),
    'draft-answer-invalid', wrongKey, 'selector-mismatch');
});

it('[C84.Question.ClauseStatus] [C84.Filter.RequiresApplied] skips a dependent operation when its optional prerequisite was skipped', () => {
  const effect = definition([
    clause('optional', { kind: 'payLifePoints', payer: 'actor', amount: 100 },
      { isMandatory: false }),
    clause('dependent', { kind: 'payLifePoints', payer: 'actor', amount: 200 },
      { requiresApplied: 'optional' }),
  ]);
  const route = withEffects(scene(), effect);
  const request = { kind: 'activation', source: route.state.cards[0].instanceId } as const;
  const initial = startMoveDraft(request);
  const draft = answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id));
  expect(auditRead(route, draft)).toMatchObject({ kind: 'clauseStatus',
    candidates: [{ id: 'apply' }, { id: 'skip' }] });
  const applied = auditCommit(route, answerMoveDraft(draft, select('apply')));
  const skipped = auditCommit(route, answerMoveDraft(draft, select('skip')));
  expect(applied.state.players.self.lifePoints).toBe(7700);
  expect(skipped.state.players.self.lifePoints).toBe(8000);
  const { executable } = skipped.nodes[0];
  expect(executable.clauses.map(row => row.status)).toEqual(['skipped', 'skipped']);
  expect(applyNode(route.state, { ...executable, clauses: [executable.clauses[0],
    applied.nodes[0].executable.clauses[1]] }, route.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-outcome-invalid' },
  });
});

it('[C84.Question.Cards] [C84.Filter.AnswerSelection] [C84.Filter.CostZone] [C84.Filter.Selector] binds a one-card discard to a current hand candidate and refuses a graveyard copy', () => {
  const selector = { ...hand, konamiIds: [90001] };
  const cost = clause('discard', { kind: 'move', reason: 'discard', cause: 'cost',
    selector, to: 'graveyard' }, { choices: [selectorChoice('payment', selector)] });
  const effect = definition([cost]);
  const start = withEffects(scene(undefined, [90001]), effect);
  const [source, payment, wrong] = start.state.cards;
  const grave = start.state.cards.find(card => card.location.zone === 'deck')!;
  const route = prepareCard(start, grave.instanceId, { zone: 'graveyard', player: 'self' });
  const request = { kind: 'activation', source: source.instanceId } as const;
  const initial = startMoveDraft(request);
  const selected = answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id));
  const prompt = auditRead(route, selected);
  expect(prompt.kind).toBe('cards');
  expect(prompt.candidates.map(row => row.id)).not.toContain(grave.instanceId);
  expect(prompt.candidates.find(row => row.id === wrong.instanceId)).toMatchObject({
    diagnostic: { code: 'selector-mismatch', status: '条件を満たさない' },
  });
  const after = auditCommit(route, answerMoveDraft(selected, select(payment.instanceId)));
  const { executable } = after.nodes[0];
  const outcome = executable.clauses[0];
  const move = outcome.operations[0];
  if (move.kind !== 'move') throw Error('Expected discard');
  expect(move.card).toEqual(at(payment));
  for (const [candidate, composerCode] of [[route.state.cards.find(card =>
    card.instanceId === grave.instanceId)!, 'draft-answer-invalid'], [wrong, 'selector-mismatch']] as const) {
    auditRefusal(route, answerMoveDraft(selected, select(candidate.instanceId)), composerCode,
      { ...executable, clauses: [{ ...outcome, choices: [{ kind: 'cards', choiceKey: 'payment',
        cards: [candidate.instanceId] }], operations: [{ ...move, card: at(candidate) }] }] },
      'selector-mismatch');
  }
  for (const [ids, code] of [[[], 'clause-quantity-invalid'],
    [[payment.instanceId, payment.instanceId], 'clause-choice-invalid']] as const) {
    auditRefusal(route, answerMoveDraft(selected, select(...ids)), 'draft-answer-invalid',
      { ...executable, clauses: [{ ...outcome, choices: [{ kind: 'cards',
        choiceKey: 'payment', cards: ids }] }] }, code);
  }
});

it('[C84.Question.Targets] [C84.Filter.Targets] pins the selected opposing monster and refuses an otherwise matching friendly target', () => {
  const selector: Selector = { side: 'other', zones: ['monster'], face: 'up' };
  const effect = definition([clause('target', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1 }],
  })]);
  const start = withEffects(scene(), effect);
  const [source, friendly, opposing] = start.state.cards;
  const route = prepareCard(prepareCard(start, friendly.instanceId, fieldMonster(0)),
    opposing.instanceId, fieldMonster(0, 'opponent'));
  const initial = draftWith({ kind: 'activation', source: source.instanceId });
  const draft = answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id));
  expect(auditRead(route, draft).kind).toBe('targets');
  const after = auditCommit(route, answerMoveDraft(draft, select(opposing.instanceId)));
  expect(after.state.chain?.links[0].activationChoices).toMatchObject([
    { choices: [{ kind: 'targets', cards: [opposing.instanceId] }] },
  ]);
  const { executable } = after.nodes[0];
  const entry = executable.clauses[0];
  auditRefusal(route, answerMoveDraft(draft, select(friendly.instanceId)), 'selector-mismatch',
    { ...executable, clauses: [{ ...entry, choices: [{ kind: 'targets', choiceKey: 'target',
      cards: [friendly.instanceId] }] }] }, 'selector-mismatch');
});

it('[C84.Request.Resolution] [C84.Filter.ResolveNewest] [C84.Complete.Resolution] [C84.Complete.Pass] [C84.Complete.CloseChain] resolves newest first and uses the acting player of each link', () => {
  const first = definition([]);
  const reply = definition([], { konamiId: 90006,
    timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const start = withEffects(scene([90001, 90006, 90002, 90003, 90004]), first, reply);
  const [one, two] = start.state.cards;
  const route = prepareCard(start, two.instanceId, fieldMonster(0, 'opponent'));
  const active = auditCommit(route, inspectAction(route,
    { kind: 'activation', source: one.instanceId }).draft);
  const responding = { kind: 'activation', actor: 'opponent', source: two.instanceId } as const;
  const chained = auditCommit(active, inspectAction(active, responding).draft);
  const [older, newer] = chained.state.chain!.links.map(row => row.link);
  const resolved = auditCommit(chained, startMoveDraft({ kind: 'resolution' }));
  expect(resolved.state.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  const [pass, node] = resolved.nodes.slice(-2).map(row => row.executable);
  expect(pass).toMatchObject({ actor: 'opponent', lifecycle: { kind: 'pass' } });
  const unchanged = structuredClone(chained.state);
  expect(applyNode(chained.state, { ...pass, actor: 'self' }, chained.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'pass-actor-invalid' } });
  expect(applyNode(chained.state, { ...node, parentId: pass.parentId }, chained.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'resolution-order-invalid' } });
  expect(chained.state).toEqual(unchanged);
  expect(node).toMatchObject({ actor: 'opponent', lifecycle: { kind: 'resolve', linkId: newer.id } });
  const draft = startMoveDraft({ kind: 'resolution', linkId: older.id });
  expect(commitMoveDraft(chained, draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'draft-link-missing' } });
  const passed = valueOf(applyNode(chained.state, pass, chained.catalog));
  const lifecycle = node.lifecycle;
  if (lifecycle.kind !== 'resolve') throw Error('Expected resolution');
  expect(applyNode(passed, { ...node, actor: 'self', versions: { ...node.versions,
    definitions: [reference(first)] }, lifecycle: { ...lifecycle, linkId: older.id } },
  chained.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'resolution-order-invalid' } });
  const closed = auditCommit(resolved, startMoveDraft({ kind: 'resolution' }));
  expect(closed.nodes.slice(-2).map(row => row.executable.lifecycle.kind))
    .toEqual(['resolve', 'closeChain']);
  expect(closed.state.chain).toBeNull();
  expect(closed.state.window?.kind).toBe('afterChain');
  const close = closed.nodes.at(-1)!.executable;
  expect(applyNode(resolved.state, { ...close, parentId: node.id }, chained.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'chain-close-invalid' } });
});

it('[C84.Complete.AuthoredManual] keeps an unsupported authored passage manual and checks its notes', () => {
  const effect = definition([{ key: 'review', phase: 'activation', capability: 'unsupported',
    choices: [], isMandatory: true, evidenceId: 'evidence', sourceText: '検証用の処理' }]);
  const route = withEffects(scene(), effect);
  const initial = draftWith({ kind: 'activation', source: route.state.cards[0].instanceId });
  const draft = answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id));
  expect(auditRead(route, draft)).toMatchObject({ kind: 'manualClause', code: 'manual-required' });
  const after = auditCommit(route, finishManual.reduce(answerMoveDraft, draft));
  const node = after.nodes[0];
  expect(node.historical.judgment.status).toBe('自動判定未対応');
  expect(node.executable.processing).toMatchObject({ mode: 'manual',
    manualClauses: [{ clauseKey: 'review' }] });
  const forged = { ...node.executable, processing: { mode: 'automatic' as const } };
  expect(applyNode(route.state, forged, route.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'manual-required' },
  });
});

it('[C84.Filter.ActivationCondition] keeps a disproved condition in the effect list with the matching core diagnostic', () => {
  const effect = definition([], { conditions: [{ kind: 'present', minimum: 1,
    selector: { zones: ['monster'], face: 'up', side: 'other' } }] });
  const route = withEffects(scene(), effect);
  const [source, monster] = route.state.cards;
  const request = { kind: 'activation', source: source.instanceId } as const;
  const candidate = auditRead(route, startMoveDraft(request)).candidates[0];
  expect(candidate.diagnostic).toMatchObject({ code: 'activation-condition-unmet',
    status: '条件を満たさない' });
  const draft = draftWith(request, select(candidate.id));
  auditRefusal(route, draft, 'activation-condition-unmet',
    directActivation(route.state, source.instanceId, effect), 'activation-condition-unmet');
  const valid = prepareCard(route, monster.instanceId, fieldMonster(0, 'opponent'));
  const after = auditCommit(valid, draft);
  expect(after.nodes[0].historical.judgment.status).toBe('合法');
});

it('[C84.Filter.ActivationFaceUp] [C84.Filter.SetActivationSlot] preserves the Set occurrence when activating and refuses the same face-up Spell', () => {
  const effect = { ...spellTrapActivation(90002, 'spellTrap', 'open'),
    requiresSourceCleanup: true };
  const start = withEffects(scene(), effect);
  const spell = start.state.cards[2];
  const set = prepareCard(start, spell.instanceId, fieldSpellTrap(2, 'down'), 1);
  const request = { kind: 'activation', source: spell.instanceId } as const;
  const selection = inspectAction(set, request);
  expect(selection.questions.map(row => row.kind)).toEqual(['effect']);
  const active = auditCommit(set, selection.draft);
  const node = active.nodes[0].executable;
  const placement = node.clauses[0].operations[0];
  if (placement.kind !== 'move' || placement.replacedBy || placement.to.zone !== 'spellTrap') {
    throw Error('Expected Spell');
  }
  expect(placement.to).toMatchObject({ face: 'up', slot: 2,
    occurrenceId: fieldSpellTrap(2, 'down').occurrenceId });
  expect(applyNode(set.state, { ...node, clauses: [{ ...node.clauses[0],
    operations: [{ kind: 'move', card: placement.card, cause: placement.cause,
      reason: placement.reason, to: { ...placement.to, zone: 'spellTrap', slot: 1 } }],
  }] }, start.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'set-slot-invalid' } });
  const alreadyUp = prepareCard(start, spell.instanceId, fieldSpellTrap(2, 'up'));
  const lifecycle = node.lifecycle;
  if (lifecycle.kind !== 'activate') throw Error('Expected activation');
  const source = at(alreadyUp.state.cards[2]);
  auditRefusal(alreadyUp, selection.draft, 'card-activation-face-up', {
    ...node, lifecycle: { ...lifecycle, link: { ...lifecycle.link, source } },
    clauses: [{ ...node.clauses[0], operations: [{ ...placement, card: source }] }],
  }, 'card-activation-face-up');
});

it('[C84.Filter.ActivationHand] refuses an otherwise identical reserved hand source', () => {
  const effect = definition([]);
  const start = withEffects(scene(), effect);
  const blocked = withEffects(scene(undefined, undefined, [0]), effect);
  const source = start.state.cards[0].instanceId;
  const initial = draftWith({ kind: 'activation' });
  expect(auditRead(start, initial).candidates.find(row => row.id === source)?.diagnostic)
    .toBeUndefined();
  expect(auditRead(blocked, initial).candidates.find(row => row.id === source)?.diagnostic)
    .toMatchObject({ code: 'reserved-hand-choice' });
  const choosing = answerMoveDraft(initial, select(source));
  const draft = answerMoveDraft(choosing, select(auditRead(start, choosing).candidates[0].id));
  const after = auditCommit(start, draft);
  auditRefusal(blocked, draft, 'reserved-hand-choice', after.nodes[0].executable,
    'reserved-hand-choice');
});

it('[C84.Filter.FixedSource] binds an effect-source choice to the announcing copy', () => {
  const selector: Selector = { zones: ['spellTrap'], side: 'actor', relation: 'effectSource' };
  const cardActivation = spellTrapActivation(90002, 'hand', 'open');
  const effect = { ...cardActivation, clauses: [...cardActivation.clauses,
    clause('bind', { kind: 'choose' }, { choices: [selectorChoice('only-source', selector)] })],
  };
  const base = withEffects(scene([90002, 90002, 90001, 90003, 90004]), effect);
  const [source, copy] = base.state.cards;
  const route = prepareCard(base, copy.instanceId, fieldSpellTrap(0, 'up'));
  const action = inspectAction(route, { kind: 'activation', source: source.instanceId },
    question => question.kind === 'slot' ? select('spellTrap/self/1') : undefined);
  expect(action.questions.map(row => row.kind)).toEqual(['effect', 'slot']);
  const after = auditCommit(route, action.draft);
  const node = after.nodes[0].executable;
  const [place, entry] = node.clauses;
  expect(entry.choices).toMatchObject([{ kind: 'cards', cards: [source.instanceId] }]);
  auditRefusal(route, answerMoveDraft(action.draft, select(copy.instanceId)), 'draft-answer-invalid',
    { ...node, clauses: [place, { ...entry, choices: [{ kind: 'cards', choiceKey: 'only-source',
      cards: [copy.instanceId] }] }] }, 'selector-mismatch');
});

it('[C84.Filter.ActivationEffect] keeps continuous definitions out of the effect question', () => {
  const effect = definition([]);
  const continuous = definition([], { effectKey: 'continuous',
    timing: { opportunity: 'continuous', phases: ['main1'] } });
  const base = withEffects(scene(), effect, continuous);
  const source = base.state.cards[0].instanceId;
  const route = prepareCard(base, source, fieldMonster(0));
  const initial = draftWith({ kind: 'activation', source });
  expect(auditRead(route, initial).candidates.map(row => row.effect)).toEqual([reference(effect)]);
  auditCommit(route, answerMoveDraft(initial, select(auditRead(route, initial).candidates[0].id)));
  auditRefusal(route, answerMoveDraft(initial, select(JSON.stringify([source, reference(continuous)]))),
    'draft-answer-invalid', directActivation(route.state, source, continuous), 'effect-timing-invalid');
});

it('[C84.Filter.RevealBound] binds a later reveal to the card selected for that effect', () => {
  const effect = definition([
    clause('select', { kind: 'choose' }, { choices: [selectorChoice('card', hand)] }),
    clause('reveal', { kind: 'reveal', selector: hand, recipient: 'other' },
      { requiresApplied: 'select', subjectChoice: 'card' }),
  ]);
  const route = withEffects(scene(), effect);
  const [source, first, second] = route.state.cards;
  const opening = inspectAction(route, { kind: 'activation', source: source.instanceId },
    question => question.kind === 'cards' ? select(first.instanceId) : undefined);
  expect(opening.questions.map(row => row.kind)).toEqual(['effect', 'cards']);
  const after = auditCommit(route, opening.draft);
  const { executable } = after.nodes[0];
  const [chosen, revealed] = executable.clauses;
  expect(revealed.operations).toEqual([{ kind: 'reveal', card: at(first), toPlayer: 'opponent' }]);
  expect(applyNode(route.state, { ...executable, clauses: [chosen, { ...revealed,
    operations: [{ kind: 'reveal', card: at(second), toPlayer: 'opponent' }],
  }] }, route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid' } });
});
