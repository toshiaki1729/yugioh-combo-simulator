import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, readMoveDraft } from '../../src/moves';
import { at, select } from '../moves/draftScene';
import { scene } from './basicAuditScene';
import { fieldMonster, prepareCard } from './activationAuditScene';
import { auditCommit, auditNotes, auditRead, auditRefusal, draftWith,
  finishManual } from './composerAuditScene';

it('[C84.Request.ManualActivation] [C84.Question.ManualClause] [C84.Question.ManualNotes] [C84.Question.MoveCause] [C84.Question.MoveReason] [C84.Filter.ManualNotes] [C84.Filter.ManualPreview] [C84.Complete.ManualActivation] records a discarded hand cost as described and checks the reason, reservation, and evidence', () => {
  const base = scene();
  const [source, payment] = base.state.cards;
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  expect(auditRead(base, draftWith(request)).kind).toBe('manualClause');
  const move = draftWith(request, select('move'));
  expect(auditRead(base, move).kind).toBe('moveReason');
  const discard = answerMoveDraft(move, select('discard'));
  expect(auditRead(base, discard).kind).toBe('moveCause');
  const cost = answerMoveDraft(discard, select('cost'));
  const pick = answerMoveDraft(cost, select(payment.instanceId));
  const notes = answerMoveDraft(pick, finishManual[0]);
  expect(auditRead(base, notes).kind).toBe('manualNotes');
  const draft = answerMoveDraft(notes, finishManual[1]);
  const after = auditCommit(base, draft);
  const { executable, historical } = after.nodes[0];
  expect(historical.judgment).toMatchObject({ status: '自動判定未対応',
    finding: { code: 'description-processed' } });
  expect(executable.clauses[0].operations).toMatchObject([{ kind: 'move', reason: 'discard',
    cause: 'cost', card: at(payment), to: { zone: 'graveyard', player: 'self' } }]);

  const reserved = scene(undefined, undefined, [1]);
  auditRefusal(reserved, draft, 'reserved-hand-cost', executable, 'reserved-hand-cost');
  const field = prepareCard(base, payment.instanceId, fieldMonster(0));
  const clause = executable.clauses[0];
  const operation = clause.operations[0];
  if (operation.kind !== 'move' || operation.replacedBy) throw Error('Expected move');
  const moved = { ...operation, card: at(field.state.cards[1]) };
  auditRefusal(field, draft, 'move-action-invalid',
    { ...executable, clauses: [{ ...clause, operations: [moved] }] }, 'move-action-invalid');

  const processing = executable.processing;
  if (processing.mode !== 'manual') throw Error('Expected manual');
  for (const [key, composerCode] of [
    ['playerChoice', 'manual-choice-empty'], ['evidenceNote', 'manual-basis-empty'],
  ] as const) {
    const blankNotes = { ...auditNotes, [key]: ' ' };
    const answered = answerMoveDraft(notes, { kind: 'notes', notes: blankNotes });
    auditRefusal(base, answered, composerCode, { ...executable,
      processing: { ...processing, [key]: ' ' } }, 'manual-record-invalid');
  }
  auditRefusal(base, answerMoveDraft(notes, { kind: 'notes',
    notes: { ...auditNotes, evidenceIds: ['missing'] } }), 'draft-answer-invalid',
  { ...executable, processing: { ...processing, evidenceIds: ['missing'] } }, 'manual-record-invalid');
});

it('[C84.Question.Amount] [C84.Filter.LifePayment] [C84.Complete.ManualRemove] applies valid LP payment, rolls it back on removal, and rejects impossible amounts', () => {
  const route = scene();
  const source = route.state.cards[0];
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  const paying = draftWith(request, select('payLifePoints'));
  expect(auditRead(route, paying)).toMatchObject({ kind: 'amount', minimum: 1, maximum: 8000 });
  const paid = answerMoveDraft(paying, { kind: 'amount', value: 800 });
  const after = auditCommit(route, finishManual.reduce(answerMoveDraft, paid));
  expect(after.state.players.self.lifePoints).toBe(7200);
  const removed = auditCommit(route,
    finishManual.reduce(answerMoveDraft, answerMoveDraft(paid, select('remove'))));
  expect(removed.state.players.self.lifePoints).toBe(8000);
  expect(removed.nodes[0].executable.clauses[0].operations).toEqual([]);
  const { executable } = after.nodes[0];
  const clause = executable.clauses[0];
  for (const amount of [0, 8001, 1.5]) {
    const draft = answerMoveDraft(paying, { kind: 'amount', value: amount });
    auditRefusal(route, draft, 'life-point-payment-invalid', {
      ...executable, clauses: [{ ...clause, operations: [{ player: 'self',
        kind: 'payLifePoints', amount }] }],
    }, 'life-point-payment-invalid');
  }
});

