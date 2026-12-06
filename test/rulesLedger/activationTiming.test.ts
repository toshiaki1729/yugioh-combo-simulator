import { expect, it } from 'vitest';
import { applyNode, type ClauseAction, type ExecutableNode, type Selector } from '../../src/core';
import { readMoveDraft, startMoveDraft, type DraftQuestion, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { replayAction, scene } from './basicAuditScene';
import { activationDraft, directActivation, directNode, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, fieldSpellTrap, normal, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';

it('[B16] activates a Normal Spell in its open Main Phase and refuses it as a chain response', () => {
  const spell = spellTrapActivation(90002, 'hand', ['open', 'linkResponse']);
  const ignition = definition([]);
  const start = withEffects(scene(), spell, ignition);
  const [monster, , source] = start.opening.hand.map(entry => entry.card.instanceId);
  const before = prepareCard(start, monster, fieldMonster(0));
  const legal = confirm(before, activationDraft(before, source));
  const node = legal.nodes.at(-1)!.executable;
  expect(legal.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'up' });
  expect(legal.state.chain?.links).toMatchObject([{ link: { number: 1, source: { instanceId: source } } }]);
  expect(replayAction(before, legal)).toEqual(legal.state);

  const active = confirm(before, activationDraft(before, monster));
  expectDraftRefusal(active, activationDraft(active, source), 'effect-timing-invalid');
  expectDirectRefusal(active, directActivation(active.state, source, spell, 'self', node.clauses),
    'effect-timing-invalid');
});

it('[B16.NormalSet] permits a Normal Spell Set this turn after the response window closes', () => {
  const spell = spellTrapActivation(90002, 'spellTrap', 'open');
  const start = withEffects(scene(), spell);
  const source = start.opening.hand[2].card.instanceId;
  const set = confirm(start, inspectAction(start, { kind: 'procedure', procedure: 'spellTrapSet' }, question =>
    select(question.kind === 'source' ? source : 'spellTrap/self/1')).draft);
  expect(replayAction(start, set)).toEqual(set.state);
  const active = confirm(set, activationDraft(set, source));
  expect(replayAction(set, active)).toEqual(active.state);
  const [pass, node] = active.nodes.slice(set.nodes.length).map(row => row.executable);
  expect(pass.lifecycle.kind).toBe('pass');
  expect(active.state.chain?.links[0].activationPlacement)
    .toMatchObject({ zone: 'spellTrap', slot: 1, face: 'up' });
  if (node.lifecycle.kind !== 'activate') throw Error('Expected activation');
  expectDirectRefusal(set, { ...node, parentId: set.state.history!.at(-1)!.nodeId,
    lifecycle: { ...node.lifecycle, respondsTo: set.state.window! } }, 'effect-timing-invalid');
});

it('[C84.Filter.ActivationFaceUp] refuses to reactivate a face-up Spell by moving it to another slot', () => {
  const effect = spellTrapActivation(90002, 'spellTrap', 'open');
  const base = withEffects(scene(), effect);
  const source = base.opening.hand[2].card.instanceId;
  const placed = fieldSpellTrap(3, 'down');
  const set = prepareCard(base, source, placed, 1);
  const opened = confirm(set, activationDraft(set, source));
  expect(opened.state.chain?.links[0].activationPlacement).toEqual(fieldSpellTrap(3, 'up'));
  const direct = (route: RouteSession, face: 'up' | 'down', slot: number) =>
    directActivation(route.state, source, effect, 'self', [{
      clauseKey: 'place', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: { instanceId: source, location: { ...placed, face } },
        to: { ...placed, slot, face: 'up' }, reason: 'place', cause: 'rule' }],
    }]);
  expect(applyNode(set.state, direct(set, 'down', 3), set.catalog)).toMatchObject({
    ok: true, judgment: { status: '合法' },
  });
  const up = prepareCard(set, source, { ...placed, face: 'up' });
  expectDraftRefusal(up, activationDraft(up, source), 'card-activation-face-up');
  expectDirectRefusal(up, direct(up, 'up', 4), 'card-activation-face-up');
});

