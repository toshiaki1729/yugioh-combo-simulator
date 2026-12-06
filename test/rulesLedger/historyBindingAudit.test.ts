import { expect, it } from 'vitest';
import {
  applyNode, checkActivationTargets, decodeExecutableNode, type ClauseOutcome, type ExecutableNode,
} from '../../src/core';
import { commitBareProcedure, commitMoveDraft } from '../../src/moves';
import { evaluateNode } from '../../src/core/history/applyNode';
import { catalog as evidenceCatalog, valueOf } from '../core/helpers/branchRoute';
import { clause as outcome } from '../core/helpers/historyNodes';
import { inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { monster } from '../moves/scene';
import { paperScene as scene } from './historyAuditScene';
import { activationDraft, directActivation, directNode, fieldMonster,
  fieldSpellTrap, prepareCard, spellTrapActivation } from './activationAuditScene';

const payment = { kind: 'payLifePoints', player: 'self', amount: 100 } as const;
const pay = { kind: 'payLifePoints', payer: 'actor', amount: 100 } as const;

function openEffect(...effectClauses: Parameters<typeof definition>[0]) {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const effect = definition(effectClauses);
  const route = withEffects(prepareCard(base, source, fieldMonster(0)), effect);
  return { route, source, effect, node: directActivation(route.state, source, effect) };
}

const skipped = (key: string): ClauseOutcome => ({ ...outcome(key, 'activation'),
  status: 'skipped', code: 'other-option', reason: '別の選択肢を選びました。' });

function expectRefusal(route: ReturnType<typeof scene>, node: ExecutableNode,
  code: string, status: string, path: (string | number)[]) {
  const before = structuredClone(route.state);
  const decoded = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(node))));
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, decoded, route.catalog, intent)).toMatchObject({
      ok: false, judgment: { status, finding: { code, path, nodeId: node.id } },
    });
  }
  expect(route.state).toEqual(before);
}

it('records manual resolution with binding-unsupported as a judgment [V83.bindClauses.judgeBinding.object.2]', () => {
  const supported = clause('resolve', pay, { phase: 'resolution' });
  const unread = { key: supported.key, phase: supported.phase, isMandatory: true, choices: [],
    capability: 'unsupported', sourceText: '自分は 100 LP を払う。', evidenceId: 'unread' } as const;
  for (const def of [supported, unread]) {
    const { route, source } = openEffect(def);
    const activated = commitMoveDraft(route, activationDraft(route, source));
    if (activated.kind !== 'complete') throw new Error('Expected an activation');
    const active = activated.session;
    const draft = inspectAction(active, { kind: 'resolution' }, question =>
      question.kind === 'manualClause' ? {
        kind: 'manual', status: 'applied', operations: [payment],
        notes: { playerChoice: '100 LP を払います。', evidenceNote: '支払いを記録しました。' },
      } : undefined).draft;
    const resolved = commitMoveDraft(active, draft);
    if (resolved.kind !== 'complete') throw new Error('Expected a resolution');
    const start = active.nodes.length;
    const committed = resolved.session.nodes.slice(start);
    const expected = def === unread ? { status: '自動判定未対応', finding: {
      code: 'binding-unsupported', path: ['clauses', 0], clauseKey: 'resolve',
    }, evidenceIds: ['unread'] } : { status: '合法', finding: { code: 'binding-complete' } };
    expect(committed.find(record => record.executable.lifecycle.kind === 'resolve')
      ?.historical.judgment).toMatchObject(expected);
    let board = active.state;
    for (const { executable } of committed) {
      const before = structuredClone(board);
      if (executable.lifecycle.kind === 'resolve' && def === unread) {
        expect(applyNode(board, { ...executable, processing: { mode: 'automatic' } },
          route.catalog)).toMatchObject({ ok: false, status: '自動判定未対応',
          diagnostic: { code: 'manual-required', clauseKey: 'resolve' } });
      }
      const intent = executable.lifecycle.kind === 'resolve' ? 'commit' : 'replay';
      const applied = applyNode(board, executable, route.catalog, intent);
      if (executable.lifecycle.kind === 'resolve') {
        expect(applied).toMatchObject({ ok: true, judgment: expected });
        expect(applyNode(board, executable, route.catalog, 'replay'))
          .toMatchObject({ ok: true, judgment: expected });
      }
      expect(board).toEqual(before);
      board = valueOf(applied);
    }
    expect(board.players.self.lifePoints).toBe(7900);
  }
});

