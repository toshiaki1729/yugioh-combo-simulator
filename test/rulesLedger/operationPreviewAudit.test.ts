import { expect, it } from 'vitest';
import { applyNode, type Evidence, type FieldPlacement } from '../../src/core';
import { commitBareProcedure } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activation, clause } from '../core/helpers/historyNodes';
import { commitRecord, describedActivation, openingScene, passStep, resolutionStep } from '../core/helpers/describedScene';
import { graveyard, move } from '../core/helpers/reducerBoards';
import { at, definition, reference, withEffects } from '../moves/draftScene';
import { monster, scene } from '../moves/scene';
import { preview } from './operationAuditScene';

it('returns the replacement diagnostic as an accepted preview judgment [V83.applyOperations.describeReplacement.object.1] [V83.applyOperations.describeReplacement.failOperation.1] [V83.applyOperations.applyOperations.wrapper.Sb2a451afbcd5eb2b]', () => {
  const route = scene();
  const source = route.state.cards[0];
  const provider = route.state.cards[3];
  const active = { ...route.state, cards: route.state.cards.map(card => card !== provider ? card : {
    ...card, location: { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0, face: 'up',
      position: 'spellTrap', occurrenceId: 'occurrence:replacement' } as const,
  }) };
  const evidence: Evidence = { id: 'replacement', kind: 'supplement', context: { format: 'OCG' },
    url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6682&request_locale=ja',
    sourceRevision: 'test', premises: [], derivedFrom: [], isUnconfirmed: false };
  const effect = definition([], { konamiId: 90003, domain: 'spellTrap',
    timing: { opportunity: 'continuous', phases: ['main1'] },
    discardReplacement: { evidenceId: evidence.id, to: 'banished', face: 'up' } });
  const catalog = { ...withEffects(route, effect).catalog, evidence: [evidence] };
  const discard = move(source, graveyard, 'discard', 'cost');
  const banished = { zone: 'banished', face: 'up', player: 'self' } as const;
  const operation = { ...discard, to: banished,
    replacedBy: { cause: 'effect', evidenceId: evidence.id, effect: reference(effect) } } as const;
  expect(preview(active, [operation], { catalog })).toMatchObject({ ok: true,
    value: { cards: expect.arrayContaining([expect.objectContaining({ instanceId: source.instanceId,
      location: banished })]) },
    judgment: { status: '自動判定未対応', origin: 'recomputed', scope: 'condition',
      finding: { code: 'replacement-not-evaluated', nodeId: 'node:operations-audit', path: ['operations', 0] },
      evidenceIds: [evidence.id] } });
  const ordinary = preview(route.state, [discard], { catalog });
  expect(valueOf(ordinary).cards[0].location).toEqual(graveyard);
  expect(ordinary).not.toHaveProperty('judgment');
  expect(preview(active, [{ ...operation, to: { ...banished, face: 'down' } }], { catalog }))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'replacement-mismatch' } });
});

it('returns the field entry diagnostic as a judgment and replays its pinned record [V83.fieldEntry.judgeFieldEntries.object.1] [V83.fieldEntry.judgeFieldEntries.failOperation.1] [V83.applyOperations.applyOperations.wrapper.Sb2a451afbcd5eb2b] [V83.fieldEntry.judgeFieldEntries.wrapper.S9e58d8207a459ab6] [V83.fieldEntry.checkFieldEntries.failOperation.1]', () => {
  const original = scene();
  const route = withEffects(original, definition([{
    key: 'unread-field-entry', phase: 'procedure', capability: 'unsupported', isMandatory: true,
    sourceText: '未確認の永続効果', fieldEntryZones: ['monster'], choices: [], evidenceId: 'unread',
  }], { timing: { opportunity: 'continuous', phases: ['main1'] } }));
  const source = route.state.cards[0];
  const request = { kind: 'normal', card: source.instanceId, destination: monster(0), materials: [] } as const;
  const before = structuredClone(route.state);
  const checked = valueOf(commitBareProcedure(route, request));
  const recorded = checked.nodes[0].executable;
  const expected = { status: '自動判定未対応', evidenceIds: ['unread'], finding: {
    code: 'field-entry-unsupported', clauseKey: 'unread-field-entry', path: ['fieldEntries', 0],
  } };
  expect(checked.nodes[0].historical.judgment).toMatchObject(expected);
  const operations = recorded.clauses.flatMap(clause => clause.operations);
  const context = { catalog: route.catalog, phase: 'procedure' } as const;
  expect(preview(route.state, operations, context)).toMatchObject({ ok: true, judgment: expected });
  const noEntry = preview(route.state, operations, { ...context, catalog: original.catalog });
  expect(noEntry.ok).toBe(true);
  expect(noEntry).not.toHaveProperty('judgment');
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, recorded, route.catalog, intent)).toMatchObject({ ok: true, judgment: expected });
  }
  const missing = { ...recorded, fieldEntries: [] };
  expect(applyNode(route.state, missing, route.catalog, 'replay')).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'field-entry-record-mismatch',
      clauseKey: 'unread-field-entry', path: ['fieldEntries'] } });
  expect(applyNode(route.state, missing, route.catalog, 'commit')).toMatchObject({ ok: true, judgment: expected });
  expect(route.state).toEqual(before);
});