it('[B16.QuickPlayHand] uses a Quick-Play Spell from hand at a first-turn response window', () => {
  const quick = spellTrapActivation(90002, 'hand', ['open', 'response']);
  const spellId = quick.konamiId;
  const initial = withEffects(scene(), quick);
  const base = { ...initial, catalog: { ...initial.catalog, cards: initial.catalog.cards.map(card =>
    card.konamiId === spellId ? { ...card, isQuickPlaySpell: true } : card) } };
  const [monster, , source] = base.opening.hand.map(entry => entry.card.instanceId);
  const summoned = confirm(base, inspectAction(base, normal, question =>
    select(question.kind === 'source' ? monster : 'monster/self/0')).draft);
  const active = confirm(summoned, activationDraft(summoned, source, 'self', question =>
    question.kind === 'windowTiming' ? select('respond') : undefined));
  expect(active.nodes.at(-1)?.executable.lifecycle).toMatchObject({ kind: 'activate',
    respondsTo: summoned.state.window, link: { number: 1, source: { location: { zone: 'hand' } } } });
  expect(replayAction(summoned, active)).toEqual(active.state);
  const open = confirm(base, activationDraft(base, source));
  expect(open.state.chain?.links[0].respondsTo).toBeUndefined();
  expect(replayAction(base, open)).toEqual(open.state);
  const unrelated = { ...summoned.state.window!, id: 'window:unrelated' } as const;
  const node = directActivation(summoned.state, source, quick, 'self', active.nodes.at(-1)!.executable.clauses);
  if (node.lifecycle.kind !== 'activate') throw Error('Expected activation');
  expectDirectRefusal(summoned, { ...node, lifecycle: { ...node.lifecycle, respondsTo: unrelated } }, 'window-mismatch');

  // 通常魔法の開いた時点への自動パスを介さず、同じ窓への発動を照合する。
  const responseOnly = spellTrapActivation(spellId, 'hand', 'response');
  const ordinary = { ...summoned, catalog: withEffects(initial, responseOnly).catalog };
  expectDraftRefusal(ordinary, activationDraft(ordinary, source), 'effect-timing-invalid');
  expectDirectRefusal(ordinary, node, 'effect-timing-invalid');
});

it('[B19] rejects Speed 1 responses while accepting Speed 2 at the same link window', () => {
  const opener = definition([]);
  const responseTiming = { phases: ['main1'], opportunity: 'linkResponse' } as const;
  const other = definition([], { konamiId: 90006, timing: responseTiming });
  const ignition = definition([], { konamiId: 90008, effectKey: 'ignition' });
  const quick = definition([], { konamiId: 90008, effectKey: 'quick', timing: responseTiming });
  const spell = spellTrapActivation(90002, 'hand', 'open');
  const initial = withEffects(scene([90001, 90006, 90008, 90002, 90003]), opener, other, ignition, quick, spell);
  const [first, second, monster, normalSpell] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(initial, first, fieldMonster(0)),
    second, fieldMonster(0, 'opponent')), monster, fieldMonster(1));
  const choose = (key: string) => (question: DraftQuestion) => question.kind === 'effect'
    ? select(question.candidates.find(row => row.effect?.effectKey === key)!.id) : undefined;
  const placed = confirm(ready, activationDraft(ready, normalSpell));
  const one = confirm(ready, activationDraft(ready, first));
  const two = confirm(one, activationDraft(one, second, 'opponent'));
  expect(two.state.chain?.links[1].respondsTo).toEqual(one.state.window);
  expect(replayAction(one, two)).toEqual(two.state);

  expectDraftRefusal(two, activationDraft(two, monster, 'self', choose(ignition.effectKey)), 'effect-timing-invalid');
  expectDirectRefusal(two, directActivation(two.state, monster, ignition), 'effect-timing-invalid');
  expectDraftRefusal(two, activationDraft(two, normalSpell), 'effect-timing-invalid');
  expectDirectRefusal(two, directActivation(two.state, normalSpell, spell, 'self',
    placed.nodes.at(-1)!.executable.clauses), 'effect-timing-invalid');

  const acted = confirm(two, activationDraft(two, monster, 'self', choose(quick.effectKey)));
  expect(acted.state.chain?.links[2]).toMatchObject({ respondsTo: two.state.window,
    link: { actor: 'self', number: 3 } });
  expect(replayAction(two, acted)).toEqual(acted.state);
});