it('records a supported destruction that fails because the target left the field [V83.bindClauses.judgeBinding.object.2]', () => {
  const selector = { zones: ['monster'], side: 'other' } as const;
  const { route: original, source } = openEffect(clause('select', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target', minimum: 1, maximum: 1, selector }],
  }), clause('destroy', { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' },
    { phase: 'resolution', subjectChoice: 'target' }));
  const target = original.opening.hand[1].card.instanceId;
  const route = prepareCard(original, target, fieldMonster(0, 'opponent'));
  const opened = commitMoveDraft(route, activationDraft(route, source, 'self', question =>
    question.kind === 'targets' ? select(target) : undefined));
  if (opened.kind !== 'complete') throw new Error('Expected target selection');
  const active = opened.session;
  const hand = { zone: 'hand', player: 'opponent' } as const;
  const departed = prepareCard(active, target, hand);
  const { read } = inspectAction(departed, { kind: 'resolution' });
  expect(read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'selector-mismatch' } });

  for (const session of [active, departed]) {
    const didTargetLeave = session === departed;
    const draft = inspectAction(session, { kind: 'resolution' }, question =>
      question.kind === 'clauseStatus' && didTargetLeave ? select('fail') : undefined).draft;
    const resolved = commitMoveDraft(session, draft);
    if (resolved.kind !== 'complete') throw new Error('Expected a destruction resolution');
    const [pass, record] = resolved.session.nodes.slice(session.nodes.length);
    const waiting = valueOf(applyNode(session.state, pass.executable, route.catalog));
    const before = structuredClone(waiting);
    expect(record.executable.processing.mode).toBe('automatic');
    expect(record.executable.clauses).toMatchObject(didTargetLeave
      ? [{ clauseKey: 'destroy', status: 'failed', operations: [] }]
      : [{ clauseKey: 'destroy', status: 'applied', operations: [{ kind: 'move' }] }]);
    const expected = didTargetLeave ? { status: '自動判定未対応', finding: {
      code: 'binding-unsupported', path: ['clauses', 0], clauseKey: 'destroy',
    } } : { status: '合法', finding: { code: 'binding-complete' } };
    expect(record.historical.judgment).toMatchObject(expected);
    for (const intent of ['commit', 'replay'] as const) {
      const applied = applyNode(waiting, record.executable, route.catalog, intent);
      expect(applied).toMatchObject({ ok: true, judgment: expected });
      expect(valueOf(applied).cards.find(card => card.instanceId === target)?.location)
        .toEqual(didTargetLeave ? hand : { zone: 'graveyard', player: 'opponent' });
    }
    if (!didTargetLeave) {
      const state = valueOf(applyNode(departed.state, pass.executable, route.catalog));
      expectRefusal({ ...route, state }, record.executable, 'instance-not-in-origin',
        'ルール上不可能', ['clauses', 0, 'operations', 0, 'card']);
    }
    expect(waiting).toEqual(before);
  }
});

it('checks recorded mandatory clauses, their order and their outcomes [V83.bindClauses.checkCompleteness.failNode.1] [V83.bindClauses.checkCompleteness.wrapper.S9b4546b52f048fc9] [V83.bindClauses.bindOutcome.fail.2] [V83.bindClauses.bindOutcome.fail.3] [V83.bindClauses.bindOutcome.fail.4] [V83.bindClauses.bindOutcome.fail.7] [V83.bindClauses.bindOutcome.fail.13] [V83.bindClauses.bindOutcome.wrapper.S4d548be1d3ee2281] [V83.applyClauses.checkClause.failNode.1] [V83.applyClauses.checkClause.failNode.4] [V83.applyClauses.checkClause.wrapper.S8956484736ef5ce8] [V83.applyClauses.checkOpenActivation.wrapper.S9c4b5376a8165431] [V83.applyClauses.prepareClauses.wrapper.S9e645f32f46ece92] [V83.applyClauses.applyClauseOperations.wrapper.S5aa6052085649b97] [V83.activationTargets.checkBoundOperations.failNode.2]', () => {
  const { route, node, source } = openEffect(clause('first', pay), clause('second', pay));
  const recorded = commitMoveDraft(route, activationDraft(route, source));
  if (recorded.kind !== 'complete') throw new Error('Expected a composed activation');
  expect(recorded.session.state.players.self.lifePoints).toBe(7800);
  const [first, second] = recorded.session.nodes[0].executable.clauses;
  expect(applyNode(route.state, { ...node, clauses: [first, second] }, route.catalog))
    .toMatchObject({ ok: true, value: { players: { self: { lifePoints: 7800 } } } });
  const cases = [
    [[first], 'clause-missing', ['clauses']],
    [[{ ...first, clauseKey: 'absent' }, second], 'clause-unbound', ['clauses', 0]],
    [[first, first, second], 'clause-repeated', ['clauses', 1]],
    [[second, first], 'clause-outcome-invalid', ['clauses', 1]],
    [[skipped('first'), second], 'clause-outcome-invalid', ['clauses', 0]],
    [[{ ...first, operations: [] }, second], 'clause-quantity-invalid', ['clauses', 0]],
    [[{ ...first, phase: 'resolution' }, second], 'clause-phase-invalid', ['clauses', 0]],
    [[{ ...skipped('first'), operations: [payment] }, second], 'clause-outcome-invalid',
      ['clauses', 0]],
    [[{ ...first, operations: [{ ...payment, amount: 101 }] }, second], 'clause-operation-invalid',
      ['clauses', 0, 'operations', 0]],
  ] as const;
  for (const [clauses, code, path] of cases) {
    expectRefusal(route, { ...node, clauses }, code, 'ルール上不可能', [...path]);
  }
});

