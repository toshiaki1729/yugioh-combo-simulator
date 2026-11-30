import { expect, it } from 'vitest';
import { applyNode, applyOperations } from '../../src/core';
import { catalog as authored, valueOf } from './helpers/branchRoute';
import { clause, activation } from './helpers/historyNodes';
import { commitRecord, closeStep, describedActivation, describedProcedure, openingScene,
  passStep, plainStep, resolutionStep } from './helpers/describedScene';
import { context, graveyard, monster, move, summon } from './helpers/reducerBoards';

it.each(['Normal Summon', 'monster Set', 'Spell/Trap Set'] as const)(
  'refuses a reserved %s on commit and preserves evaluator 1–3 replay', action => {
    const { state } = openingScene();
    const card = state.cards[action === 'Spell/Trap Set' ? 4 : 0];
    const board = { ...state, reserved: [card.instanceId] };
    const slot = { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0, face: 'down',
      position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
    const field = monster(card);
    const operation = action === 'Spell/Trap Set' ? move(card, slot, 'place', 'rule')
      : summon(card, action === 'monster Set' ? { ...field, face: 'down', position: 'defense' } : field, 'normal');
    const record = plainStep(board, 'node:place', { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:place' } }, [clause('place', 'procedure', operation)]);
    const refusal = { ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' } };
    for (const evaluator of ['1', '2', '3']) {
      const old = { ...record, versions: { ...record.versions, evaluator } };
      expect(applyNode(board, old, context.catalog, 'commit')).toMatchObject(refusal);
      expect(applyNode(board, old, context.catalog, 'replay')).toMatchObject({ ok: true });
    }
    expect(applyNode(board, record, context.catalog, 'replay')).toMatchObject(refusal);
    expect(applyOperations(board, [operation], context)).toMatchObject(refusal);
    expect(applyNode(board, describedProcedure(board, board.cards[1], [operation]), context.catalog)).toMatchObject(refusal);
    expect(board.cards).toEqual(state.cards);
  });

it('refuses both authored and player-described hand activations before costs', () => {
  const { state } = openingScene();
  const card = state.cards[0];
  const board = { ...state, reserved: [card.instanceId] };
  const defined = activation(board, 'defined', card);
  for (const node of [defined, describedActivation(board)]) {
    expect(applyNode(board, node, authored)).toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: 'reserved-hand-choice', path: ['lifecycle', 'link', 'source'] } });
  }
  expect(applyNode(board, { ...defined, versions: { ...defined.versions, evaluator: '3' } }, authored, 'replay').ok).toBe(true);
  expect(board.cards[0].location.zone).toBe('hand');
  expect(board.chain).toBeNull();
});

it('checks the other hand cards used as a described cost or summon material', () => {
  const { state } = openingScene();
  const card = state.cards[1];
  const board = { ...state, reserved: [card.instanceId] };
  const activate = describedActivation(board);
  const discard = move(card, graveyard, 'discard', 'cost');
  expect(applyNode(board, { ...activate, clauses: [clause('cost', 'activation', discard)] }, context.catalog))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-cost' } });
  const source = board.cards[0];
  const summonCard = summon(source, monster(source), 'special', [{ card, to: graveyard }]);
  expect(applyNode(board, describedProcedure(board, source, [summonCard]), context.catalog))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-summon-material' } });
  const attach = { kind: 'attach', card, host: { instanceId: source.instanceId, occurrenceId: 'occurrence:xyz' } } as const;
  for (const material of [attach, move(card, graveyard, 'material', 'effect')]) {
    expect(applyNode(board, describedProcedure(board, source, [material]), context.catalog))
      .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' } });
  }
});

it('checks the payment cause for both material move reasons and preserves evaluator 1–3 replay', () => {
  const { state } = openingScene();
  const card = state.cards[1];
  const board = { ...state, reserved: [card.instanceId] };
  for (const cause of ['summonMaterial', 'cost'] as const) {
    const refusal = { ok: false, status: '条件を満たさない',
      diagnostic: { code: cause === 'cost' ? 'reserved-hand-cost' : 'reserved-hand-choice' } };
    for (const reason of ['send', 'material'] as const) {
      const payment = move(card, graveyard, reason, cause);
      const procedure = describedProcedure(board, state.cards[0], [payment]);
      expect(applyNode(board, procedure, context.catalog, 'commit')).toMatchObject(refusal);
      expect(applyOperations(board, [payment], context)).toMatchObject(refusal);
      const bare = plainStep(board, procedure.id, { kind: 'procedure', opens: procedure.lifecycle.opens },
        procedure.clauses);
      for (const evaluator of ['1', '2', '3']) {
        const old = { ...bare, versions: { ...bare.versions, evaluator } };
        expect(applyNode(board, old, context.catalog, 'replay')).toMatchObject(
          cause === 'cost' ? refusal : { ok: true });
      }
    }
  }
});

it.each(['rule', 'effect'] as const)('refuses a Set with cause %s and an opposing actor but no link', cause => {
  const { state } = openingScene();
  const card = state.cards[4];
  const board = { ...state, reserved: [card.instanceId] };
  const to = { zone: 'spellTrap', controller: 'self', player: 'self', slot: 0, face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
  const operation = move(card, to, 'place', cause);
  const node = plainStep(board, 'node:set', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:set' } }, [clause('set', 'procedure', operation)], 'opponent');
  const refusal = { ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' } };
  expect(applyNode(board, node, context.catalog, 'commit')).toMatchObject(refusal);
  expect(applyOperations(board, [operation], { ...context, actor: 'opponent' })).toMatchObject(refusal);
  expect(board.cards[4].location.zone).toBe('hand');
});

it('allows an opposing link to place the owner’s reserved hand card by effect', () => {
  const original = openingScene().state;
  const reserved = original.cards[4];
  const state = valueOf(applyOperations(original, [
    { kind: 'reveal', card: reserved, toPlayer: 'opponent' },
  ], context));
  const ghost = { instanceId: 'instance:opponent', owner: 'opponent', identity: state.cards[0].identity,
    location: { zone: 'hand', player: 'opponent' } } as const;
  const board = { ...state, reserved: [reserved.instanceId] };
  const node = describedActivation(board, { ...ghost, knownTo: ['opponent'] }, 'opponent');
  const activated = commitRecord(board, { ...node, premises: [{ kind: 'introduce', cards: [ghost],
    assumptions: ['相手の手札にあります。'], evidenceIds: [] }] }).value;
  expect(activated.chain?.links[0].link.actor).toBe('opponent');
  const passed = commitRecord(activated, passStep(activated)).value;
  const to = { zone: 'spellTrap', controller: 'self', player: 'self', slot: 0, face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:opposing-effect' } as const;
  const operation = move(reserved, to, 'place', 'effect');
  const resolve = resolutionStep(passed, [clause('place', 'resolution', operation)]);
  const refusal = { ok: false, diagnostic: { code: 'reserved-hand-choice' } };
  expect(applyOperations(activated, [operation], { ...context, phase: 'resolution' })).toMatchObject(refusal);
  expect(applyOperations(passed, [operation], { ...context, actor: 'self' })).toMatchObject(refusal);
  expect(applyOperations(passed, [operation], { ...context, phase: 'procedure' })).toMatchObject(refusal);
  for (const cause of ['rule', 'cost', 'summonMaterial'] as const) {
    const payment = { ...operation, cause };
    const denied = { ok: false, diagnostic: { code: cause === 'cost' ? 'reserved-hand-cost' : 'reserved-hand-choice' } };
    expect(applyNode(passed, resolutionStep(passed, [clause('place', 'resolution', payment)]),
      context.catalog)).toMatchObject(denied);
    expect(applyOperations(passed, [payment], context)).toMatchObject(denied);
  }
  const preview = applyOperations(passed, [operation], { ...context, actor: 'opponent', phase: 'resolution' });
  const resolved = commitRecord(passed, resolve).value;
  expect(preview).toMatchObject({ ok: true, value: { cards: resolved.cards } });
  expect(commitRecord(resolved, closeStep(resolved)).value.cards.find(c => c.instanceId === reserved.instanceId)?.location).toEqual(to);
});

it('previews an opposing effect at activation only with its matching link and source', () => {
  const original = openingScene().state;
  const reserved = original.cards[4];
  const state = valueOf(applyOperations(original, [
    { kind: 'reveal', card: reserved, toPlayer: 'opponent' },
  ], context));
  const ghost = { instanceId: 'instance:opponent', owner: 'opponent', identity: state.cards[0].identity,
    location: { zone: 'hand', player: 'opponent' } } as const;
  const introduce = plainStep(state, 'node:introduce', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:introduce' } });
  const board = commitRecord({ ...state, reserved: [reserved.instanceId] }, { ...introduce,
    premises: [{ kind: 'introduce', cards: [ghost], assumptions: [], evidenceIds: [] }] }).value;
  const source = board.cards.find(card => card.instanceId === ghost.instanceId)!;
  const activation = describedActivation(board, source, 'opponent');
  const to = { zone: 'spellTrap', controller: 'self', player: 'self', slot: 2, face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
  const placement = move(reserved, to, 'place', 'effect');
  const operations = [...activation.clauses[0].operations, placement];
  const clauses = [clause('activate', 'activation', ...operations)];
  const preview = { ...context, nodeId: activation.id, activation: activation.lifecycle };
  const committed = commitRecord(board, { ...activation, clauses }).value;
  expect(applyOperations(board, operations, preview)).toMatchObject({ ok: true, value: { cards: committed.cards } });
  expect(applyOperations(board, operations, { ...preview, actor: 'self' }))
    .toMatchObject({ ok: false, diagnostic: { code: 'link-mismatch' } });
  const link = { ...activation.lifecycle.link, source: state.cards[0] };
  const wrong = { ...activation.lifecycle, link };
  expect(applyOperations(board, [placement], { ...preview, activation: wrong }))
    .toMatchObject({ ok: false, diagnostic: { code: 'source-mismatch' } });
  expect(applyNode(board, { ...activation, lifecycle: wrong, clauses }, context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'source-mismatch' } });
});

it.each([
  { owner: 'opponent', zone: 'deck' }, { owner: 'self', zone: 'hand' },
] as const)('refuses a described opposing activation from a $owner-owned card in the opponent’s $zone in preview and commit', ({ owner, zone }) => {
  const { state } = openingScene();
  const reserved = state.cards[4];
  const otherHand = { zone: 'hand', player: 'opponent' } as const;
  const introduced = { instanceId: 'instance:opponent', owner: 'opponent',
    identity: state.cards[0].identity, location: otherHand } as const;
  const source = owner === 'opponent' ? introduced : state.cards[0];
  const destination = { zone, player: 'opponent' } as const;
  const transfer = move(source, destination, zone === 'deck' ? 'return' : 'addToHand', 'effect');
  const setup = plainStep(state, 'node:setup', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:setup' } }, [clause('transfer', 'procedure', transfer)]);
  const board = commitRecord({ ...state, reserved: [reserved.instanceId] }, { ...setup,
    premises: [{ kind: 'introduce', cards: [introduced], assumptions: [], evidenceIds: [] }] }).value;
  const moved = board.cards.find(card => card.instanceId === source.instanceId)!;
  expect(moved).toMatchObject({ owner, location: destination });
  const activation = describedActivation(board, moved, 'opponent');
  const to = { zone: 'spellTrap', controller: 'self', player: 'self', slot: 2, face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
  const placement = move(reserved, to, 'place', 'effect');
  const clauses = [clause('place', 'activation', placement)];
  const refusal = { ok: false, diagnostic: { code: 'source-mismatch',
    path: ['lifecycle', 'link', 'source'], detail: moved.instanceId } };
  expect(applyNode(board, { ...activation, clauses }, context.catalog, 'commit')).toMatchObject(refusal);
  expect(applyOperations(board, [placement], { ...context, nodeId: activation.id, activation: activation.lifecycle }))
    .toMatchObject(refusal);
});

it('checks the reserved card’s owner after an effect transfers it to the other hand', () => {
  const { state } = openingScene();
  const card = state.cards[4];
  const otherHand = { zone: 'hand', player: 'opponent' } as const;
  const board = valueOf(applyOperations({ ...state, reserved: [card.instanceId] },
    [move(card, otherHand, 'addToHand', 'effect')], context));
  const transferred = board.cards.find(entry => entry.instanceId === card.instanceId)!;
  expect(transferred).toMatchObject({ owner: 'self', location: otherHand });
  const activated = commitRecord(board, describedActivation(board)).value;
  const passed = commitRecord(activated, passStep(activated)).value;
  const to = { zone: 'spellTrap', controller: 'self', player: 'self', slot: 2, face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
  const place = move(transferred, to, 'place', 'effect');
  const node = resolutionStep(passed, [clause('place', 'resolution', place)]);
  const refusal = { ok: false, diagnostic: { code: 'reserved-hand-choice' } };
  expect(applyOperations(passed, [place], context)).toMatchObject(refusal);
  expect(applyNode(passed, node, context.catalog)).toMatchObject(refusal);
});