it('requires a declaration actor and phase and records only the actor’s declaration [V83.applyOperations.applyDeclaration.wrapper.S0db4cb3ed7d5097a] [V83.applyOperations.applyDeclaration.failOperation.2]', () => {
  const { state } = scene();
  const operation = { kind: 'declareName', player: 'self', historyKey: 'prohibition', konamiId: 90001 } as const;
  const result = preview(state, [operation], { phase: 'activation' });
  expect(valueOf(result).declarations).toEqual([{ player: 'self', historyKey: 'prohibition',
    konamiId: 90001, turn: state.turn }]);
  expect(preview(state, [operation], { actor: 'opponent', phase: 'activation' })).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' },
  });
  expect(preview(state, [operation], { phase: undefined })).toMatchObject({ ok: false,
    status: '自動判定未対応', diagnostic: { code: 'operation-unsupported' } });
});

it('previews a payment against the payer’s LP and refuses further operations at zero LP [V83.applyOperations.applyPayment.wrapper.S20ba6bfe4c770f82] [V83.applyOperations.reduceOperation.failOperation.1]', () => {
  const { state } = scene();
  const pay = { kind: 'payLifePoints', player: 'opponent', amount: 1 } as const;
  const paid = valueOf(preview(state, [pay]));
  expect(paid.players.opponent.lifePoints).toBe(state.players.opponent.lifePoints - 1);
  expect(paid.players.self.lifePoints).toBe(state.players.self.lifePoints);
  const next = { kind: 'shuffle', outcome: 'unknown', player: 'self' } as const;
  expect(preview(state, [pay, next]).ok).toBe(true);
  const ended = { ...state, players: { ...state.players,
    opponent: { ...state.players.opponent, lifePoints: 0 } } };
  expect(preview(ended, [next])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'duel-ended', path: ['operations', 0] } });
});

it('separates an activation preview from a preview with the wrong clause phase [V83.applyOperations.getPreviewEffectLink.failNode.1] [V83.applyOperations.getPreviewEffectLink.wrapper.S58706b2460ee5e5a]', () => {
  const effect = definition([]);
  const route = withEffects(scene(), effect);
  const node = activation(route.state, 'audit-preview', at(route.state.cards[0]));
  const point = { ...node.lifecycle, link: { ...node.lifecycle.link, effect: reference(effect) } };
  const frame = { catalog: route.catalog, activation: point, nodeId: node.id };
  expect(preview(route.state, [], { ...frame, phase: 'activation' })).toMatchObject({ ok: true,
    value: { chain: null, window: null } });
  expect(preview(route.state, [], { ...frame, phase: 'resolution' })).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'clause-phase-invalid', path: ['phase'] } });
  expect(preview(route.state, [], { ...frame, activation: undefined })).toMatchObject({ ok: true,
    value: { chain: null, window: null } });
});