it('keeps prepared field entry pins in replay and refuses missing or contradictory pins [V83.bindFieldEntries.bindFieldEntries.failNode.1] [V83.bindFieldEntries.bindFieldEntries.failNode.2] [V83.bindFieldEntries.finishFieldEntries.failNode.1] [V83.bindFieldEntries.finishFieldEntries.wrapper.Sb40a5a01ed90376a] [V83.bindFieldEntries.bindFieldEntries.wrapper.S4eed5ae8ede207c2] [V83.bindClauses.bindOutcome.fail.1] [V83.bindClauses.bindOutcome.wrapper.S4d548be1d3ee2281] [V83.bindFieldEntries.checkRestrictionSource.wrapper.S1f4939f391926630] [V83.bindFieldEntries.checkRestrictionSource.failNode.1]', () => {
  const effect = definition([clause('lock', { kind: 'restrict', restriction: {
    key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'activate',
    forbidden: { side: 'actor', zones: ['monster'] },
  } }, { phase: 'procedure' })], { timing: { phases: ['main1'], opportunity: 'continuous' } });
  const route = withEffects(scene(), effect);
  const source = route.opening.hand[0].card.instanceId;
  const draft = inspectAction(route, { kind: 'procedure', procedure: 'normal' }, question =>
    select(question.kind === 'source' ? source : 'monster/self/0')).draft;
  const result = commitMoveDraft(route, draft);
  if (result.kind !== 'complete') throw new Error('Expected a Normal Summon');
  const { executable } = result.session.nodes[0];
  const { state, catalog } = route;
  const before = structuredClone(state);
  const ref = reference(effect);
  expect(executable.fieldEntryDefinitions).toEqual([ref]);
  const [{ occurrenceId }] = executable.fieldEntryOccurrences!;
  expect(executable.fieldEntryOccurrences).toEqual([{ occurrenceId, definitionIndexes: [0] }]);
  expect(valueOf(applyNode(state, executable, catalog, 'replay'))).toEqual(result.session.state);
  const { fieldEntryOccurrences, fieldEntryDefinitions, ...older } = executable;
  expect(valueOf(applyNode(state, older, catalog, 'replay'))).toEqual(result.session.state);
  const missing = { ...ref, revision: 'missing' };
  const legacyNode = { ...executable, fieldEntryDefinitions: [missing],
    versions: { ...executable.versions, evaluator: '1' } };
  expect(applyNode(state, legacyNode, catalog, 'replay'))
    .toMatchObject({ ok: true, executable: { fieldEntryDefinitions: [missing] } });
  expectRefusal(route, { ...executable, clauses: [...executable.clauses, outcome('extra', 'procedure')] },
    'clause-unbound', 'ルール上不可能', ['clauses', executable.clauses.length]);
  const other = route.opening.hand[2].card.instanceId;
  const installer = executable.clauses.findIndex(row => row.clauseKey === 'lock');
  const wrongSource = { ...executable, clauses: executable.clauses.map((row, index) =>
    index !== installer ? row : { ...row, operations: row.operations.map(operation =>
      operation.kind !== 'applyRestriction' ? operation : { ...operation, restriction: {
        ...operation.restriction, source: { ...operation.restriction.source, instanceId: other },
      } },
    ) }) };
  expectRefusal(route, wrongSource, 'source-mismatch', 'ルール上不可能',
    ['clauses', installer, 'operations', 0]);
  for (const [record, path] of [
    [{ ...executable, fieldEntryDefinitions: [missing] }, ['fieldEntryDefinitions', 0]],
    [{ ...older, fieldEntries: [{ ...older.fieldEntries![0], effect: missing }] },
      ['fieldEntries', 0, 'effect']],
  ] as const) {
    expect(applyNode(state, record, catalog, 'replay')).toMatchObject({ ok: false,
      judgment: { status: '情報不足', finding: { code: 'definition-missing', path } } });
  }
  const damaged = { ...executable, fieldEntryOccurrences: [{ occurrenceId, definitionIndexes: [0, 0] }] };
  expect(applyNode(state, damaged, catalog, 'replay')).toMatchObject({ ok: false,
    judgment: { status: 'ルール上不可能', finding: {
      code: 'definition-pin-mismatch', path: ['fieldEntryOccurrences'],
    } },
  });
  expect(applyNode(state, damaged, catalog, 'commit').ok).toBe(true);
  for (const [pins, accepted] of [[[], true], [[ref], true], [[missing], false]] as const) {
    const shared = new Map([[occurrenceId, pins]]);
    const applied = evaluateNode(state, executable, catalog, 'commit', shared);
    if (accepted) expect(applied.ok).toBe(true);
    else expect(applied).toMatchObject({ ok: false, judgment: { status: '情報不足',
      finding: { code: 'definition-missing', path: ['fieldEntryDefinitions'] },
    } });
  }
  expect(state).toEqual(before);
});