it('[C84.Request.ManualProcedure] [C84.Complete.ManualProcedure] checks the source owner of a described hand procedure', () => {
  const route = scene();
  const source = route.state.cards[0];
  const request = { kind: 'manualProcedure', source: source.instanceId } as const;
  const draft = draftWith(request, ...finishManual);
  const after = auditCommit(route, draft);
  const node = after.nodes[0].executable;
  expect(node.lifecycle).toMatchObject({ kind: 'procedure',
    description: { kind: 'playerDescribed', source: at(source) } });
  expect(after.nodes[0].historical.judgment.status).toBe('自動判定未対応');
  const opponent = prepareCard(route, source.instanceId, { zone: 'hand', player: 'opponent' });
  const lifecycle = node.lifecycle;
  if (lifecycle.kind !== 'procedure' || !lifecycle.description) throw Error('Expected procedure');
  auditRefusal(opponent, draft, 'draft-answer-invalid', { ...node,
    lifecycle: { ...lifecycle, description: { ...lifecycle.description,
      source: at(opponent.state.cards[0]) } } }, 'source-mismatch');
});

it('[C84.Complete.ManualResolution] [C84.Question.Destination] resolves a described chain, checks the destination, and closes the chain', () => {
  const route = scene();
  const [source, target] = route.state.cards;
  const active = auditCommit(route, draftWith({ kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } }, ...finishManual));
  const request = { kind: 'resolution' } as const;
  const moving = draftWith(request, select('move'), select('return'), select(target.instanceId));
  expect(auditRead(active, moving)).toMatchObject({ kind: 'destination',
    candidates: [{ id: 'deck' }, { id: 'extra' }] });
  const success = auditCommit(active,
    finishManual.reduce(answerMoveDraft, answerMoveDraft(moving, select('deck'))));
  expect(success.nodes.slice(1).map(row => row.executable.lifecycle.kind))
    .toEqual(['pass', 'resolve', 'closeChain']);
  expect(success.state.chain).toBeNull();
  const [, pass, resolve] = success.nodes.map(row => row.executable);
  const passed = applyNode(active.state, pass, route.catalog);
  if (!passed.ok) throw Error(passed.diagnostic.code);
  const clause = resolve.clauses[0];
  const operation = clause.operations[0];
  if (operation.kind !== 'move' || operation.replacedBy) throw Error('Expected move');
  const negative = answerMoveDraft(moving, select('extra'));
  const before = structuredClone(active.state);
  expect(commitMoveDraft(active, negative)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'return-destination-invalid' } });
  const original = structuredClone(passed.value);
  expect(applyNode(passed.value, { ...resolve, clauses: [{ ...clause,
    operations: [{ kind: 'move', card: operation.card, cause: operation.cause,
      reason: operation.reason, to: { zone: 'extra', player: 'self', face: 'down' } }] }] },
  route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'return-destination-invalid' } });
  expect(active.state).toEqual(before);
  expect(passed.value).toEqual(original);
});

it('[C84.Filter.PendulumPlacement] accepts an end slot as a scale and refuses an ordinary middle slot', () => {
  const route = scene([90008, 90001, 90002, 90003, 90004]);
  const source = route.state.cards[0];
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'spellTrap', activation: 'stayOnField' } } as const;
  const edge = draftWith(request, select('spellTrap/self/4'));
  expect(auditRead(route, edge)).toMatchObject({ kind: 'position',
    candidates: [{ id: 'spellTrap' }, { id: 'pendulum' }] });
  const after = auditCommit(route, [select('pendulum'), ...finishManual].reduce(answerMoveDraft, edge));
  expect(after.state.cards.find(row => row.instanceId === source.instanceId)?.location)
    .toMatchObject({ zone: 'spellTrap', slot: 4, position: 'pendulum', face: 'up' });
  const middle = draftWith(request, select('spellTrap/self/2'));
  expect(readMoveDraft(route, middle)).toMatchObject({ kind: 'question',
    question: { kind: 'manualClause' } });
  const node = after.nodes[0].executable;
  const clause = node.clauses[0];
  const operation = clause.operations[0];
  if (operation.kind !== 'move' || operation.replacedBy || operation.to.zone !== 'spellTrap') {
    throw Error('Expected placement');
  }
  expect(applyNode(route.state, { ...node, clauses: [{ ...clause,
    operations: [{ kind: 'move', card: operation.card, cause: operation.cause,
      reason: operation.reason, to: { ...operation.to, zone: 'spellTrap', slot: 2 } }],
  }] }, route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'field-slot-invalid' } });
});