it('uses an opposing resolving link for the reserved hand exception, but never a negated link [V83.applyOperations.getPreviewEffectLink.wrapper.S58706b2460ee5e5a] [V83.moveRules.checkReservedHandChoice.wrapper.S7aa9da4fb99e6460] [V83.moveRules.checkOpeningReservations.wrapper.Sd8954fea2e45e0e2] [V83.moveRules.checkReservedCost.wrapper.S1fc9765113afd2b1]', () => {
  const original = openingScene().state;
  const reserved = original.cards[4];
  const shown = valueOf(preview(original, [{ kind: 'reveal', card: at(reserved), toPlayer: 'opponent' }]));
  const board = { ...shown, reserved: [reserved.instanceId] };
  const opponent = { instanceId: 'instance:opposing-source', owner: 'opponent', identity: board.cards[0].identity,
    location: { zone: 'hand', player: 'opponent' } } as const;
  const node = describedActivation(board, { ...opponent, knownTo: ['opponent'] }, 'opponent');
  const acted = commitRecord(board, { ...node, premises: [{ kind: 'introduce', cards: [opponent],
    assumptions: [], evidenceIds: [] }] }).value;
  const passed = commitRecord(acted, passStep(acted)).value;
  const to = { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0,
    face: 'down', position: 'spellTrap', occurrenceId: 'occurrence:opposing-effect' } as const;
  const operation = move(reserved, to, 'place', 'effect');
  const context = { actor: 'opponent', phase: 'resolution' } as const;
  const previewed = preview(passed, [operation], context);
  expect(previewed).toMatchObject({ ok: true });
  const done = valueOf(previewed);
  expect(done.cards.find(card => card.instanceId === reserved.instanceId)?.location).toEqual(to);
  const resolved = commitRecord(passed, resolutionStep(passed, [clause('place', 'resolution', operation)])).value;
  expect(done.cards).toEqual(resolved.cards);
  const chain = passed.chain!;
  const negated = { ...passed, chain: { ...chain, links: chain.links.map(row =>
    row.status === 'pending' ? { ...row, status: 'effectNegated' as const } : row) } };
  const refused = { ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' } };
  expect(preview(negated, [operation], context)).toMatchObject(refused);
  expect(preview(acted, [operation], context)).toMatchObject(refused);
  expect(preview(passed, [operation], { ...context, phase: 'procedure' })).toMatchObject(refused);
  expect(preview(board, [operation], context)).toMatchObject(refused);
  const payment = { kind: 'payLifePoints', player: 'self', amount: 1 } as const;
  expect(valueOf(preview(board, [payment])).players.self.lifePoints).toBe(board.players.self.lifePoints - 1);
  expect(preview(board, [{ ...payment, amount: -1 }, operation], context)).toMatchObject({ ...refused,
    diagnostic: { code: 'reserved-hand-choice', path: ['operations', 1, 'card'] } });
  const fieldCard = done.cards.find(card => card.instanceId === reserved.instanceId)!;
  const ordinary = move(fieldCard, { ...to, slot: 1 }, 'place', 'effect');
  const moved = valueOf(preview(done, [ordinary]));
  expect(moved.cards.find(card => card.instanceId === reserved.instanceId)?.location).toEqual(ordinary.to);
});

it('rejects orphaned Xyz material at the end of preview and permits explicit disposal [V83.applyOperations.checkRemainingMaterials.wrapper.S99935409dadcd3bf] [V83.applyOperations.checkRemainingMaterials.failOperation.1] [V83.applyOperations.applyDetach.failOperation.1]', () => {
  const { state } = scene();
  const xyz = state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 90103)!;
  const position: FieldPlacement = { ...monster(0), face: 'up', position: 'attack', controller: 'self',
    occurrenceId: 'occurrence:xyz' };
  const host = { instanceId: xyz.instanceId, occurrenceId: position.occurrenceId };
  const material = state.cards[0];
  const ready = { ...state, cards: state.cards.map(card => card === xyz ? { ...card, location: position }
    : card === material ? { ...card, location: { zone: 'material', host } as const } : card) };
  const send = move({ ...xyz, location: position }, graveyard, 'send', 'effect');
  expect(preview(ready, [send])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'material-host-left', detail: material.instanceId } });
  const detach = { kind: 'detach', host, material: material.instanceId, to: graveyard } as const;
  const disposed = valueOf(preview(ready, [detach, send]));
  for (const id of [xyz.instanceId, material.instanceId]) {
    expect(disposed.cards.find(card => card.instanceId === id)?.location).toEqual(graveyard);
  }
  expect(preview(ready, [{ ...detach, material: state.cards[1].instanceId }])).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'material-not-attached', path: ['operations', 0, 'host'] },
  });
});
