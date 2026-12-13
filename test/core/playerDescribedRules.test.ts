import { expect, it } from 'vitest';
import {
  applyNode, decodeExecutableNode, decodeGameState, describePlayerEffect, recheckManualNode, type Location,
} from '../../src/core';
import { catalog as authored, valueOf } from './helpers/branchRoute';
import { activation, clause, effect, createTriggerCatalog } from './helpers/historyNodes';
import { closeStep, commitRecord, describedActivation, describedProcedure, manualNotes, openingScene,
  passStep, plainStep, resolutionStep } from './helpers/describedScene';
import { apply, context, graveyard, hand, monster, move, summon } from './helpers/reducerBoards';

it('commits a described Extra Deck procedure, then refuses an occupied zone, a wrong origin and a second Normal Summon', () => {
  const { state } = openingScene();
  const first = state.cards[0];
  const board = apply(state, summon(first, monster(first), 'normal'));
  const material = board.cards[0];
  const extra = board.cards.find(c => c.location.zone === 'extra')!;
  const to = monster(extra);
  const host = { instanceId: extra.instanceId, occurrenceId: to.occurrenceId };
  const operation = summon(extra, to, 'xyz', [{ card: { instanceId: material.instanceId, location: material.location },
    to: { zone: 'material', host } }]);
  const node = describedProcedure(board, extra, [operation]);
  const result = commitRecord(board, valueOf(decodeExecutableNode(node)));
  expect(result.value.cards.find(c => c.instanceId === extra.instanceId)?.location).toEqual(to);
  expect(result.value.cards[0].location).toEqual({ zone: 'material', host });
  expect(result.value.window).toEqual(node.lifecycle.opens);
  expect(result.judgment).toMatchObject({ origin: 'manual', status: '自動判定未対応' });
  expect(recheckManualNode(result.executable, authored).status).toBe('not-verifiable');
  const other = board.cards[1];
  const original = structuredClone(board);
  for (const [bad, code] of [
    [summon(other, monster(other), 'special'), 'field-slot-occupied'],
    [move({ ...other, location: graveyard }, hand, 'return', 'effect'), 'instance-not-in-origin'],
    [summon(other, monster(other, 1), 'normal'), 'normal-summon-exhausted'],
  ] as const) {
    const badNode = describedProcedure(board, other, [bad]);
    expect(applyNode(board, badNode, context.catalog)).toMatchObject({ ok: false, diagnostic: { code } });
    expect(board).toEqual(original);
  }
});

it('rejects a described summon when all five Main Monster Zones are occupied', () => {
  let { state } = openingScene();
  const monsters = state.cards.filter(c => c.identity.kind === 'known' && [90001, 90002].includes(c.identity.konamiId));
  for (const [slot, card] of monsters.slice(0, 5).entries()) state = apply(state, summon(card, monster(card, slot), 'special'));
  const source = monsters[5];
  for (const slot of [0, 1, 2, 3, 4]) {
    const attempt = describedProcedure(state, state.cards.find(card => card.location.zone === 'monster')!,
      [summon(source, monster(source, slot), 'special')]);
    expect(applyNode(state, attempt, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied' } });
  }
});

it.each(['activate', 'procedure'] as const)('checks source owner, location and notes for a described %s', kind => {
  const { state } = openingScene();
  const original = state.cards[0];
  const locations: Location[] = [hand, monster(original), graveyard, { zone: 'banished', player: 'self', face: 'up' },
    { zone: 'extra', player: 'self', face: 'down' }, { zone: 'deck', player: 'self' },
    { zone: 'side', player: 'self' }, { zone: 'material', host: { instanceId: original.instanceId, occurrenceId: 'occurrence:host' } }];
  for (const location of locations) {
    const card = { ...original, location };
    const board = { ...state, cards: [card, ...state.cards.slice(1)] };
    const node = kind === 'activate' ? { ...describedActivation(board, card), clauses: [] } : describedProcedure(board, card);
    if (['deck', 'side', 'material'].includes(location.zone)) {
      expect(applyNode(board, node, context.catalog)).toMatchObject({ ok: false,
        diagnostic: { code: location.zone === 'side' && kind === 'activate' ? 'side-deck-in-duel' : 'source-mismatch' } });
      continue;
    }
    expect(applyNode(board, node, context.catalog).ok).toBe(true);
    if (location.zone === 'monster') {
      const taken = { ...card, location: { ...location, controller: 'opponent' as const } };
      const field = { ...state, cards: [taken, ...state.cards.slice(1)] };
      const attempted = kind === 'activate' ? { ...describedActivation(field, taken), clauses: [] }
        : describedProcedure(field, taken);
      expect(applyNode(field, attempted, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'source-mismatch' } });
    }
    const other = { ...board, cards: [{ ...card, owner: 'opponent' as const }, ...board.cards.slice(1)] };
    expect(applyNode(other, node, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'source-mismatch' } });
    expect(applyNode(board, { ...node, processing: { mode: 'automatic' } }, context.catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'description-needs-manual' } });
    for (const key of ['playerChoice', 'evidenceNote']) {
      const blank = { ...node, processing: { ...manualNotes(node.id), [key]: '  ' } };
      expect(decodeExecutableNode(blank)).toMatchObject({ ok: false, diagnostic: { path: ['processing', key] } });
      expect(applyNode(board, blank, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'manual-record-invalid' } });
    }
  }
});

