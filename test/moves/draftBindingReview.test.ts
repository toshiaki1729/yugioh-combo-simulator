import { expect, it } from 'vitest';
import { applyOperations, createFieldOccurrenceId, type RecordedOperation, type Selector } from '../../src/core';
import { answerMoveDraft, backMoveDraft, commitMoveDraft, readMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { graveyard, move, summon } from '../core/helpers/reducerBoards';
import { activating, clause, commitPhase, deck, definition, drive, effectResult, hand,
  pending, question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { fillMonsters, scene } from './scene';

const search = { kind: 'move', selector: deck, to: 'hand', reason: 'addToHand', cause: 'effect' } as const;
const reveal = { kind: 'reveal', selector: hand, recipient: 'other' } as const;
const payment = { kind: 'payLifePoints', amount: 100, payer: 'actor' } as const;

it('binds the reveal choice and operation to the changed search result', () => {
  const route = pending([clause('search', search, { choices: [selectorChoice('wanted', deck, 2)] }),
    clause('show', reveal, { requiresApplied: 'search', choices: [selectorChoice('shown', hand, 2)] })],
    scene(undefined, [90001, 90001]));
  const [first, second] = route.opening.remaining.main.map(card => card.instanceId);
  const existing = route.state.cards[0].instanceId;
  const choose = answerMoveDraft(resolving(), select('apply'));
  const both = answerMoveDraft(choose, select(first, second));
  expect(question(route, both)).toMatchObject({ kind: 'cards', minimum: 2, maximum: 2 });
  expect(readMoveDraft(route, answerMoveDraft(both, select(first)))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  const changed = answerMoveDraft(backMoveDraft(both), select(second));
  expect(question(route, changed).candidates.map(card => card.id)).toEqual([second]);
  const wrong = answerMoveDraft(changed, select(existing));
  expect(readMoveDraft(route, wrong)).toMatchObject({ kind: 'refusal', draft: wrong,
    diagnostic: { code: 'draft-answer-invalid' } });
  const completed = drive(route, backMoveDraft(wrong), () => select(second));
  const record = effectResult(completed.result);
  expect(record.clauses[1]).toMatchObject({ choices: [{ choiceKey: 'shown', kind: 'cards', cards: [second] }],
    operations: [{ kind: 'reveal', card: { instanceId: second, location: { zone: 'hand' } } }] });
  expect(commitPhase(route, record).state.cards).toEqual(completed.preview.state.cards);
});

it('offers only the added copy for a reveal choice after a partial search', () => {
  const route = pending([clause('search', search, { choices: [selectorChoice('wanted', deck, 2)] }),
    clause('show', reveal, { requiresApplied: 'search', choices: [selectorChoice('shown', hand, 2)] })],
    scene(undefined, [90001, 90001]));
  const copies = route.opening.remaining.main.map(card => card.instanceId);
  const completed = drive(route, resolving(), prompt => {
    if (prompt.kind === 'clauseStatus') return select('partial');
    if (prompt.kind === 'partialCards') return select(copies[1]);
    if (prompt.choiceKey === 'wanted') return select(...copies);
    expect(prompt).toMatchObject({ kind: 'cards', choiceKey: 'shown', minimum: 1, maximum: 1 });
    expect(prompt.candidates.map(card => card.id)).toEqual([copies[1]]);
    return select(copies[1]);
  });
  const record = effectResult(completed.result);
  expect(record.clauses).toMatchObject([{ status: 'failed', choices: [{ cards: copies }] },
    { status: 'applied', choices: [{ cards: [copies[1]] }],
      operations: [{ kind: 'reveal', card: { instanceId: copies[1] } }] }]);
  expect(commitPhase(route, record).state.cards).toEqual(completed.preview.state.cards);
});

it.each(['searched', 'shown'])('keeps the field choice independent of reveal subject %s', subjectChoice => {
  const base = scene();
  const monster = base.state.cards[0].instanceId;
  const fieldChoice = selectorChoice('onField', { side: 'actor', zones: ['monster'] });
  const choices = subjectChoice === 'shown' ? [fieldChoice, selectorChoice('shown', hand)] : [fieldChoice];
  const route = pending([clause('search', search, { choices: [selectorChoice('searched', deck)] }),
    clause('show', reveal, { requiresApplied: 'search', subjectChoice, choices })], fillMonsters(base, [monster]));
  const copy = route.opening.remaining.main[1].instanceId;
  const completed = drive(route, resolving(), prompt => {
    if (prompt.kind !== 'cards') return;
    if (prompt.choiceKey === 'onField') return select(monster);
    if (prompt.choiceKey === 'shown') expect(prompt.candidates.map(card => card.id)).toEqual([copy]);
    return select(copy);
  });
  const field = completed.questions.find(prompt => prompt.choiceKey === 'onField')!;
  expect(field.candidates.filter(card => card.match === 'matches').map(card => card.id)).toEqual([monster]);
  const record = effectResult(completed.result);
  expect(record.clauses[1].choices).toEqual(choices.map(choice => ({ kind: 'cards', choiceKey: choice.key,
    cards: [choice.key === 'onField' ? monster : copy] })));
  expect(record.clauses[1].operations).toMatchObject([{ kind: 'reveal', card: { instanceId: copy } }]);
  expect(commitPhase(route, record).state.cards).toEqual(completed.preview.state.cards);
});

it.each([1, 2])('binds a partial reveal to the remaining searched copy with choice maximum %i', maximum => {
  const route = pending([clause('search', search, { choices: [selectorChoice('searched', deck, 2)] }),
    clause('send', { kind: 'move', selector: hand, to: 'graveyard', reason: 'send', cause: 'effect' },
      { choices: [selectorChoice('leaves', hand)] }),
    clause('show', { kind: 'reveal', selector: hand }, { requiresApplied: 'search',
      choices: [selectorChoice('shown', hand, maximum)] })], scene(undefined, [90001, 90001]));
  const [left, remaining] = route.opening.remaining.main.map(card => card.instanceId);
  const completed = drive(route, resolving(), prompt => {
    if (prompt.kind === 'clauseStatus' && prompt.clauseKey === 'show') return select('partial');
    if (prompt.kind === 'recipient') return select('opponent');
    if (prompt.kind !== 'cards') return;
    if (prompt.choiceKey === 'searched') return select(left, remaining);
    if (prompt.choiceKey === 'leaves') return select(left);
    return select(remaining);
  });
  const shown = completed.questions.find(prompt => prompt.choiceKey === 'shown')!;
  expect(shown).toMatchObject({ kind: 'cards', minimum: 1, maximum });
  expect(shown.candidates.filter(card => card.match === 'matches').map(card => card.id)).toEqual([remaining]);
  const record = effectResult(completed.result);
  expect(record.clauses[2]).toMatchObject({ status: 'failed',
    choices: [{ kind: 'cards', choiceKey: 'shown', cards: [remaining] }],
    operations: [{ kind: 'reveal', card: { instanceId: remaining, location: { zone: 'hand' } } }] });
  expect(commitPhase(route, record).state.cards).toEqual(completed.preview.state.cards);
});

it('uses the earlier subject choice as the candidate for a partial reveal', () => {
  const route = pending([clause('search', search, { choices: [selectorChoice('searched', deck, 2)] }),
    clause('select', { kind: 'choose' }, { choices: [selectorChoice('picked', hand)] }),
    clause('show', { kind: 'reveal', selector: hand }, { requiresApplied: 'search', subjectChoice: 'picked' })],
    scene(undefined, [90001, 90001]));
  const copies = route.opening.remaining.main.map(card => card.instanceId);
  const completed = drive(route, resolving(), prompt => {
    if (prompt.kind === 'clauseStatus' && prompt.clauseKey === 'show') return select('partial');
    if (prompt.kind === 'cards') return prompt.choiceKey === 'searched' ? select(...copies) : select(copies[1]);
    if (prompt.kind === 'partialCards') {
      expect(prompt).toMatchObject({ minimum: 1, maximum: 1, candidates: [{ id: copies[1] }] });
      return select(copies[1]);
    }
    if (prompt.kind === 'recipient') return select('opponent');
  });
  const record = effectResult(completed.result);
  expect(record.clauses[2]).toMatchObject({ status: 'failed', choices: [],
    operations: [{ kind: 'reveal', card: { instanceId: copies[1] } }] });
  expect(commitPhase(route, record).state.cards).toEqual(completed.preview.state.cards);
});

it.each([
  ['negateActivation', 'activationNegated', 'link-activation-negated'],
  ['negateEffect', 'effectNegated', 'link-effect-negated'],
  ['negateInstance', 'instanceNegated', 'instance-effects-negated'],
  ['departed', 'instanceNegated', 'instance-effects-negated'],
] as const)('skips resolution questions and operations after %s', (mode, resolution, code) => {
  const base = scene();
  const source = base.state.cards[0].instanceId;
  const route = pending([clause('cost', payment), clause('show', reveal, {
    isMandatory: false, choices: [selectorChoice('chosen', hand)] }),
    { key: 'manual', phase: 'resolution', isMandatory: true, choices: [],
      capability: 'unsupported', evidenceId: 'evidence', sourceText: '手札を墓地へ送ります。' }], fillMonsters(base, [source]));
  const card = route.state.cards.find(card => card.instanceId === source)!;
  if (card.location.zone !== 'monster') throw Error('Expected a monster on the field');
  const linkId = route.state.chain!.links[0].link.id;
  const occurrence = { instanceId: source, occurrenceId: card.location.occurrenceId };
  const changes: RecordedOperation[] = mode === 'negateActivation' || mode === 'negateEffect'
    ? [{ kind: mode, linkId }] : [{ kind: 'negateInstance', occurrence, duration: 'endOfTurn' }];
  if (mode === 'departed') changes.push(move(card, graveyard, 'destroy', 'effect'));
  const state = valueOf(applyOperations(route.state, changes, { catalog: route.catalog, nodeId: 'node:response' }));
  const ready = { ...route, state };
  const result = readMoveDraft(ready, resolving());
  expect(result.kind).toBe('complete');
  if (result.kind !== 'complete') throw Error('Expected a question-free resolution');
  const record = effectResult(result.result);
  expect(record.clauses).toEqual(['cost', 'show', 'manual'].map(clauseKey => ({
    clauseKey, phase: 'resolution', status: 'skipped', code, reason: expect.any(String),
    choices: [], operations: [],
  })));
  expect(result.preview.operations).toEqual([]);
  const committed = commitPhase(ready, record);
  expect(committed.state.chain!.links[0]).toMatchObject({ status: 'resolved', resolution });
  expect(committed.state.players).toEqual(state.players);
  expect(committed.state.cards).toEqual(state.cards);
  const closed = commitMoveDraft(ready, resolving());
  if (closed.kind !== 'complete') throw Error('Expected completed resolution');
  expect(closed.session.state.window?.kind).toBe('afterChain');
  expect(result.preview.state).toEqual(closed.session.state);
});

it.each([false, true])('follows the targeted occurrence through its prerequisites (returned: %s)', returned => {
  const base = scene();
  const target = base.state.cards[1].instanceId;
  const field: Selector = { side: 'actor', zones: ['monster'] };
  const effect = definition([clause('select', { kind: 'choose' }, {
    choices: [{ ...selectorChoice('target', field), kind: 'targets' }] }),
    clause('send', { kind: 'move', selector: field, to: 'graveyard', reason: 'send', cause: 'effect' },
      { phase: 'resolution', subjectChoice: 'target' }),
    clause('show', { ...reveal, selector: { side: 'actor', zones: ['graveyard'] } },
      { phase: 'resolution', requiresApplied: 'send', subjectChoice: 'target' })],
    { timing: { opportunity: 'response', phases: ['main1'] } });
  const start = withEffects(fillMonsters(base, [target]), effect);
  const activation = drive(start, activating(start), q => q.kind === 'targets' ? select(target) : undefined);
  const route = commitPhase(start, effectResult(activation.result));
  const card = route.state.cards.find(card => card.instanceId === target)!;
  expect(route.state.chain!.links[0].activationChoices![0].targetLocations).toEqual([
    { instanceId: target, location: card.location }]);
  if (!returned) {
    const applied = drive(route, resolving());
    const record = effectResult(applied.result);
    expect(record.clauses[1]).toMatchObject({ status: 'applied', operations: [
      { kind: 'reveal', card: { instanceId: target, location: graveyard } }] });
    expect(commitPhase(route, record).state.cards).toEqual(applied.preview.state.cards);
    return;
  }
  if (card.location.zone !== 'monster') throw Error('Expected the original field occurrence');
  const nodeId = 'node:response';
  const placement = { ...card.location, occurrenceId: createFieldOccurrenceId(nodeId, 0, target) };
  const state = valueOf(applyOperations(route.state, [move(card, graveyard, 'send', 'effect'),
    summon({ instanceId: target, location: graveyard }, placement, 'special')], { catalog: route.catalog, nodeId }));
  const ready = { ...route, state };
  const attempt = answerMoveDraft(resolving(), select('apply'));
  expect(readMoveDraft(ready, attempt)).toMatchObject({ kind: 'refusal', preview: { operations: [] },
    diagnostic: { code: 'target-occurrence-mismatch', clauseKey: 'send' } });
  const changed = drive(ready, backMoveDraft(attempt), () => select('fail'));
  const record = effectResult(changed.result);
  expect(record.clauses[0]).toMatchObject({ status: 'failed', operations: [] });
  expect(commitPhase(ready, record).state.cards).toEqual(state.cards);
});

it('records the local subject choice for a fully failed move', () => {
  const route = pending([clause('search', search, { subjectChoice: 'wanted',
    choices: [selectorChoice('wanted', deck), selectorChoice('other', hand)] })]);
  const [card] = route.opening.remaining.main;
  const failed = answerMoveDraft(resolving(), select('fail'));
  expect(question(route, failed)).toMatchObject({ kind: 'cards', choiceKey: 'wanted' });
  const record = effectResult(drive(route, failed, () => select(card.instanceId)).result);
  expect(record.clauses).toMatchObject([{ status: 'failed', operations: [],
    choices: [{ kind: 'cards', choiceKey: 'wanted', cards: [card.instanceId] }] }]);
  expect(commitPhase(route, record).state.cards).toEqual(route.state.cards);
});

it('can decline an optional presence check at open activation and commit the following clause', () => {
  const start = withEffects(scene(), definition([clause('presence', { kind: 'checkPresence',
    subject: 'respondedLink' }, { isMandatory: false }), clause('cost', payment)]));
  const initial = activating(start);
  const status = answerMoveDraft(initial, select(question(start, initial).candidates[0].id));
  expect(question(start, status)).toMatchObject({ kind: 'clauseStatus', candidates: [{ id: 'apply' }, { id: 'skip' }] });
  const attempted = answerMoveDraft(status, select('apply'));
  expect(readMoveDraft(start, attempted)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-no-candidate' } });
  const result = drive(start, backMoveDraft(attempted), () => select('skip'));
  const record = effectResult(result.result);
  expect(record.clauses).toMatchObject([{ status: 'skipped', code: 'optional-declined', operations: [] },
    { status: 'applied', operations: [{ kind: 'payLifePoints', amount: 100 }] }]);
  expect(commitPhase(start, record).state.players).toEqual(result.preview.state.players);
});

it('can decline a resolution presence check when there was no triggering source', () => {
  const route = pending([clause('presence', { kind: 'checkPresence', subject: 'triggerSource' },
    { isMandatory: false }), clause('cost', payment)]);
  const attempted = answerMoveDraft(resolving(), select('apply'));
  expect(readMoveDraft(route, attempted)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-no-candidate' } });
  const result = drive(route, backMoveDraft(attempted), q => q.clauseKey === 'presence' ? select('skip') : undefined);
  expect(commitPhase(route, effectResult(result.result)).state.players).toEqual(result.preview.state.players);
});

it('keeps a two-card reveal choice when only the remaining hand card is revealed (C1)', () => {
  const material = { side: 'actor', zones: ['hand', 'graveyard'] } as const;
  const route = pending([clause('search', search, { choices: [selectorChoice('wanted', deck, 2)] }),
    clause('send', { kind: 'move', selector: hand, to: 'graveyard', reason: 'send', cause: 'effect' },
      { choices: [selectorChoice('leaves', hand)] }),
    clause('show', { kind: 'reveal', selector: hand }, { requiresApplied: 'search', choices: [
      { ...selectorChoice('shown', material, 2), minimum: 2 }] })], scene(undefined, [90001, 90001]));
  const ids = route.opening.remaining.main.map(card => card.instanceId);
  const result = drive(route, resolving(), q => {
    if (q.kind === 'clauseStatus' && q.clauseKey === 'show') return select('partial');
    if (q.kind === 'partialCards') return select(ids[1]);
    if (q.kind === 'recipient') return select('opponent');
    if (q.kind === 'cards') return q.choiceKey === 'leaves' ? select(ids[0]) : select(...ids);
  });
  const record = effectResult(result.result);
  expect(record.clauses[2]).toMatchObject({ status: 'failed', choices: [{ cards: ids }],
    operations: [{ kind: 'reveal', card: { instanceId: ids[1] } }] });
  expect(commitPhase(route, record).state.cards).toEqual(result.preview.state.cards);
});