it.each([['Quick-Play Spell', 90002], ['Trap', 90003]] as const)(
  '[B16.SetTurn] distinguishes a previously Set %s from one Set this turn', (_kind, konamiId) => {
    const effect = spellTrapActivation(konamiId, 'spellTrap', 'response');
    const initial = withEffects(scene(), effect);
    const base = { ...initial, catalog: { ...initial.catalog, cards: initial.catalog.cards.map(card =>
      card.konamiId === konamiId && konamiId === 90002 ? { ...card, isQuickPlaySpell: true } : card) } };
    const [monster, , spell, trap] = base.opening.hand.map(entry => entry.card.instanceId);
    const source = konamiId === 90002 ? spell : trap;
    const laterTurn = { ...base, state: { ...base.state, turn: 3 } };
    const previous = prepareCard(laterTurn, source, fieldSpellTrap(1, 'down'), 1);
    const justSet = prepareCard(laterTurn, source, fieldSpellTrap(1, 'down'), 3);
    const afterSummon = (route: RouteSession) => confirm(route, inspectAction(route, normal, question =>
      select(question.kind === 'source' ? monster : 'monster/self/0')).draft);
    const legalWindow = afterSummon(previous);
    const illegalWindow = afterSummon(justSet);
    const active = confirm(legalWindow, activationDraft(legalWindow, source));
    const node = active.nodes.at(-1)!.executable;
    expect(active.state.chain?.links[0].activationPlacement).toEqual(fieldSpellTrap(1, 'up'));
    expect(replayAction(legalWindow, active)).toEqual(active.state);
    expectDraftRefusal(illegalWindow, activationDraft(illegalWindow, source), 'set-turn-invalid');
    expectDirectRefusal(illegalWindow, node, 'set-turn-invalid');
    if (konamiId === 90003) {
      const permitted = { ...illegalWindow, state: { ...illegalWindow.state,
        cards: illegalWindow.state.cards.map(card => card.instanceId === source
          ? { ...card, canActivateOnSetTurn: true } : card) } };
      const allowed = confirm(permitted, activationDraft(permitted, source));
      expect(replayAction(permitted, allowed)).toEqual(allowed.state);
      expect(allowed.state.chain?.links[0].activationPlacement).toEqual(fieldSpellTrap(1, 'up'));
    }
  });

it('[B16.EffectOnly] starts an effect link from a face-up Spell or a Trap in the graveyard', () => {
  for (const [index, location] of [[2, fieldSpellTrap(1, 'up')],
    [3, { zone: 'graveyard', player: 'self' }]] as const) {
    const before = scene();
    const route = { ...before, catalog: { ...before.catalog, cards: before.catalog.cards.map(row =>
      row.konamiId === 90002 ? { ...row, name: '試験永続魔法' } : row) } };
    const source = route.opening.hand[index].card.instanceId;
    const effect = definition([], { konamiId: index === 2 ? 90002 : 90003, domain: 'spellTrap',
      conditions: [{ kind: 'present', minimum: 1,
        selector: { zones: [location.zone], side: 'actor', relation: 'effectSource' } }] });
    const start = withEffects(prepareCard(route, source, location), effect);
    const active = confirm(start, activationDraft(start, source));
    expect(active.state.chain?.links).toMatchObject([{ link: { source: { instanceId: source, location } } }]);
    expect(active.state.chain?.links[0].activationPlacement).toBeUndefined();
    expect(active.nodes.at(-1)?.executable.clauses).toEqual([]);
    expect(replayAction(start, active)).toEqual(active.state);

    const hand = withEffects(route, effect);
    expectDraftRefusal(hand, activationDraft(hand, source), 'activation-condition-unmet');
    expectDirectRefusal(hand, directActivation(hand.state, source, effect), 'activation-condition-unmet');
  }
});

it('[B17] opens an ignition-effect link on a face-up turn-player monster in Main Phase 1', () => {
  const effect = definition([]);
  const base = withEffects(scene(), effect);
  const source = base.opening.hand[0].card.instanceId;
  const start = prepareCard(base, source, fieldMonster(0));
  const active = confirm(start, activationDraft(start, source));
  expect(active.state.chain?.links).toMatchObject([{ link: { number: 1, actor: 'self',
    source: { instanceId: source } }, status: 'pending' }]);
  expect(replayAction(start, active)).toEqual(active.state);
  const node = active.nodes.at(-1)!.executable;
  const down = prepareCard(base, source, { ...fieldMonster(0), face: 'down', position: 'defense' });
  expectDraftRefusal(down, activationDraft(down, source), 'activation-source-face-down');
  expectDirectRefusal(down, directActivation(down.state, source, effect, 'self', node.clauses),
    'activation-source-face-down');
});