it('keeps a described link independent of matching authored keys and rejects catalog claims, usages and restrictions', () => {
  const { state } = openingScene();
  const node = describedActivation(state);
  const local = node.lifecycle.link.effect;
  const first = authored.cards.find(c => c.konamiId === local.konamiId)!.effects[0];
  const collision = { ...authored, cards: authored.cards.map(c => c.konamiId !== local.konamiId ? c : { ...c,
    effects: [{ ...first, effectKey: local.effectKey, revision: local.revision, printedLabel: local.printedLabel,
      timing: { ...first.timing, phases: ['end' as const] } }] }) };
  expect(commitRecord(state, node, collision).judgment?.origin).toBe('manual');
  expect(applyNode(state, { ...node, versions: { ...node.versions, definitions: [effect] } }, collision))
    .toMatchObject({ ok: false, diagnostic: { code: 'manual-clause-mismatch' } });
  expect(applyNode(state, { ...node, usageTransitions: [{ kind: 'usage', effect, transition: 'consume',
    commitment: { linkId: node.lifecycle.link.id }, subject: { scope: 'cardName', player: 'self',
      policyKey: 'policy', konamiId: effect.konamiId } }] }, collision)).toMatchObject({
    ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  expect(applyNode(state, { ...node, clauses: [clause('limit', 'activation', { kind: 'applyRestriction',
    restriction: { id: 'limit', startsAt: node.id, player: 'self', source: node.lifecycle.link.source,
      definition: { key: 'limit', action: 'move', affectedSide: 'actor', duration: 'endOfTurn',
        starts: 'activation', forbidden: { zones: ['hand'], side: 'actor' } } } })] }, collision))
    .toMatchObject({ ok: false, diagnostic: { code: 'description-restriction' } });
});

it('refuses described entries in an ordered trigger list and cannot consume a pending authored trigger', () => {
  const { state } = openingScene();
  const node = describedActivation(state);
  const { source, effect: description } = node.lifecycle.link;
  const procedure = { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:triggers' } } as const;
  const invalid = plainStep(state, 'node:triggers', { ...procedure, triggerOrder: [{ source, effect: description }] });
  expect(applyNode(state, invalid, authored)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-order-invalid' } });
  expect(decodeExecutableNode(invalid).ok).toBe(false);
  expect(decodeGameState({ ...state, pendingTriggers: [{ source, effect: description }] }).ok).toBe(false);
  const pending = commitRecord(state, plainStep(state, 'node:triggers', { ...procedure,
    triggerOrder: [{ source, effect }] }), createTriggerCatalog(effect)).value;
  expect(applyNode(pending, describedActivation(pending), authored)).toMatchObject({
    ok: false, diagnostic: { code: 'trigger-order-invalid' } });
});

it.each(['sendToGraveyard', 'stayOnField'] as const)('places a described Spell and honors %s for the same occurrence', disposition => {
  const { state } = openingScene();
  const card = state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === 90003)!;
  const to = { zone: 'spellTrap', player: 'self', controller: 'self', face: 'up', position: 'spellTrap',
    slot: 1, occurrenceId: 'occurrence:spell' } as const;
  const activate = describedActivation(state, card, 'self', { domain: 'spellTrap', activation: disposition });
  expect(applyNode(state, { ...activate, clauses: [] }, context.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'description-placement' } });
  const placed = commitRecord(state, { ...activate, clauses: [clause('place', 'activation',
    move(card, to, 'place', 'rule'))] }).value;
  const pending = placed.chain!.links[0];
  expect(pending.activationPlacement).toEqual(to);
  const passed = commitRecord(placed, passStep(placed)).value;
  const resolving = commitRecord(passed, resolutionStep(passed)).value;
  const cleanup = closeStep(resolving);
  const source = { instanceId: card.instanceId, location: to };
  const send = clause('cleanup', 'chainClose', move(source, graveyard, 'send', 'rule'));
  if (disposition === 'sendToGraveyard') {
    expect(pending.cleanupSource).toEqual({ instanceId: card.instanceId, occurrenceId: to.occurrenceId });
    expect(applyNode(resolving, cleanup, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'chain-cleanup-missing' } });
    const wrong = clause('cleanup', 'chainClose', move(source, hand, 'return', 'rule'));
    expect(applyNode(resolving, { ...cleanup, clauses: [wrong] }, context.catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'chain-cleanup-unbound' } });
    expect(commitRecord(resolving, { ...cleanup, clauses: [send] }).value.cards.find(c => c.instanceId === card.instanceId)?.location)
      .toEqual(graveyard);
  } else {
    expect(pending.cleanupSource).toBeUndefined();
    expect(commitRecord(resolving, cleanup).value.cards.find(c => c.instanceId === card.instanceId)?.location).toEqual(to);
  }
});

