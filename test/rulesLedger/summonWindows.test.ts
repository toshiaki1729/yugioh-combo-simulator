import { expect, it } from 'vitest';
import { applyNode, type EffectDefinition } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, select, withEffects } from '../moves/draftScene';
import { activationDraft, directActivation, expectDirectRefusal, expectDraftRefusal,
  fieldSpellTrap, resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction } from './basicAuditScene';
import { extraDown, hand, id, main, prepare, runDefinedSummon, summon } from './summonAuditScene';

for (const method of ['ritual', 'fusion'] as const) {
  it(`[B33.InsideChain] [B31.Counter]${method === 'ritual' ? ' [B31.Ritual]' : ''} distinguishes the ${method} Spell activation from its summon`, () => {
    const targetOrigin = method === 'ritual' ? hand : extraDown;
    const route = prepare(
      { name: 'source', types: ['effect'], location: hand },
      { name: 'target', types: [method], location: targetOrigin, level: 8 },
      { name: 'first', types: ['normal'], level: 4, location: hand },
      { name: 'second', types: ['normal'], level: 4, location: hand },
      { name: 'counter', types: ['effect'], location: fieldSpellTrap(0, 'down', 'opponent'),
        owner: 'opponent' });
    const spellBase = spellTrapActivation(91001, 'hand', 'open');
    const counterBase = spellTrapActivation(91005, 'spellTrap', 'linkResponse');
    const spell: EffectDefinition = { ...spellBase, requiresSourceCleanup: true, clauses: [
      ...spellBase.clauses,
      clause('bring', { kind: 'summon', method,
        selector: { zones: [targetOrigin.zone], side: 'actor', konamiIds: [91002] },
        materials: { choiceKey: 'materials', to: 'graveyard' } }, {
        phase: 'resolution', choices: [{ kind: 'cards', key: 'materials', minimum: 2, maximum: 2,
          selector: { zones: ['hand'], side: 'actor', konamiIds: [91003, 91004] } }],
      }),
    ] };
    const counter: EffectDefinition = { ...counterBase, requiresSourceCleanup: true, clauses: [
      ...counterBase.clauses,
      clause('negate', { kind: 'negateActivation', link: 'respondedLink' }, { phase: 'resolution' }),
      clause('destroy', { kind: 'move', cause: 'effect', reason: 'destroy', to: 'graveyard',
        selector: { zones: ['spellTrap'], side: 'other', relation: 'triggerSource' } }, {
        phase: 'resolution', requiresApplied: 'negate',
      }),
    ] };
    const withCards = { ...route, state: { ...route.state, turn: 3,
      cards: route.state.cards.map(card => card.instanceId === id('counter') ? { ...card, setTurn: 2 } : card) },
    catalog: { ...route.catalog, cards: route.catalog.cards.map(card => {
      if (card.konamiId === spell.konamiId) return { ...card, attributes: { kinds: ['spell' as const] } };
      if (card.konamiId === counter.konamiId) return { ...card, attributes: { kinds: ['trap' as const] },
        isCounterTrap: true };
      return card;
    }) } };
    const prepared = withEffects(withCards, spell, counter);
    const activated = confirm(prepared, activationDraft(prepared, id('source')));
    const answered = confirm(activated, activationDraft(activated, id('counter'), 'opponent'));
    expect(answered.state.chain?.links[1].respondsTo).toEqual(activated.state.window);
    const half = confirm(answered, inspectAction(answered, resolution, question =>
      question.kind === 'operand' ? select(id('source')) : undefined).draft);
    expect(half.state.chain?.links[0].status).toBe('activationNegated');
    expect(half.state.cards.find(card => card.instanceId === id('counter'))?.location.zone).toBe('spellTrap');
    const negated = confirm(half, inspectAction(half, resolution).draft);
    expect(replayAction(prepared, negated)).toEqual(negated.state);
    expect(negated.state.cards.find(card => card.instanceId === id('target'))?.location)
      .toEqual(targetOrigin);
    expect(negated.state.cards.find(card => card.instanceId === id('counter'))?.location)
      .toEqual({ zone: 'graveyard', player: 'opponent' });

    const summonMove = summon(activated, method, main(0), ['first', 'second']);
    const done = confirm(activated, runDefinedSummon(activated, summonMove).draft);
    expect(replayAction(activated, done)).toEqual(done.state);
    const [pass, resolve, close] = done.nodes.slice(activated.nodes.length).map(node => node.executable);
    expect([pass.lifecycle.kind, resolve.lifecycle.kind, close.lifecycle.kind])
      .toEqual(['pass', 'resolve', 'closeChain']);
    const waiting = valueOf(applyNode(activated.state, pass, done.catalog));
    const resolving = valueOf(applyNode(waiting, resolve, done.catalog));
    expect(resolving.window).toBeNull();
    expect(resolving.cards.find(card => card.instanceId === id('target'))?.location)
      .toMatchObject({ ...summonMove.to, occurrenceId: expect.any(String) });
    expect(resolving.cards.find(card => card.instanceId === id('source'))?.location.zone).toBe('spellTrap');
    expect(done.state.cards.find(card => card.instanceId === id('source'))?.location)
      .toEqual({ zone: 'graveyard', player: 'self' });
    expect(done.state.window?.kind).toBe('afterChain');
    const midChain = { ...activated, state: waiting, counter: done.counter,
      nodes: done.nodes.slice(0, activated.nodes.length + 1) };
    expectDraftRefusal(midChain, activationDraft(midChain, id('counter'), 'opponent'), 'window-mismatch');
    const response = answered.nodes.at(-1)!.executable;
    const late = directActivation(waiting, id('counter'), counter, 'opponent', response.clauses);
    expectDirectRefusal(midChain, late, 'window-mismatch');
  });
}