it('refuses a gated outcome when its preceding option was never selected [V83.bindClauses.bindOutcome.fail.5]', () => {
  const { route, node, source } = openEffect(clause('option', { kind: 'choose' }, {
    isMandatory: false,
    choices: [{ kind: 'option', key: 'route', optionKeys: ['pay'], optionLabels: { pay: '支払う' } }],
  }), clause('pay', pay, { whenOption: { choiceKey: 'route', optionKey: 'pay' } }));
  const recorded = commitMoveDraft(route, activationDraft(route, source, 'self', question =>
    question.kind === 'option' ? select('pay') : undefined));
  if (recorded.kind !== 'complete') throw new Error('Expected a chosen option');
  const { clauses } = recorded.session.nodes[0].executable;
  expect(recorded.session.state.players.self.lifePoints).toBe(7900);
  expectRefusal(route, { ...node, clauses: [skipped('option'), clauses[1]] },
    'clause-choice-invalid', 'ルール上不可能', ['clauses', 1]);
});

it('checks clause and procedure phase restrictions at their two separate sites [V83.applyClauses.checkClause.failNode.2] [V83.bindClauses.checkTiming.failNode.2] [V83.bindClauses.checkTiming.wrapper.Se70b096b5e9430d0]', () => {
  const base = scene();
  const card = base.opening.hand[0].card.instanceId;
  const normal = valueOf(commitBareProcedure(base, { kind: 'normal', card, materials: [], destination: monster(0) }));
  const node = normal.nodes[0].executable;
  const [summon] = node.clauses;
  const procedureDef = definition([clause(summon.clauseKey, { kind: 'summon', method: 'normal',
    selector: { side: 'actor', zones: ['hand'] } }, { phase: 'procedure', isMandatory: false })],
  { domain: 'procedure', timing: { phases: ['main1'], opportunity: 'procedure' } });
  const good = withEffects(base, procedureDef);
  const configured = { ...node, versions: { ...node.versions, definitions: [reference(procedureDef)] } };
  expect(valueOf(applyNode(good.state, configured, good.catalog)).players.self.normalSummonsRemaining)
    .toBe(0);
  const wrongPhase = withEffects(base, { ...procedureDef, timing: {
    ...procedureDef.timing, phases: ['end'],
  } });
  expectRefusal(wrongPhase, configured, 'effect-timing-invalid', '条件を満たさない', ['clauses', 0]);
  expectRefusal(wrongPhase, { ...configured, clauses: [] }, 'effect-timing-invalid',
    '条件を満たさない', ['lifecycle']);
});

it('refuses a non-expiry clause in a turn-end record [V83.applyClauses.checkClause.failNode.3]', () => {
  const route = scene();
  const node = directNode(route.state, { kind: 'endTurn' }, 'self');
  expect(applyNode(route.state, node, route.catalog)).toMatchObject({ ok: true, value: { turn: 2 } });
  expectRefusal(route, { ...node, clauses: [outcome('payment', 'turnEnd', payment)] },
    'clause-outcome-invalid', 'ルール上不可能', ['clauses', 0]);
});

it('rejects a changed draw recipient in a recorded resolution [V83.activationTargets.checkBoundOperations.failNode.1]', () => {
  const { route, source } = openEffect(clause('draw', { kind: 'draw', count: 1 },
    { phase: 'resolution' }));
  const opened = commitMoveDraft(route, activationDraft(route, source));
  if (opened.kind !== 'complete') throw new Error('Expected an activation');
  const draft = inspectAction(opened.session, { kind: 'resolution' }, question =>
    question.kind === 'drawMode' ? select('unknown') : undefined).draft;
  const resolved = commitMoveDraft(opened.session, draft);
  if (resolved.kind !== 'complete') throw new Error('Expected a draw');
  const [pass, record] = resolved.session.nodes.slice(opened.session.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(opened.session.state, pass, route.catalog));
  const [draw] = record.clauses;
  const [operation] = draw.operations;
  if (operation.kind !== 'draw') throw new Error('Expected a draw operation');
  expect(valueOf(applyNode(state, record, route.catalog)).players.self.remainingDeckCount).toBe(1);
  expectRefusal({ ...route, state }, { ...record, clauses: [{ ...draw,
    operations: [{ ...operation, player: 'opponent' }] }],
  }, 'clause-operation-invalid', 'ルール上不可能', ['clauses', 0, 'operations', 0]);
});

