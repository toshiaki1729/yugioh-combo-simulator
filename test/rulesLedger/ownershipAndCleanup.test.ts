import { expect, it } from 'vitest';
import { applyNode, type EffectDefinition, type ExecutableNode,
  type GameState, type InstanceId, type Player } from '../../src/core';
import { startMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { activationDraft, directActivation, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, fieldSpellTrap, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const fieldSpell = (player: Player, face: 'up' | 'down') => ({
  zone: 'fieldSpell', position: 'spellTrap', player, controller: player,
  face, occurrenceId: `occurrence:${player}-field`,
}) as const;

it('[B30] uses the current controller on the field and the owner in the graveyard for defined effects', () => {
  const effect = definition([]);
  const base = withEffects(scene(), effect);
  const source = base.opening.hand[0].card.instanceId;
  const field = prepareCard(base, source, fieldMonster(0));
  const stolen = { ...field, state: { ...field.state, cards: field.state.cards.map(card =>
    card.instanceId === source ? { ...card, owner: 'opponent' as const } : card) } };
  const activated = confirm(stolen, activationDraft(stolen, source));
  expect(activated.state.chain?.links[0].link).toMatchObject({ actor: 'self', source: { instanceId: source } });
  expect(replayAction(stolen, activated)).toEqual(activated.state);
  expectDraftRefusal(stolen, startMoveDraft({ kind: 'activation', source, actor: 'opponent' }),
    'draft-answer-invalid');
  expectDirectRefusal(stolen, directActivation(stolen.state, source, effect, 'opponent'),
    'source-mismatch');

  const grave = prepareCard(stolen, source, { zone: 'graveyard', player: 'opponent' });
  const owner = { ...grave, state: { ...grave.state, turnPlayer: 'opponent' as const } };
  const activatedInGrave = confirm(owner, activationDraft(owner, source, 'opponent'));
  expect(activatedInGrave.state.chain?.links[0].link.actor).toBe('opponent');
  expect(replayAction(owner, activatedInGrave)).toEqual(activatedInGrave.state);
  expectDraftRefusal(owner, startMoveDraft({ kind: 'activation', source, actor: 'self' }), 'draft-answer-invalid');
  expectDirectRefusal(owner, directActivation(owner.state, source, effect), 'source-mismatch');
});

for (const zone of ['hand', 'deck', 'graveyard'] as const) {
  it(`[B30.OwnerDestination] sends a borrowed monster to its owner's ${zone}`, () => {
    const reason = zone === 'graveyard' ? 'send' : 'return';
    const effect = definition([clause('move', { kind: 'move', reason, cause: 'effect', to: zone,
      selector: { zones: ['monster'], side: 'actor', konamiIds: [90006] } }, { phase: 'resolution' })]);
    const initial = withEffects(scene([90001, 90006, 90002, 90003, 90004]), effect);
    const [source, target] = initial.opening.hand.map(row => row.card.instanceId);
    const field = prepareCard(prepareCard(initial, source, fieldMonster(0)), target, fieldMonster(1));
    const stolen = { ...field, state: { ...field.state, cards: field.state.cards.map(card =>
      card.instanceId === target ? { ...card, owner: 'opponent' as const } : card) } };
    const active = confirm(stolen, activationDraft(stolen, source));
    const result = confirm(active, inspectAction(active, resolution, question =>
      question.kind === 'operand' ? select(target) : undefined).draft);
    expect(replayAction(active, result)).toEqual(result.state);
    expect(result.state.cards.find(card => card.instanceId === target))
      .toMatchObject({ owner: 'opponent', location: { zone, player: 'opponent' } });
    const [pass, resolve] = result.nodes.slice(active.nodes.length).map(node => node.executable);
    const waiting = valueOf(applyNode(active.state, pass, active.catalog));
    const clauses: ExecutableNode['clauses'] = resolve.clauses.map(entry => ({
      ...entry, operations: entry.operations.map(operation =>
      operation.kind === 'move' ? { kind: operation.kind, card: operation.card, reason, cause: operation.cause,
        to: { zone, player: 'self' as const } } : operation) }));
    expectDirectRefusal({ ...active, state: waiting }, { ...resolve, clauses }, 'destination-owner-mismatch');
  });
}

const ownedCardAt = (state: GameState, source: InstanceId) =>
  state.cards.find(card => card.instanceId === source)?.location;

it('[B31] keeps a resolved temporary Spell in its slot until the whole chain has resolved', () => {
  const opener = definition([]);
  const quick = { ...spellTrapActivation(90002, 'spellTrap', 'linkResponse'), requiresSourceCleanup: true };
  const initial = withEffects(scene(), opener, quick);
  const [openSource, , spell] = initial.opening.hand.map(row => row.card.instanceId);
  const prepared = prepareCard(prepareCard(initial, openSource, fieldMonster(0)),
    spell, fieldSpellTrap(0, 'down', 'opponent'), 2);
  const ready = { ...prepared, state: { ...prepared.state, turn: 3 }, catalog: { ...initial.catalog,
    cards: initial.catalog.cards.map(card => card.konamiId === quick.konamiId
      ? { ...card, isQuickPlaySpell: true } : card) } };
  const first = confirm(ready, activationDraft(ready, openSource));
  const second = confirm(first, activationDraft(first, spell, 'opponent'));
  const half = confirm(second, inspectAction(second, resolution).draft);
  expect(replayAction(second, half)).toEqual(half.state);
  expect(half.state.chain?.links.map(link => link.status)).toEqual(['pending', 'resolved']);
  expect(ownedCardAt(half.state, spell)).toMatchObject({ zone: 'spellTrap', face: 'up' });
  const done = confirm(half, inspectAction(half, resolution).draft);
  const [resolved, close] = done.nodes.slice(half.nodes.length).map(node => node.executable);
  const beforeClose = valueOf(applyNode(half.state, resolved, half.catalog));
  expect(ownedCardAt(beforeClose, spell)).toMatchObject({ zone: 'spellTrap', face: 'up' });
  expect(replayAction(half, done)).toEqual(done.state);
  expect(ownedCardAt(done.state, spell)).toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(close.clauses[0].operations).toMatchObject([{ kind: 'move', reason: 'send', cause: 'rule' }]);
  expectDirectRefusal({ ...half, state: beforeClose }, { ...close, clauses: [] }, 'chain-cleanup-missing');
  expectDirectRefusal(half, { ...close, parentId: resolved.parentId }, 'chain-close-invalid');
});

it('[B31.AlreadyMoved] leaves an activated card alone if another link already destroyed it', () => {
  const spell = { ...spellTrapActivation(90002, 'hand', 'open'), requiresSourceCleanup: true };
  const destroy = definition([clause('destroy', { kind: 'move', reason: 'destroy', cause: 'effect',
    to: 'graveyard', selector: { zones: ['spellTrap'], side: 'other' } }, { phase: 'resolution' })],
  { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const initial = withEffects(scene([90001, 90006, 90002, 90003, 90004]), spell, destroy);
  const [, responder, source] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(initial, responder, fieldMonster(0, 'opponent'));
  const active = confirm(ready, activationDraft(ready, source));
  const chain = confirm(active, activationDraft(active, responder, 'opponent'));
  const half = confirm(chain, inspectAction(chain, resolution, question =>
    question.kind === 'operand' ? select(source) : undefined).draft);
  expect(replayAction(chain, half)).toEqual(half.state);
  expect(ownedCardAt(half.state, source)).toEqual({ zone: 'graveyard', player: 'self' });
  const closed = confirm(half, inspectAction(half, resolution).draft);
  expect(replayAction(half, closed)).toEqual(closed.state);
  const [resolve, close] = closed.nodes.slice(half.nodes.length).map(node => node.executable);
  expect(close.clauses).toEqual([]);
  const beforeClose = valueOf(applyNode(half.state, resolve, half.catalog));
  const origin = active.state.cards.find(card => card.instanceId === source)!.location;
  expectDirectRefusal({ ...half, state: beforeClose }, { ...close, clauses: [{
    clauseKey: 'cleanup', phase: 'chainClose', status: 'applied', choices: [],
    operations: [{ kind: 'move', reason: 'send', cause: 'rule',
      card: { instanceId: source, location: origin }, to: { zone: 'graveyard', player: 'self' } }],
  }] }, 'chain-cleanup-unbound');
});

for (const { label, isTrap, flag, destination } of [
  { label: 'a Spell with cleanup', isTrap: false, flag: true, destination: 'graveyard' },
  { label: 'a Trap with cleanup', isTrap: true, flag: true, destination: 'graveyard' },
  { label: 'a Spell with cleanup disabled', isTrap: false, flag: false, destination: 'spellTrap' },
  { label: 'a Trap with cleanup disabled', isTrap: true, flag: false, destination: 'spellTrap' },
  { label: 'a Spell with cleanup omitted', isTrap: false, flag: undefined, destination: 'spellTrap' },
] as const) {
  it(`[B31.CardTreatment] applies the authored chain-close treatment for ${label}`, () => {
    const konamiId = isTrap ? 90003 : 90002;
    const effect = { ...spellTrapActivation(konamiId, isTrap ? 'spellTrap' : 'hand',
      isTrap ? 'linkResponse' : 'open'), ...(flag !== undefined && { requiresSourceCleanup: flag }) };
    const opener = definition([]);
    const start = withEffects(scene(), opener, effect);
    const [monster, , spell, trap] = start.opening.hand.map(row => row.card.instanceId);
    const source = isTrap ? trap : spell;
    const prepared = prepareCard(start, monster, fieldMonster(0));
    const set = prepareCard(prepared, trap, fieldSpellTrap(0, 'down', 'opponent'), 2);
    const ready = isTrap ? { ...set, state: { ...set.state, turn: 3 } } : prepared;
    const base = isTrap ? confirm(ready, activationDraft(ready, monster)) : ready;
    const active = confirm(base, activationDraft(base, source, isTrap ? 'opponent' : 'self'));
    const first = confirm(active, inspectAction(active, resolution).draft);
    const closed = isTrap ? confirm(first, inspectAction(first, resolution).draft) : first;
    expect(replayAction(ready, closed)).toEqual(closed.state);
    const [resolve, close] = closed.nodes.slice(-2).map(node => node.executable);
    const waiting = isTrap ? first.state : valueOf(applyNode(active.state,
      closed.nodes[active.nodes.length].executable, active.catalog));
    const beforeClose = valueOf(applyNode(waiting, resolve, active.catalog));
    expect(ownedCardAt(beforeClose, source)).toMatchObject({ zone: 'spellTrap', face: 'up' });
    expect(ownedCardAt(closed.state, source)?.zone).toBe(destination);
    const wrong = destination === 'graveyard' ? [] : [{
      clauseKey: 'cleanup', phase: 'chainClose' as const, status: 'applied' as const, choices: [],
      operations: [{ kind: 'move' as const, reason: 'send' as const, cause: 'rule' as const,
        card: { instanceId: source, location: ownedCardAt(beforeClose, source)! },
        to: { zone: 'graveyard' as const, player: isTrap ? 'opponent' as const : 'self' as const } }],
    }];
    expectDirectRefusal({ ...active, state: beforeClose }, { ...close, clauses: wrong },
      destination === 'graveyard' ? 'chain-cleanup-missing' : 'chain-cleanup-unbound');
  });
}

function fieldCardActivation(): EffectDefinition {
  return definition([clause('place', { kind: 'move', reason: 'place', cause: 'rule', to: 'fieldSpell',
    selector: { zones: ['hand'], side: 'actor', relation: 'effectSource' } })],
  { domain: 'spellTrap', konamiId: 90004 });
}

for (const [reason, cause] of [['destroy', 'effect'], ['send', 'effect'], ['release', 'cost']] as const) {
  it(`[B32] preserves ${cause} ${reason} as a distinct bound move to the graveyard`, () => {
    const phase = cause === 'cost' ? 'activation' : 'resolution';
    const move = clause('move', { kind: 'move', reason, cause, to: 'graveyard',
      selector: { zones: ['monster'], side: 'actor', konamiIds: [90006] } }, { phase });
    const effect = definition([move]);
    const initial = withEffects(scene([90001, 90006, 90002, 90003, 90004]), effect);
    const [source, target] = initial.opening.hand.map(row => row.card.instanceId);
    const ready = prepareCard(prepareCard(initial, source, fieldMonster(0)), target, fieldMonster(1));
    const selectTarget = (question: { kind: string }) => question.kind === 'operand' ? select(target) : undefined;
    const active = confirm(ready, activationDraft(ready, source, 'self', selectTarget));
    const done = confirm(active, inspectAction(active, resolution, selectTarget).draft);
    expect(replayAction(ready, done)).toEqual(done.state);
    expect(ownedCardAt(done.state, target)).toEqual({ zone: 'graveyard', player: 'self' });
    const [activation, pass, resolve] = done.nodes.map(row => row.executable);
    const changed = phase === 'activation' ? activation : resolve;
    const before = phase === 'activation' ? ready : {
      ...active, state: valueOf(applyNode(active.state, pass, active.catalog)),
    };
    const [entry] = changed.clauses;
    const [operation] = entry.operations;
    expect(operation).toMatchObject({ kind: 'move', reason, cause });
    if (operation.kind !== 'move') throw Error('Expected a move');
    const altered: ExecutableNode['clauses'] = [{ ...entry, operations: [{
      kind: 'move', card: operation.card, to: operation.to,
      reason: reason === 'destroy' ? 'send' : 'destroy', cause,
    }] }];
    expectDirectRefusal(before, { ...changed, clauses: altered }, 'clause-operation-invalid');
    expectDirectRefusal(before, { ...changed, clauses: [{ ...entry, operations: [{
      kind: 'move', card: operation.card, to: operation.to, reason,
      cause: cause === 'cost' ? 'effect' : 'cost',
    }] }] }, 'clause-operation-invalid');
  });
}

for (const face of ['up', 'down'] as const) {
  it(`[B31.FieldReplacement] sends an old ${face} Field Spell by rule as the new one is activated`, () => {
    const initial = withEffects(scene([90004, 90004, 90004, 90001, 90002]), fieldCardActivation());
    const [incoming, old, other] = initial.opening.hand.map(row => row.card.instanceId);
    const ready = prepareCard(prepareCard(initial, old, fieldSpell('self', face)),
      other, fieldSpell('opponent', 'up'));
    const active = confirm(ready, activationDraft(ready, incoming));
    expect(replayAction(ready, active)).toEqual(active.state);
    const node = active.nodes.at(-1)!.executable;
    const [entry] = node.clauses;
    const [send, place] = entry.operations;
    expect(send).toMatchObject({ kind: 'move', cause: 'rule', reason: 'send',
      card: { instanceId: old }, to: { zone: 'graveyard', player: 'self' } });
    expect(place).toMatchObject({ kind: 'move', reason: 'place',
      card: { instanceId: incoming }, to: { zone: 'fieldSpell', face: 'up' } });
    expect(ownedCardAt(active.state, old)).toEqual({ zone: 'graveyard', player: 'self' });
    expect(ownedCardAt(active.state, other)).toEqual(fieldSpell('opponent', 'up'));
    const closed = confirm(active, inspectAction(active, resolution).draft);
    expect(replayAction(active, closed)).toEqual(closed.state);
    expect(ownedCardAt(closed.state, incoming)).toMatchObject({ zone: 'fieldSpell', face: 'up' });
    expectDirectRefusal(ready, { ...node, clauses: [{ ...entry, operations: [place] }] },
      'field-slot-occupied');
    if (send.kind !== 'move') throw Error('Expected rule move');
    const changed: ExecutableNode = { ...node, clauses: [{ ...entry,
      operations: [{ kind: 'move', card: send.card, cause: 'rule', to: send.to, reason: 'destroy' }, place] }] };
    expectDirectRefusal(ready, changed, 'clause-quantity-invalid');
  });
}
