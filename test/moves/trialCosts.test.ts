import { expect, it } from 'vitest';
import { applyNode, type ClauseOutcome } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, graflare } from '../fixtures/routes/artmageScenario';
import { runMedius } from '../fixtures/trials/medius';
import { directActivation } from '../rulesLedger/activationAuditScene';
import { drawOne, prepareIgnition } from '../rulesLedger/activationApplicabilityScene';
import { inspectAction } from './chainScene';
import { at, clause, hand, question, select, selectorChoice } from './draftScene';
import { instance } from './routeChoices';

const discard = clause('pay', {
  kind: 'move', selector: hand, to: 'graveyard', reason: 'discard', cause: 'cost',
});

it('T127 refuses the T1-S10 activation lock before the Academy discard question', () => {
  const { session } = runMedius().baseline;
  const source = instance(session, academy);
  const action = session.actions[9];
  const [pass, activation] = action.nodeIds.map(id =>
    session.nodes.find(node => node.executable.id === id)!.executable);
  expect(pass.lifecycle.kind).toBe('pass');
  if (activation.lifecycle.kind !== 'activate') throw Error('Expected T1-S10');
  const state = valueOf(applyNode(action.before, pass, session.catalog));
  const route = { ...session, state, actions: session.actions.slice(0, 9),
    nodes: session.nodes.slice(0, session.nodes.findIndex(row => row.executable === activation)) };
  const payment = session.opening.hand[1].card.instanceId;
  const request = { kind: 'activation', source } as const;
  const legal = inspectAction(route, request, input => {
    if (input.kind === 'effect') return select(input.candidates.find(row =>
      row.effect?.effectKey === 'declare-and-search')!.id);
    if (input.kind === 'operand') return select(payment);
    if (input.kind === 'declareName') return { kind: 'name', konamiId: graflare };
  });
  expect(legal.questions.map(row => row.kind)).toEqual(['effect', 'operand', 'declareName']);
  expect(commitMoveDraft(route, legal.draft).kind).toBe('complete');
  expect(applyNode(state, activation, session.catalog).ok).toBe(true);
  const lock = { id: 'restriction:lock', player: 'self', startsAt: pass.id,
    source: activation.lifecycle.link.source, definition: {
      key: 'lock', starts: 'application', duration: 'endOfTurn', action: 'activate',
      forbidden: { side: 'actor', zones: ['fieldSpell'] },
    } } as const;
  const locked = { ...route, state: { ...state, restrictions: [...state.restrictions, lock] } };
  const before = structuredClone(locked.state);
  const draft = answerMoveDraft(startMoveDraft(request), legal.draft.answers[0]);
  const diagnostic = { code: 'restriction-violated' };
  const refusal = { kind: 'refusal', diagnostic, preview: { operations: [] } };
  expect(readMoveDraft(locked, draft)).toMatchObject(refusal);
  expect(commitMoveDraft(locked, draft)).toMatchObject(refusal);
  expect(applyNode(locked.state, activation, locked.catalog)).toMatchObject({ ok: false, diagnostic });
  expect(locked.state).toEqual(before);
}, 15_000);

it('T127 refuses a disproved draw contract before requesting the discard', () => {
  for (const deck of [[90006], []]) {
    const { ready, source, effect } = prepareIgnition([discard, drawOne], {
      activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
        requirement: { kind: 'process', clauseKey: 'draw' } },
    }, deck);
    const payment = ready.state.cards[1];
    const before = structuredClone(ready.state);
    const action = inspectAction(ready, { kind: 'activation', source }, input =>
      input.kind === 'operand' ? select(payment.instanceId) : undefined);
    const node = directActivation(ready.state, source, effect, 'self', [{
      clauseKey: 'pay', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', cause: 'cost', reason: 'discard',
        card: at(payment), to: { zone: 'graveyard', player: 'self' } }],
    }]);
    const direct = applyNode(ready.state, node, ready.catalog);
    const composed = commitMoveDraft(ready, action.draft);
    if (deck.length) {
      expect(action.questions.map(row => row.kind)).toEqual(['effect', 'operand']);
      expect(composed.kind).toBe('complete');
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      expect(action.questions.map(row => row.kind)).toEqual(['effect']);
      const diagnostic = { code: 'activation-applicability-unmet' };
      const refusal = { kind: 'refusal', diagnostic, preview: { operations: [] } };
      expect(action.read).toMatchObject(refusal);
      expect(composed).toMatchObject(refusal);
      expect(direct).toMatchObject({ ok: false, diagnostic });
    }
    expect(ready.state).toEqual(before);
  }
});

it.each(['payment', 'target'] as const)('T127 waits for the decisive %s before committing a cost', kind => {
  const isTarget = kind === 'target';
  const target = clause('pick', { kind: 'choose' }, {
    choices: [{ ...selectorChoice('card', hand), kind: 'targets' }],
  });
  const process = clause('summon', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: [isTarget ? 'hand' : 'graveyard'], konamiIds: [90006] } },
  { phase: 'resolution' });
  const { ready, effect, source } = prepareIgnition(isTarget ? [target, discard, process] : [discard, process], {
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'], requirement: {
      kind: 'process', clauseKey: 'summon', at: 'afterCosts', binding: isTarget
        ? { kind, clauseKey: 'pick', choiceKey: 'card' } : { kind, clauseKey: 'pay' },
    } },
  });
  const before = structuredClone(ready.state);
  const start = startMoveDraft({ kind: 'activation', source });
  const selected = answerMoveDraft(start, select(question(ready, start).candidates[0].id));
  expect(readMoveDraft(ready, selected)).toMatchObject({ kind: 'question',
    question: { kind: isTarget ? 'targets' : 'operand' }, preview: { operations: [] } });
  for (const index of [1, 2]) {
    const card = ready.state.cards[index];
    const payment = isTarget ? ready.state.cards[3] : card;
    const choice = answerMoveDraft(selected, select(card.instanceId));
    const draft = isTarget ? answerMoveDraft(choice, select(payment.instanceId)) : choice;
    const clauses: ClauseOutcome[] = [];
    if (isTarget) clauses.push({ clauseKey: 'pick', phase: 'activation', status: 'applied',
      choices: [{ kind: 'targets', choiceKey: 'card', cards: [card.instanceId] }], operations: [] });
    clauses.push({ clauseKey: 'pay', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', cause: 'cost', reason: 'discard',
        card: at(payment), to: { zone: 'graveyard', player: 'self' } }] });
    const direct = applyNode(ready.state, directActivation(ready.state, source, effect, 'self', clauses),
      ready.catalog);
    const composed = commitMoveDraft(ready, draft);
    if (index === 1) {
      expect(composed.kind).toBe('complete');
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      const diagnostic = { code: 'activation-applicability-unmet' };
      expect(direct).toMatchObject({ ok: false, diagnostic });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
      expect(readMoveDraft(ready, draft)).toMatchObject({ kind: 'refusal', diagnostic,
        preview: { operations: [] } });
    }
    expect(ready.state).toEqual(before);
  }
});