it.each([0, 4])('keeps a described Pendulum scale in the chosen end slot %i after chain close', slot => {
  const { state } = openingScene();
  const card = state.cards.find(c => c.location.zone === 'hand'
    && c.identity.kind === 'known' && c.identity.konamiId === 90002)!;
  const to = { zone: 'spellTrap', player: 'self', controller: 'self', face: 'up',
    position: 'pendulum', slot, occurrenceId: 'occurrence:scale' } as const;
  const activate = describedActivation(state, card, 'self', { domain: 'spellTrap', activation: 'stayOnField' });
  const place = clause('place', 'activation', move(card, to, 'place', 'rule'));
  const temporary = describedActivation(state, card, 'self', { domain: 'spellTrap', activation: 'sendToGraveyard' });
  expect(applyNode(state, { ...temporary, clauses: [place] }, context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'description-placement' } });
  const placed = commitRecord(state, { ...activate, clauses: [place] }).value;
  expect(placed.chain!.links[0].activationPlacement).toEqual(to);
  expect(placed.chain!.links[0].cleanupSource).toBeUndefined();
  const passed = commitRecord(placed, passStep(placed)).value;
  const resolved = commitRecord(passed, resolutionStep(passed)).value;
  const closed = commitRecord(resolved, closeStep(resolved)).value;
  expect(closed.chain).toBeNull();
  expect(closed.cards.find(c => c.instanceId === card.instanceId)?.location).toEqual(to);
});

it.each(['pendulum', 'spellTrap'] as const)('refuses a described %s placement from hand as Chain Link 2', position => {
  const { state } = openingScene();
  const waiting = commitRecord(state, describedActivation(state)).value;
  const konamiId = position === 'pendulum' ? 90002 : 90003;
  const card = waiting.cards.find(entry => entry.location.zone === 'hand'
    && entry.identity.kind === 'known' && entry.identity.konamiId === konamiId)!;
  const to = { zone: 'spellTrap', player: 'self', controller: 'self', face: 'up',
    position, slot: 0, occurrenceId: 'occurrence:response' } as const;
  const activate = describedActivation(waiting, card, 'self',
    { domain: 'spellTrap', activation: 'stayOnField' }, 'response');
  expect(activate.lifecycle.link.number).toBe(2);
  expect(activate.lifecycle.respondsTo).toEqual(waiting.window);
  const original = structuredClone(waiting);
  const clauses = [clause('place', 'activation', move(card, to, 'place', 'rule'))];
  expect(applyNode(waiting, { ...activate, clauses }, context.catalog, 'commit'))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'effect-timing-invalid' } });
  expect(waiting).toEqual(original);
});