it('[B17.QuickTiming] starts a link for a monster quick effect in its specified activation window', () => {
  const opener = definition([], { effectKey: 'ignition' });
  const quick = definition([], { effectKey: 'quick',
    timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const initial = withEffects(scene(), opener, quick);
  const [openerSource, quickSource] = initial.opening.hand.map(entry => entry.card.instanceId);
  const both = prepareCard(prepareCard(initial, openerSource, fieldMonster(0)),
    quickSource, fieldMonster(0, 'opponent'));
  const choose = (effectKey: string) => (question: DraftQuestion) =>
    question.kind === 'effect' ? select(question.candidates.find(row => row.effect?.effectKey === effectKey)!.id)
      : undefined;
  const active = confirm(both, activationDraft(both, openerSource, 'self', choose('ignition')));
  const response = confirm(active, activationDraft(active, quickSource, 'opponent', choose('quick')));
  expect(response.state.chain?.links.map(row => [row.link.number, row.link.actor]))
    .toEqual([[1, 'self'], [2, 'opponent']]);
  expect(replayAction(active, response)).toEqual(response.state);
  expectDraftRefusal(both, activationDraft(both, quickSource, 'opponent', choose('quick')),
    'effect-timing-invalid');
  expectDirectRefusal(both, directActivation(both.state, quickSource, quick, 'opponent'), 'effect-timing-invalid');
});

it('[B17.ContinuousCard] starts a chain for the card activation of a Continuous Spell', () => {
  const effect = spellTrapActivation(90002, 'hand', 'open');
  const base = withEffects(scene(), effect);
  const start = { ...base, catalog: { ...base.catalog, cards: base.catalog.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, name: '試験永続魔法' } : card) } };
  const source = start.opening.hand[2].card.instanceId;
  const active = confirm(start, activationDraft(start, source));
  expect(active.state.chain?.links[0]).toMatchObject({ link: { number: 1 },
    activationPlacement: { zone: 'spellTrap', face: 'up' } });
  expect(replayAction(start, active)).toEqual(active.state);
  const end = confirm(active, startMoveDraft({ kind: 'resolution' }));
  expect(end.state.chain).toBeNull();
  expect(end.state.cards.find(row => row.instanceId === source)?.location.zone).toBe('spellTrap');

  const node = active.nodes.at(-1)!.executable;
  const missingPlacement: ExecutableNode = { ...node, clauses: [] };
  expectDirectRefusal(start, missingPlacement, 'clause-missing');
});

it('[B17.Continuous] [B19.NoContinuousLink] applies an activation restriction on face-up arrival without adding a link', () => {
  const continuous = definition([clause('lock', { kind: 'restrict', restriction: {
    key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'activate',
    forbidden: { side: 'actor', zones: ['monster'] },
  } }, { phase: 'procedure' })], { timing: { phases: ['main1'], opportunity: 'continuous' } });
  const ignition = definition([], { konamiId: 90006 });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), continuous, ignition);
  const [source, blocked] = base.opening.hand.map(row => row.card.instanceId);
  const initial = prepareCard(base, blocked, fieldMonster(1));
  for (const procedure of ['normal', 'monsterSet'] as const) {
    const entered = confirm(initial, inspectAction(initial, { kind: 'procedure', procedure }, question =>
      select(question.kind === 'source' ? source : 'monster/self/0')).draft);
    expect(replayAction(initial, entered)).toEqual(entered.state);
    expect(entered.state.chain).toBeNull();
    expect(entered.nodes.map(row => row.executable.lifecycle.kind)).toEqual(['procedure']);
    if (procedure === 'normal') {
      expect(entered.state.restrictions).toHaveLength(1);
      expectDraftRefusal(entered, activationDraft(entered, blocked), 'restriction-violated');
      const pass = directNode(entered.state, { kind: 'pass', window: entered.state.window! }, 'opponent');
      const open = { ...entered, state: valueOf(applyNode(entered.state, pass, entered.catalog)) };
      expectDirectRefusal(open, directActivation(open.state, blocked, ignition), 'restriction-violated');
      expectDirectRefusal(open, directActivation(open.state, source, continuous), 'effect-timing-invalid');
      const read = readMoveDraft(open, startMoveDraft({ kind: 'activation', source }));
      expect(read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-no-candidate' } });
    } else {
      expect(entered.state.restrictions).toEqual([]);
      const allowed = confirm(entered, activationDraft(entered, blocked));
      expect(replayAction(entered, allowed)).toEqual(allowed.state);
    }
  }
});