it('checks a Continuous Spell presence result at resolution [V83.applyClauses.applyClauseOperations.failNode.1]', () => {
  const placement = spellTrapActivation(90002, 'hand', 'open');
  const effect = { ...placement, clauses: [...placement.clauses, clause('present',
    { kind: 'checkPresence', subject: 'faceUpSourceInZone' }, { phase: 'resolution' })] };
  const route = withEffects(scene(), effect);
  const source = route.opening.hand[2].card.instanceId;
  const active = commitMoveDraft(route, activationDraft(route, source));
  if (active.kind !== 'complete') throw new Error('Expected a Continuous Spell activation');
  const draft = inspectAction(active.session, { kind: 'resolution' }).draft;
  const resolved = commitMoveDraft(active.session, draft);
  if (resolved.kind !== 'complete') throw new Error('Expected resolution');
  const [pass, record] = resolved.session.nodes.slice(active.session.nodes.length).map(row => row.executable);
  const board = { ...route, state: valueOf(applyNode(active.session.state, pass, route.catalog)) };
  const departed = prepareCard(board, source, { zone: 'graveyard', player: 'self' });
  const [present] = record.clauses;
  const failed = { ...present, status: 'failed', code: 'missing', reason: '発動元が場を離れました。' } as const;
  expect(applyNode(board.state, record, route.catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(applyNode(departed.state, { ...record, clauses: [failed] }, route.catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expectRefusal(departed, record, 'clause-outcome-invalid', 'ルール上不可能', ['clauses', 0]);
});

it('records an ambiguous Trap hand activation and preserves the pinned replay behavior [V83.bindClauses.judgeBinding.object.1]', () => {
  const base = scene();
  const card = base.opening.hand[3].card.instanceId;
  const placement = spellTrapActivation(90003, 'hand', 'open');
  const effect = definition([clause('place', { kind: 'move', reason: 'place', cause: 'rule',
    to: 'spellTrap', selector: { zones: ['hand'], side: 'actor' } })],
  { konamiId: 90003, domain: 'spellTrap', requiresSourceCleanup: true });
  const route = { ...withEffects(base, effect),
    state: { ...base.state, manualNodeIds: ['node:prior'] as const } };
  const from = at(route.state.cards.find(row => row.instanceId === card)!);
  const operation = { kind: 'move', card: from, to: fieldSpellTrap(0, 'up'), reason: 'place', cause: 'rule' } as const;
  const record = directActivation(route.state, card, effect, 'self', [outcome('place', 'activation', operation)]);
  const control = withEffects(route, { ...placement, requiresSourceCleanup: true });
  const before = structuredClone(route.state);
  expect(applyNode(route.state, record, route.catalog)).toMatchObject({ ok: true,
    judgment: { status: '情報不足', finding: { code: 'trap-hand-method-unknown' } } });
  expect(applyNode(route.state, record, route.catalog, 'replay'))
    .toMatchObject({ ok: true, judgment: {
      status: '情報不足', finding: { code: 'trap-hand-method-unknown' },
    } });
  expect(applyNode(control.state, record, control.catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(route.state).toEqual(before);
});

it('keeps selector uncertainty on a recorded field target [V83.applyClauses.applyClauseOperations.wrapper.S5aa6052085649b97]', () => {
  const selector = { zones: ['monster'], side: 'other', attributes: { level: 4 } } as const;
  const { route: base, source } = openEffect(clause('select', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target', minimum: 1, maximum: 1, selector }],
  }));
  const target = base.opening.hand[1].card.instanceId;
  const route = prepareCard(base, target, fieldMonster(0, 'opponent'));
  const selected = commitMoveDraft(route,
    activationDraft(route, source, 'self', question => question.kind === 'targets' ? select(target) : undefined));
  if (selected.kind !== 'complete') throw new Error('Expected a target');
  const { executable } = selected.session.nodes[0];
  for (const [identity, expected] of [
    [{ kind: 'known', konamiId: 90001 }, { ok: true, judgment: { status: '合法' } }],
    [{ kind: 'known', konamiId: 90006 }, { ok: false, judgment: {
      status: '条件を満たさない', finding: { code: 'selector-mismatch' },
    } }],
    [{ kind: 'anonymous', attributes: {} }, { ok: false, judgment: {
      status: '情報不足', finding: { code: 'selector-fact-unknown',
        path: ['clauses', 0, 'choices', 0, 'cards', 0] },
    } }],
  ] as const) {
    const state = { ...route.state, cards: route.state.cards.map(card =>
      card.instanceId === target ? { ...card, identity } : card) };
    const before = structuredClone(state);
    for (const intent of ['commit', 'replay'] as const) {
      expect(applyNode(state, executable, route.catalog, intent)).toMatchObject(expected);
    }
    expect(state).toEqual(before);
  }
});

it('applies a recorded discard replacement and keeps its applicability unverified [V83.applyClauses.applyClauseOperations.wrapper.S5aa6052085649b97]', () => {
  const discard = { kind: 'move', selector: { zones: ['hand'], side: 'actor' },
    reason: 'discard', cause: 'cost', to: 'graveyard' } as const;
  const { route: base, node, effect } = openEffect(clause('discard', discard));
  const card = at(base.state.cards.find(row => row.instanceId === base.opening.hand[1].card.instanceId)!);
  const [precedent] = evidenceCatalog.evidence;
  const replacement = definition([], { effectKey: 'replacement', konamiId: 90004,
    timing: { opportunity: 'continuous', phases: ['main1'] },
    discardReplacement: { to: 'banished', face: 'up', evidenceId: precedent.id } });
  const route = withEffects(base, effect, replacement);
  const catalog = { ...route.catalog, evidence: [precedent] };
  const regular = { kind: 'move', card, reason: 'discard', cause: 'cost',
    to: { zone: 'graveyard', player: 'self' } } as const;
  const to = { zone: 'banished', face: 'up', player: 'self' } as const;
  const redirected = { ...regular, to,
    replacedBy: { cause: 'effect', effect: reference(replacement), evidenceId: precedent.id } } as const;
  const before = structuredClone(route.state);
  expect(applyNode(route.state, { ...node, clauses: [outcome('discard', 'activation', regular)] }, catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  const recorded = { ...node, clauses: [outcome('discard', 'activation', redirected)] };
  for (const intent of ['commit', 'replay'] as const) {
    const result = applyNode(route.state, recorded, catalog, intent);
    expect(result).toMatchObject({ ok: true, judgment: { status: '自動判定未対応',
      finding: { code: 'replacement-not-evaluated', path: ['clauses', 0, 'operations', 0] },
    } });
    expect(valueOf(result).cards.find(row => row.instanceId === card.instanceId)?.location).toEqual(to);
  }
  expect(route.state).toEqual(before);
});

it('limits each choice key to its recorded phase and checks the card bound to the link [V83.applyClauses.checkClause.failNode.5] [V83.bindClauses.checkTiming.failNode.1] [V83.bindClauses.checkTiming.failUnknownFact.1]', () => {
  const { route, node, source, effect } = openEffect(clause('start', { kind: 'choose' }),
    clause('later', { kind: 'choose' }, { phase: 'resolution', choices: [
      { kind: 'option', key: 'mode', optionKeys: ['one'] },
    ] }));
  const recorded = { ...node, clauses: [outcome('start', 'activation')] };
  const composed = commitMoveDraft(route, activationDraft(route, source));
  expect(composed).toMatchObject({ kind: 'complete', session: { state: { chain: {
    links: [{ link: { source: { instanceId: source } } }],
  } } } });
  const handedToWrongPhase = { ...recorded, clauses: [{ ...recorded.clauses[0],
    choices: [{ kind: 'option', choiceKey: 'mode', optionKey: 'one' }] as const,
  }] };
  expectRefusal(route, handedToWrongPhase, 'clause-phase-invalid', 'ルール上不可能',
    ['clauses', 0, 'choices', 0]);
  const wrongCard = { ...effect, konamiId: 90006 };
  const different = withEffects(route, wrongCard);
  const wrong = directActivation(different.state, source, wrongCard, 'self', recorded.clauses);
  expectRefusal(different, wrong, 'source-mismatch', 'ルール上不可能', ['lifecycle', 'link']);
  const unknown = { ...route, state: { ...route.state, cards: route.state.cards.map(card =>
    card.instanceId === source ? { ...card, identity: { kind: 'anonymous', attributes: {} } as const } : card) } };
  expectRefusal(unknown, recorded, 'selector-fact-unknown', '情報不足', ['lifecycle', 'link']);
});

it('binds the claimed search result, choice quantity and prerequisite rule shuffle [V83.bindClauses.bindOutcome.fail.8] [V83.bindClauses.bindOutcome.fail.10] [V83.bindClauses.bindOutcome.fail.12] [V83.bindClauses.bindOutcome.fail.14]', () => {
  const selector = { side: 'actor', zones: ['deck'] } as const;
  const { route, source } = openEffect(clause('search', {
    kind: 'move', selector, to: 'hand', reason: 'addToHand', cause: 'effect',
  }, { phase: 'resolution', choices: [{ kind: 'cards', key: 'copy', minimum: 1, maximum: 1, selector }] }),
  clause('shuffle', { kind: 'shuffle', ruleDeck: 'actor' }, {
    phase: 'resolution', requiresApplied: 'search',
  }));
  const active = commitMoveDraft(route, activationDraft(route, source));
  if (active.kind !== 'complete') throw new Error('Expected an activation');
  const [copy, other] = active.session.state.cards.filter(card => card.location.zone === 'deck');
  const draft = inspectAction(active.session, { kind: 'resolution' }, question => {
    if (question.kind === 'cards') return select(copy.instanceId);
    return undefined;
  }).draft;
  const resolved = commitMoveDraft(active.session, draft);
  if (resolved.kind !== 'complete') throw new Error(JSON.stringify(resolved));
  const [pass, record] = resolved.session.nodes.slice(active.session.nodes.length).map(row => row.executable);
  expect(pass.lifecycle.kind).toBe('pass');
  expect(record.lifecycle.kind).toBe('resolve');
  const state = valueOf(applyNode(active.session.state, pass, route.catalog));
  const prefix = { ...route, state };
  const [search, shuffle] = record.clauses;
  expect(applyNode(state, record, route.catalog)).toMatchObject({ ok: true,
    value: { players: { self: { remainingDeckCount: 1 } } },
  });
  for (const [clauses, code, index] of [
    [[search, { ...shuffle, status: 'failed', code: 'partial', reason: '処理できませんでした。',
      operations: [] }], 'clause-outcome-invalid', 1],
    [[{ ...search, choices: [{ kind: 'cards', choiceKey: 'copy', cards: [] }] }, shuffle],
      'clause-quantity-invalid', 0],
    [[{ ...search, status: 'failed', code: 'partial', reason: '処理できませんでした。' }, shuffle],
      'clause-outcome-invalid', 0],
    [[{ ...search, choices: [{ kind: 'cards', choiceKey: 'copy', cards: [other.instanceId] }] }, shuffle],
      'clause-choice-invalid', 0],
  ] as const) {
    expectRefusal(prefix, { ...record, clauses }, code, 'ルール上不可能', ['clauses', index]);
  }
});

it('rejects a player-described effect in trigger order at both input boundaries [V83.bindingReferences.checkBindingReferences.failNode.1]', () => {
  const trigger = definition([], { timing: { opportunity: 'trigger', phases: ['main1'] } });
  const route = withEffects(scene(), trigger);
  const source = route.opening.hand[0].card.instanceId;
  const draft = valueOf(commitBareProcedure(route, { kind: 'normal', materials: [],
    card: source, destination: monster(0) }));
  const node = draft.nodes[0].executable;
  const card = draft.state.cards.find(card => card.instanceId === source)!;
  const plain = reference(trigger);
  const described = { ...plain, kind: 'playerDescribed' as const, domain: 'monster' as const };
  if (node.lifecycle.kind !== 'procedure') throw new Error('Expected a procedure');
  const { state, catalog } = route;
  const before = structuredClone(state);
  const path = ['lifecycle', 'triggerOrder', 0, 'effect'];
  const record = (effect: typeof plain) => ({ ...node, lifecycle: {
    ...node.lifecycle, triggerOrder: [{ source: { instanceId: source, location: card.location }, effect }],
  } } as ExecutableNode);
  expect(valueOf(applyNode(state, valueOf(decodeExecutableNode(record(plain))), catalog))
    .pendingTriggers).toMatchObject([{ effect: plain }]);
  expect(decodeExecutableNode(record(described))).toMatchObject({ ok: false,
    diagnostic: { code: 'unexpected-field', path: [...path, 'kind'] } });
  expect(applyNode(state, record(described), catalog)).toMatchObject({ ok: false,
    judgment: { status: 'ルール上不可能', finding: { code: 'trigger-order-invalid', path } },
  });
  expect(state).toEqual(before);
});

it('checks recorded option choice shape, then the outcome the option enables [V83.bindClauses.bindOutcome.fail.6] [V83.bindClauses.bindOutcome.fail.9] [V83.bindClauses.bindOutcome.fail.11] [V83.bindClauses.bindOutcome.fail.15]', () => {
  const { route, node, source } = openEffect(
    clause('select', { kind: 'choose' }, {
      choices: [{ kind: 'option', key: 'route', optionKeys: ['pay', 'skip'],
        optionLabels: { pay: '支払う', skip: '支払わない' } }],
    }),
    clause('pay', pay, { whenOption: { choiceKey: 'route', optionKey: 'pay' } }),
  );
  const selectOption = (optionKey: string) => ({ ...outcome('select', 'activation'),
    choices: [{ kind: 'option', choiceKey: 'route', optionKey }] } as const);
  const requested = activationDraft(route, source, 'self',
    question => question.kind === 'option' ? select('skip') : undefined);
  const recorded = commitMoveDraft(route, requested);
  expect(recorded, JSON.stringify(recorded.kind === 'refusal' ? recorded.diagnostic : recorded.kind))
    .toMatchObject({ kind: 'complete', session: {
    state: { players: { self: { lifePoints: 8000 } } },
  } });
  const accepted = { ...node, clauses: [selectOption('skip'), skipped('pay')] };
  expect(applyNode(route.state, accepted, route.catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  for (const [clauses, code, index] of [
    [[selectOption('skip'), outcome('pay', 'activation', payment)], 'clause-outcome-invalid', 1],
    [[outcome('select', 'activation'), skipped('pay')], 'clause-choice-invalid', 0],
    [[selectOption('invalid'), skipped('pay')], 'clause-choice-invalid', 0],
    [[{ ...selectOption('skip'), operations: [payment] }, skipped('pay')], 'clause-operation-invalid', 0],
  ] as const) {
    expectRefusal(route, { ...node, clauses }, code, 'ルール上不可能', ['clauses', index]);
  }
});

it('distinguishes a conflicting pin from an unavailable definition [V83.bindingReferences.checkBindingReferences.failNode.2] [V83.bindingReferences.checkBindingReferences.object.1] [V83.applyClauses.applyClauses.object.1]', () => {
  const { route, node, source } = openEffect(clause('pay', pay));
  const clauses = [outcome('pay', 'activation', payment)];
  const complete = { ...node, clauses };
  const good = commitMoveDraft(route, activationDraft(route, source));
  expect(good).toMatchObject({ kind: 'complete', session: {
    state: { players: { self: { lifePoints: 7900 } } },
  } });
  const [pin] = node.versions.definitions;
  for (const change of [{ revision: 'other' }, { printedLabel: '②' }]) {
    expectRefusal(route, { ...complete, versions: { ...node.versions,
      definitions: [{ ...pin, ...change }] } }, 'definition-pin-mismatch', 'ルール上不可能',
    ['versions', 'definitions', 0]);
  }
  const missing = withEffects(route);
  const before = structuredClone(missing.state);
  const expected = { code: 'definition-missing', path: ['versions', 'definitions', 0] };
  expect(applyNode(missing.state, complete, missing.catalog))
    .toMatchObject({ ok: false, judgment: { status: '情報不足', finding: expected } });
  expect(applyNode(missing.state, complete, missing.catalog, 'replay')).toMatchObject({ ok: true,
    judgment: { status: '情報不足', finding: expected },
    value: { players: { self: { lifePoints: 7900 } } },
  });
  expect(missing.state).toEqual(before);
});

it('verifies that resolution uses the occurrence selected at activation [V83.activationTargets.checkActivationTargets.failNode.1] [V83.activationTargets.checkActivationTargets.failNode.2] [V83.activationTargets.checkActivationTargets.failNode.3] [V83.applyClauses.prepareClauses.object.1]', () => {
  const selector = { zones: ['monster'], side: 'other' } as const;
  const { route: original, source, effect } = openEffect(clause('select', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target', minimum: 1, maximum: 1, selector }],
  }), clause('destroy', { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' },
    { phase: 'resolution', subjectChoice: 'target' }));
  const target = original.opening.hand[1].card.instanceId;
  const location = fieldMonster(0, 'opponent');
  const route = prepareCard(original, target, location);
  const activated = commitMoveDraft(route, activationDraft(route, source, 'self', question =>
    question.kind === 'targets' ? select(target) : undefined));
  if (activated.kind !== 'complete') throw new Error('Expected target selection');
  const active = activated.session;
  expect(active.state.chain?.links[0].activationChoices?.[0].targetLocations)
    .toEqual([{ instanceId: target, location }]);
  const draft = inspectAction(active, { kind: 'resolution' }).draft;
  const resolved = commitMoveDraft(active, draft);
  if (resolved.kind !== 'complete') throw new Error('Expected target resolution');
  const added = resolved.session.nodes.slice(active.nodes.length).map(row => row.executable);
  const [pass, record] = added;
  expect(pass.lifecycle.kind).toBe('pass');
  expect(record.lifecycle.kind).toBe('resolve');
  const state = valueOf(applyNode(active.state, pass, route.catalog));
  const before = structuredClone(state);
  const { catalog } = route;
  const [link] = state.chain!.links;
  const [choice] = link.activationChoices!;
  expect(choice.targetLocations).toEqual([{ instanceId: target, location }]);
  const withLocation = (targetLocations: typeof choice.targetLocations) => ({ ...state,
    chain: { ...state.chain!, links: [{ ...link, activationChoices: [{ ...choice, targetLocations }] }] } });
  const current = state.cards.find(card => card.instanceId === target)!;
  const path = ['clauses', 0, 'operations', 0, 'card'];
  const missingLocation = { ...choice, targetLocations: undefined };
  const operation = record.clauses[0].operations[0];
  const checkTarget = (selected: typeof choice) => checkActivationTargets([selected], effect,
    effect.clauses[1], operation, record.id, path.slice(0, -1), []);
  expect(checkTarget(choice)).toBeUndefined();
  expect(checkTarget(missingLocation)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'target-occurrence-unknown', path },
  });
  const accepted = applyNode(state, record, catalog);
  expect(accepted).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(accepted).cards.find(card => card.instanceId === target)?.location)
    .toEqual({ zone: 'graveyard', player: 'opponent' });
  for (const intent of ['commit', 'replay'] as const) {
    const wrongZone = withLocation([{ ...at(current), location: { zone: 'hand', player: 'opponent' } }]);
    expect(applyNode(wrongZone, record, catalog, intent)).toMatchObject({ ok: false,
      judgment: { status: 'ルール上不可能', finding: { code: 'clause-choice-invalid', path } } });
    const stale = withLocation([{ ...at(current), location: { ...location, occurrenceId: 'occurrence:prior' } }]);
    expect(applyNode(stale, record, catalog, intent)).toMatchObject({ ok: false,
      judgment: { status: '条件を満たさない', finding: { code: 'target-occurrence-mismatch', path } } });
    expect(applyNode(withLocation(undefined), record, catalog, intent)).toMatchObject({ ok: true,
      judgment: { status: '情報不足', finding: { code: 'target-occurrence-unknown', path } } });
  }
  expect(state).toEqual(before);
});