it('uses the reducer diagnostics for a non-Pendulum card or a middle scale slot', () => {
  const { state } = openingScene();
  for (const [konamiId, slot, code] of [[90003, 0, 'pendulum-scale-type-invalid'], [90002, 2, 'field-slot-invalid']] as const) {
    const card = state.cards.find(c => c.location.zone === 'hand' && c.identity.kind === 'known'
      && c.identity.konamiId === konamiId)!;
    const to = { zone: 'spellTrap', player: 'self', controller: 'self', face: 'up',
      position: 'pendulum', slot, occurrenceId: 'occurrence:scale' } as const;
    const node = describedActivation(state, card, 'self', { domain: 'spellTrap', activation: 'stayOnField' });
    const clauses = [clause('place', 'activation', move(card, to, 'place', 'rule'))];
    expect(applyNode(state, { ...node, clauses }, context.catalog)).toMatchObject({ ok: false, diagnostic: { code } });
  }
});

it('turns a Set Spell face-up in its original slot and leaves a graveyard Spell effect off the field', () => {
  const { state } = openingScene();
  const card = state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === 90003)!;
  const set = { zone: 'spellTrap', player: 'self', controller: 'self', face: 'down', position: 'spellTrap',
    slot: 2, occurrenceId: 'occurrence:set' } as const;
  const board = apply(state, move(card, set, 'place', 'rule'));
  const source = board.cards.find(c => c.instanceId === card.instanceId)!;
  const node = describedActivation(board, source, 'self', { domain: 'spellTrap', activation: 'sendToGraveyard' });
  const up = { ...set, face: 'up' } as const;
  for (const slot of [1, 2]) {
    const result = applyNode(board, { ...node, clauses: [clause('flip', 'activation', move(source, { ...up, slot }, 'place', 'rule'))] }, context.catalog);
    if (slot === 2) expect(result).toMatchObject({ ok: true, value: { chain: { links: [{ activationPlacement: up }] } } });
    else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'set-slot-invalid' } });
  }
  const gy = apply(state, move(card, graveyard, 'send', 'effect'));
  const inGrave = gy.cards.find(c => c.instanceId === card.instanceId)!;
  const effectNode = describedActivation(gy, inGrave, 'self', { domain: 'spellTrap', activation: 'effect' });
  expect(commitRecord(gy, { ...effectNode, clauses: [] }).value.chain!.links[0].cleanupSource).toBeUndefined();
});

it('preserves the three missing-revision paths and allows a separate described attempt', () => {
  const { state } = openingScene();
  const node = activation(state, 'missing', state.cards[0]);
  const missing = { ...effect, revision: 'unavailable' };
  const pinned = { ...node, lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: missing } },
    versions: { ...node.versions, definitions: [missing] } };
  const manual = { ...pinned, processing: manualNotes(node.id), clauses: [clause('cost', 'activation',
    move(state.cards[0], graveyard, 'discard', 'cost'))] };
  expect(applyNode(state, pinned, authored, 'commit')).toMatchObject({ ok: true,
    judgment: { status: '情報不足', finding: { code: 'definition-missing' } } });
  expect(applyNode(state, { ...pinned, processing: manualNotes(node.id) }, authored, 'commit'))
    .toMatchObject({ ok: false, diagnostic: { code: 'manual-clause-mismatch' } });
  expect(applyNode(state, manual, authored, 'commit')).toMatchObject({ ok: false, diagnostic: { code: 'definition-missing' } });
  expect(applyNode(state, { ...manual, processing: { mode: 'automatic' } }, authored, 'commit'))
    .toMatchObject({ ok: false, diagnostic: { code: 'definition-missing' } });
  expect(applyNode(state, { ...manual, versions: { ...manual.versions, evaluator: '3' } }, authored, 'replay'))
    .toMatchObject({ ok: true, judgment: { status: '情報不足', finding: { code: 'definition-missing' } } });
  expect(commitRecord(state, describedActivation(state), authored).judgment?.origin).toBe('manual');
});

it('allows an unnamed source without a catalog pin', () => {
  const { state } = openingScene();
  const card = { ...state.cards[0], identity: { kind: 'anonymous', attributes: {} } as const };
  const board = { ...state, cards: [card, ...state.cards.slice(1)] };
  const node = describedActivation(board, card);
  const description = describePlayerEffect(card, node.id, { domain: 'monster' });
  expect(description.printedLabel).toBeNull();
  const link = { ...node.lifecycle.link, effect: description };
  expect(commitRecord(board, { ...node, lifecycle: { ...node.lifecycle, link } }).judgment?.origin).toBe('manual');
});