it.each(['departure', 'face-down'] as const)(
  '[B17.ContinuousEnd] lifts a while-face-up restriction after %s', change => {
    const lock = definition([clause('lock', { kind: 'restrict', restriction: {
      key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'activate',
      forbidden: { side: 'actor', zones: ['monster'] },
    } }, { phase: 'procedure' })], { timing: { phases: ['main1'], opportunity: 'continuous' } });
    const ignition = definition([], { konamiId: 90006 });
    const placement = spellTrapActivation(90002, 'hand', 'open');
    const selector: Selector = { side: 'actor', zones: ['monster'], konamiIds: [lock.konamiId, ignition.konamiId] };
    const move: ClauseAction = change === 'departure'
      ? { kind: 'move', selector, cause: 'effect', reason: 'destroy', to: 'graveyard' }
      : { kind: 'move', selector, cause: 'effect', reason: 'place', to: 'monster', destinationFace: 'down' };
    const spell = { ...placement, requiresSourceCleanup: true, clauses: [...placement.clauses,
      clause('move', move, { phase: 'resolution' })] };
    const base = withEffects(scene([90001, 90006, 90002, 90006, 90004]), lock, ignition, spell);
    const [source, blocked, spellSource, decoy] = base.opening.hand.map(row => row.card.instanceId);
    const ready = prepareCard(prepareCard(base, blocked, fieldMonster(1)), decoy, fieldMonster(2));
    const locked = confirm(ready, inspectAction(ready, normal, question =>
      select(question.kind === 'source' ? source : 'monster/self/0')).draft);
    expectDraftRefusal(locked, activationDraft(locked, blocked), 'restriction-violated');
    const location = locked.state.cards.find(row => row.instanceId === source)!.location;
    if (location.zone !== 'monster') throw Error('Expected the restriction source in a Monster Zone');

    const placed = confirm(locked, activationDraft(locked, spellSource));
    const resolveMove = (card: typeof source, slot: number) =>
      confirm(placed, inspectAction(placed, resolution, question => {
        if (question.kind === 'operand' || question.kind === 'cards') return select(card);
        if (question.kind === 'slot') return select(`monster/self/${slot}`);
        if (question.kind === 'position' || question.kind === 'face') return select('down');
      }).draft);

    const unchanged = resolveMove(decoy, 2);
    expect(replayAction(placed, unchanged)).toEqual(unchanged.state);
    expect(unchanged.state.chain).toBeNull();
    expect(unchanged.state.cards.find(row => row.instanceId === source)?.location).toEqual(location);
    expect(unchanged.state.cards.find(row => row.instanceId === decoy)?.location).toMatchObject(
      change === 'departure' ? { zone: 'graveyard' } : { zone: 'monster', slot: 2, face: 'down' });
    expectDraftRefusal(unchanged, activationDraft(unchanged, blocked), 'restriction-violated');
    const pass = directNode(unchanged.state, { kind: 'pass', window: unchanged.state.window! }, 'opponent');
    const open = { ...unchanged, state: valueOf(applyNode(unchanged.state, pass, unchanged.catalog)) };
    expectDirectRefusal(open, directActivation(open.state, blocked, ignition), 'restriction-violated');

    const closed = resolveMove(source, location.slot);
    expect(replayAction(placed, closed)).toEqual(closed.state);
    expect(closed.state.cards.find(row => row.instanceId === source)?.location).toMatchObject(
      change === 'departure' ? { zone: 'graveyard' } : { ...location, face: 'down', position: 'defense' });
    const acted = confirm(closed, activationDraft(closed, blocked));
    expect(acted.state.chain?.links[0].link.source.instanceId).toBe(blocked);
    expect(replayAction(closed, acted)).toEqual(acted.state);
  });
