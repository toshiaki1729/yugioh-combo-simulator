import { expect, it } from 'vitest';
import { applyNode, applyOperations, introduceHandCard, decodeCatalog, decodeExecutableNode, getExpectedUsageTransitions,
  queryResponseEligibility, startOpening, type ClauseOutcome, type Condition, type EffectClause,
  type EffectDefinition, type GameState, type InstanceId, type Location } from '../../src/core';
import { deck, valueOf } from './helpers/branchRoute';
import { scene, section } from './helpers/handTrapScene';
import { catalog as authored } from './helpers/artmageScene';
import { activation, clause, effect, summonStarter } from './helpers/historyNodes';
import { context, graveyard, hand, monster, move, specify } from './helpers/reducerBoards';

const selector = { zones: ['hand'], side: 'either', relation: 'effectSource' } as const;
const place = { kind: 'move', selector, to: 'spellTrap', reason: 'place', cause: 'rule' } as const;
const base: EffectDefinition = { ...effect, konamiId: 99075, conditions: [], clauses: [], usage: [],
  evidenceIds: [], timing: { phases: ['main1'], opportunity: 'response' },
  activationContract: { obligation: 'optional', requirement: { kind: 'none' },
    evidenceIds: ['example'] } };
const spell: EffectDefinition = { ...base, domain: 'spellTrap', clauses: [
  section('place', place, { phase: 'activation' })] };
const downSource: Condition = { kind: 'present', minimum: 1, selector: {
  relation: 'effectSource', face: 'down', zones: ['monster', 'extraMonster'], side: 'actor' } };
const field = { zone: 'spellTrap', player: 'opponent', controller: 'opponent', slot: 0, face: 'up',
  position: 'spellTrap', occurrenceId: 'occurrence:spell' } as const;

function example(definition: EffectDefinition, location: Location, board = summonStarter().state) {
  const source = { ...board.cards[1], owner: 'opponent' as const, location,
    ...(location.zone === 'hand' && { instanceId: `instance:opponent-${board.cards.length}` as InstanceId }),
    identity: { kind: 'known' as const, konamiId: definition.konamiId } };
  const state: GameState = { ...board };
  if (location.zone === 'hand') introduceHandCard(state, { ...source, location });
  else state.cards = board.cards.map((row, i) => i === 1 ? source : row);
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: [...context.catalog.cards, {
    ...context.catalog.cards[0], konamiId: definition.konamiId, name: '検証カード', effects: [definition],
    attributes: { kinds: [definition.domain === 'spellTrap' ? 'spell' : 'monster'] },
    isQuickPlaySpell: definition.domain === 'spellTrap' }] }));
  const start = activation(state, 'reply', source, 'opponent', state.chain?.id ?? 'chain:reply');
  const link = { ...start.lifecycle.link, effect: definition };
  const node = { ...start, lifecycle: { ...start.lifecycle, link },
    versions: { ...start.versions, definitions: [definition] } };
  node.usageTransitions = definition.usage.flatMap(policy =>
    getExpectedUsageTransitions(state, node, definition, policy, true, source, link)!);
  return { state, catalog, source, node,
    query: () => queryResponseEligibility(state, state.window!, definition, catalog, { player: 'opponent', source }),
    commit: (clauses: ClauseOutcome[] = [], evaluator?: string) => applyNode(state, { ...node, clauses,
      versions: { ...node.versions, evaluator: evaluator ?? node.versions.evaluator } }, catalog, evaluator ? 'replay' : 'commit') };
}

function fieldMonster(face: 'up' | 'down') {
  return { ...monster(summonStarter().source, 1), player: 'opponent', controller: 'opponent',
    position: 'defense', face } as const;
}
const opponentHand = { ...hand, player: 'opponent' } as const;

it('checks the Ogre premise source before paying its field cost', () => {
  const original = scene();
  const board = original.activate();
  const card = authored.cards.find(row => row.konamiId === 11708)!;
  const catalog = { ...original.catalog, cards: [...original.catalog.cards, card] };
  const [ogre] = card.effects;
  for (const face of ['up', 'down'] as const) {
    const { state, node, source } = example(ogre, fieldMonster(face), board);
    const query = queryResponseEligibility(state, state.window!, ogre, catalog, { player: 'opponent', source });
    const clauses = [clause('hand-cost', 'activation', move(source, { ...graveyard, player: 'opponent' }, 'send', 'cost'))];
    const result = applyNode(state, { ...node, clauses }, catalog);
    if (face === 'up') {
      expect(query.kind).toBe('can');
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { reason: expect.stringContaining('幽鬼うさぎ') } });
      expect(query.kind).toBe('cannot');
    }
  }
});

it('refuses an ordinary face-down source only in the monster zones and only from evaluator 6', () => {
  for (const location of [fieldMonster('down'), { ...fieldMonster('down'), zone: 'extraMonster' as const }]) {
    const test = example(base, location);
    expect(test.commit()).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'activation-source-face-down' } });
    expect(test.query().kind).toBe('cannot');
    expect(test.commit([], '5')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
  for (const location of [fieldMonster('up'), opponentHand, { ...graveyard, player: 'opponent' },
    { zone: 'banished', face: 'up', player: 'opponent' }] as const) {
    const test = example(base, location);
    expect(test.commit()).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(test.query().kind).toBe('can');
  }
});

it('requires a satisfied face-down exception and keeps opaque exception text undecidable', () => {
  const opaque: Condition = { kind: 'unsupported', evidenceId: 'example', sourceText: 'unknown' };
  const impossible: Condition = { kind: 'present', minimum: 1, selector };
  const inactive: Condition = { kind: 'all', conditions: [downSource, impossible] };
  for (const [condition, kind] of [[downSource, 'can'], [opaque, 'undecidable'],
    [{ kind: 'any', conditions: [inactive, { kind: 'outsideDamageStep' }] }, 'cannot']] as const) {
    const test = example({ ...base, conditions: [condition] }, fieldMonster('down'));
    expect(test.query().kind).toBe(kind);
    expect(test.commit().ok).toBe(kind !== 'cannot');
  }
});

it('allows a mandatory cost that turns the face-down effect source face-up', () => {
  const flip = section('flip', { kind: 'move', reason: 'place', cause: 'cost', to: 'monster',
    destinationFace: 'up', selector: { zones: ['monster'], relation: 'effectSource', face: 'down', side: 'actor' } },
    { phase: 'activation' });
  const source = fieldMonster('down');
  const test = example({ ...base, clauses: [flip] }, source);
  const clauses = [clause('flip', 'activation', move(test.source, { ...source, face: 'up' }, 'place', 'cost'))];
  expect(test.commit(clauses)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(test.query().kind).toBe('can');
  const optional = example({ ...base, clauses: [{ ...flip, isMandatory: false }] }, source);
  expect(optional.query().kind).toBe('undecidable');
});

it('checks the recorded hand placement, including a transfer before placement', () => {
  const transfer = { ...section('transfer', { ...place, to: 'hand', reason: 'addToHand', cause: 'effect',
    destinationSide: 'other' }, { phase: 'activation' }), isMandatory: false };
  const test = example({ ...spell, clauses: [transfer, ...spell.clauses] }, opponentHand);
  const { source } = test;
  for (const clauses of [
    [clause('place', 'activation', move(source, { ...field, face: 'down' }, 'place', 'rule'))],
    [clause('transfer', 'activation', move(source, hand, 'addToHand', 'effect')),
      clause('place', 'activation', move({ ...source, location: hand }, field, 'place', 'rule'))],
  ]) {
    expect(test.commit(clauses, '5')).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(test.commit(clauses)).toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: 'hand-activation-placement', reason: expect.stringContaining('検証カード') } });
  }
  expect(test.query().kind).toBe('cannot');
  const ownTurn = example(spell, opponentHand, { ...test.state, turnPlayer: 'opponent' });
  expect(ownTurn.commit([clause('place', 'activation', move(ownTurn.source, field, 'place', 'rule'))]))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(ownTurn.query().kind).toBe('can');
  const toField = { ...field, zone: 'fieldSpell' } as const;
  const fieldSpell = example({ ...spell, clauses: [section('place', { ...place, to: 'fieldSpell' },
    { phase: 'activation' })] }, opponentHand, ownTurn.state);
  expect(fieldSpell.commit([clause('place', 'activation', move(fieldSpell.source, toField, 'place', 'rule'))]))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(fieldSpell.query().kind).toBe('can');
});

it('keeps a missing source face or zone undecidable and accepts a known hand without a face', () => {
  // 保存形式は場の表裏と所在を必須とするため、情報が欠けた照合用の盤面を直接渡す。
  for (const key of ['face', 'zone']) {
    const location = fieldMonster('up');
    Reflect.deleteProperty(location, key);
    const test = example(base, location);
    expect(decodeExecutableNode(test.node).ok).toBe(false);
    const finding = { code: 'selector-fact-unknown', factKey: key };
    expect(test.commit()).toMatchObject({ ok: true, judgment: { status: '情報不足', finding } });
    expect(test.query()).toMatchObject({ kind: 'undecidable', missingFacts: expect.arrayContaining([expect.objectContaining(finding)]) });
  }
  const { state } = summonStarter();
  const test = example({ ...spell, conditions: [{ kind: 'present', minimum: 1,
    selector: { ...selector, face: 'up' } }] }, opponentHand, { ...state, turnPlayer: 'opponent' });
  const clauses = [clause('place', 'activation', move(test.source, field, 'place', 'rule'))];
  expect(test.commit(clauses)).toMatchObject({ ok: false, status: '条件を満たさない' });
  expect(test.query()).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
});

it('reports a missing placement face and separates a chosen placement from fixed requirements', () => {
  const board = { ...summonStarter().state, turnPlayer: 'opponent' as const };
  const test = example(spell, opponentHand, board);
  const missingFace = { ...field };
  Reflect.deleteProperty(missingFace, 'face');
  expect(test.commit([clause('place', 'activation', move(test.source, missingFace, 'place', 'rule'))]))
    .toMatchObject({ ok: true, judgment: { status: '情報不足', finding: { factKey: 'face' } } });
  const down = { ...field, face: 'down' } as const;
  const other = { ...field, player: 'self', controller: 'self' } as const;
  const transfer = section('give', { ...place, to: 'hand', cause: 'effect', reason: 'addToHand',
    destinationSide: 'other' }, { phase: 'activation' });
  for (const [action, target] of [[{ ...place, destinationFace: 'down' }, down],
    [{ ...place, destinationSide: 'other' }, other]] as const) {
    const fixed = example({ ...spell, clauses: [section('place', action, { phase: 'activation' })] }, opponentHand, board);
    expect(fixed.commit([clause('place', 'activation', move(fixed.source, target, 'place', 'rule'))]))
      .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'hand-activation-placement' } });
    expect(fixed.query()).toMatchObject({ kind: 'cannot', code: 'hand-activation-placement' });
  }
  expect(example({ ...spell, clauses: [transfer, ...spell.clauses] }, opponentHand, board).query())
    .toMatchObject({ kind: 'cannot', code: 'hand-activation-placement' });
  expect(example({ ...spell, clauses: [{ ...transfer, isMandatory: false }, ...spell.clauses] }, opponentHand, board).query().kind)
    .toBe('can');
  expect(test.query()).toMatchObject({ kind: 'can', facts: { clauses: [{ operations: [{ to: { face: 'up' } }] }] } });
});

it('recognizes a forced source flip with an implicit face or a required one-card choice', () => {
  const sourceSelector = { zones: ['monster'], relation: 'effectSource', side: 'actor' } as const;
  const action = { kind: 'move', reason: 'place', cause: 'cost', to: 'monster',
    destinationFace: 'up', selector: sourceSelector } as const;
  const choice = { kind: 'cards', key: 'source', selector: sourceSelector, minimum: 1, maximum: 1 } as const;
  for (const fields of [{}, { choices: [choice] }, { choices: [choice], subjectChoice: choice.key }]) {
    const flip = section('flip', action, { phase: 'activation', ...fields });
    const test = example({ ...base, clauses: [flip] }, fieldMonster('down'));
    const record = clause('flip', 'activation', move(test.source, fieldMonster('up'), 'place', 'cost'));
    if (flip.choices.length) record.choices = [{ kind: 'cards', choiceKey: choice.key, cards: [test.source.instanceId] }];
    expect(test.commit([record])).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(test.query().kind).toBe('can');
  }
  const pickSource = section('pick', { kind: 'choose' }, { phase: 'activation', choices: [choice] });
  const useChoice = section('flip', action, { phase: 'activation', subjectChoice: choice.key });
  const earlier = example({ ...base, clauses: [pickSource, useChoice] }, fieldMonster('down'));
  const pickRecord = { ...clause('pick', 'activation'), choices: [
    { kind: 'cards', choiceKey: choice.key, cards: [earlier.source.instanceId] } as const] };
  expect(earlier.commit([pickRecord, clause('flip', 'activation', move(earlier.source, fieldMonster('up'), 'place', 'cost'))]))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(earlier.query().kind).toBe('can');
  const option = { kind: 'option', key: 'mode', optionKeys: ['turn', 'skip'] } as const;
  const choose = section('mode', { kind: 'choose' }, { phase: 'activation', choices: [option] });
  const conditional = section('flip', action, { phase: 'activation', whenOption: { choiceKey: 'mode', optionKey: 'turn' } });
  const optionalFlip = example({ ...base, clauses: [choose, conditional] }, fieldMonster('down'));
  expect(optionalFlip.query()).toMatchObject({ kind: 'can', facts: { clauses: [
    { clauseKey: 'mode', choices: [{ kind: 'option', optionKey: 'turn' }] },
    { clauseKey: 'flip', operations: [{ kind: 'move', to: { face: 'up' } }] },
  ] } });
});

it('keeps a manual face-down activation with an opaque procedure available for recording', () => {
  const procedure: EffectClause = { key: 'turn-up', phase: 'activation', isMandatory: true,
    choices: [], capability: 'unsupported', sourceText: 'Unknown procedure.', evidenceId: 'example' };
  const test = example({ ...base, clauses: [procedure] }, fieldMonster('down'));
  const record = { ...test.node, processing: { mode: 'manual', committedAt: test.node.id,
    playerChoice: 'turn up', evidenceNote: 'printed procedure', evidenceIds: [], remainingUnknowns: [] },
    clauses: [clause('turn-up', 'activation', move(test.source, fieldMonster('up'), 'place', 'cost'))] } as const;
  const committed = applyNode(test.state, record, test.catalog);
  expect(committed).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  if (!committed.ok) throw Error(committed.diagnostic.reason);
  expect(applyNode(test.state, committed.executable, test.catalog, 'replay'))
    .toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  expect(test.query().kind).toBe('undecidable');
  const resolution = example({ ...base, clauses: [{ ...procedure, phase: 'resolution' }] }, fieldMonster('down'));
  expect(resolution.query().kind).toBe('cannot');
});

it('returns a disproved board condition even when the source face is unknown', () => {
  const location = fieldMonster('up');
  Reflect.deleteProperty(location, 'face');
  const test = example({ ...base, conditions: [{ kind: 'controlsNoCards' }] }, location);
  expect(test.commit()).toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
  expect(test.query()).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
  const unknownZone = fieldMonster('down');
  Reflect.deleteProperty(unknownZone, 'zone');
  const uncertain = example({ ...base, conditions: [downSource] }, unknownZone);
  expect(uncertain.commit()).toMatchObject({ ok: true, judgment: { status: '情報不足' } });
  expect(uncertain.query().kind).toBe('undecidable');
  expect(uncertain.commit([], '5')).toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
});

it('identifies a fixed illegal placement after a life point payment before trying bindings', () => {
  const pay = section('pay', { kind: 'payLifePoints', amount: 100 }, { phase: 'activation' });
  const board = { ...summonStarter().state, turnPlayer: 'opponent' as const };
  for (const face of ['up', 'down'] as const) {
    const placement = section('place', { ...place, destinationFace: face }, { phase: 'activation' });
    const test = example({ ...spell, clauses: [pay, placement] }, opponentHand, board);
    const result = test.commit([clause('pay', 'activation', { kind: 'payLifePoints', amount: 100, player: 'opponent' }),
      clause('place', 'activation', move(test.source, { ...field, face }, 'place', 'rule'))]);
    if (face === 'up') {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(test.query().kind).toBe('can');
    } else {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'hand-activation-placement' } });
      expect(test.query()).toMatchObject({ kind: 'cannot', code: 'hand-activation-placement' });
    }
  }
});

function drawForHandActivation(copies: number) {
  const initial = valueOf(startOpening({ ...deck, registration: 'full', mainTotal: 5 + copies, entries: {
    main: [{ konamiId: 90001, copies: 5 }, { konamiId: spell.konamiId, copies }], extra: [], side: [] } },
  specify(Array.from({ length: 5 }, () => ({ kind: 'card', konamiId: 90001 }))))).state;
  const { procedure } = summonStarter();
  const summoned = valueOf(applyNode(initial, { ...procedure, versions: { ...procedure.versions, definitions: [] } }, context.catalog));
  const originals = summoned.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  const draws = originals.map((_, i) => ({ kind: 'unknown', candidates: originals, resultId: `instance:drawn-${i}` } as const));
  const drawn = { instanceId: draws[0].resultId, location: hand };
  const operation = { kind: 'draw', player: 'self', results: draws } as const;
  const board = valueOf(applyOperations(summoned, [operation], context));
  const legacyBoard = valueOf(applyOperations(summoned, [operation], { ...context, evaluator: '5' }));
  const transfer = { ...place, cause: 'effect', reason: 'addToHand', to: 'hand',
    selector: { zones: ['hand'], side: 'either' } } as const;
  const definition = { ...spell, clauses: [
    section('give', { ...transfer, destinationSide: 'other' }, { phase: 'activation' }),
    section('take', { ...transfer, destinationSide: 'actor' }, { phase: 'activation' }), ...spell.clauses] };
  const { catalog } = example(definition, opponentHand);
  const start = activation(board, 'alias', drawn, 'self');
  const { konamiId, effectKey, domain, printedLabel, revision } = definition;
  const pin = { konamiId, effectKey, domain, printedLabel, revision };
  function recordTransfer(instanceId: InstanceId) {
    return valueOf(decodeExecutableNode({ ...start, versions: { ...start.versions, definitions: [pin] },
      lifecycle: { ...start.lifecycle, link: { ...start.lifecycle.link, effect: pin } },
      clauses: [clause('give', 'activation', move({ instanceId, location: hand }, opponentHand, 'addToHand', 'effect')),
        clause('take', 'activation', move({ instanceId, location: opponentHand }, hand, 'addToHand', 'effect')),
        clause('place', 'activation', move(drawn, { ...field, controller: 'self', player: 'self' }, 'place', 'rule'))] }));
  }
  return { board, legacyBoard, catalog, drawn, draws, originals, recordTransfer };
}

it('checks hand departures by physical card on commit and replay after an unknown draw', () => {
  const { board, legacyBoard, catalog, drawn, originals, recordTransfer } = drawForHandActivation(1);
  const otherCard = board.cards.find(card => card.location.zone === 'hand' && card.instanceId !== drawn.instanceId)!;
  for (const instanceId of [originals[0], drawn.instanceId, otherCard.instanceId]) {
    const record = recordTransfer(instanceId);
    for (const intent of ['commit', 'replay'] as const) {
      const result = applyNode(board, record, catalog, intent);
      if (instanceId === otherCard.instanceId) expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      else expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'hand-activation-placement' } });
    }
    expect(applyNode(legacyBoard, { ...record, versions: { ...record.versions, evaluator: '5' } }, catalog, 'replay').ok).toBe(true);
  }
});

it('keeps a possible hand departure undecidable when either unknown draw could be the moved copy', () => {
  const { board, legacyBoard, catalog, drawn, draws, originals, recordTransfer } = drawForHandActivation(2);
  for (const moved of [originals[0], draws[1].resultId]) {
    const record = recordTransfer(moved);
    for (const intent of ['commit', 'replay'] as const) {
      const result = applyNode(board, record, catalog, intent);
      if (moved === originals[0]) {
        expect(result).toMatchObject({ ok: false, status: '情報不足',
          diagnostic: { code: 'selector-fact-unknown', factKey: 'handActivationSource' } });
        continue;
      }
      if (!result.ok) throw Error(result.diagnostic.reason);
      const placed = result.value.cards.find(card => card.instanceId === drawn.instanceId)!;
      expect(placed.location).toMatchObject({ zone: 'spellTrap', face: 'up', player: 'self' });
      for (const observedInstanceId of originals) {
        expect(applyOperations(result.value, [{ kind: 'reveal', card: placed, toPlayer: 'self',
          observedInstanceId }], context).ok).toBe(true);
      }
      expect(result.judgment?.status).toBe('合法');
    }
    const legacy = applyNode(legacyBoard, { ...record, versions: { ...record.versions, evaluator: '5' } }, catalog, 'replay');
    expect(legacy).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
  const transfer = recordTransfer(originals[0]);
  for (const observedInstanceId of originals) {
    const revealed = valueOf(applyOperations(board, [{ kind: 'reveal', card: drawn, toPlayer: 'self',
      observedInstanceId }], context));
    const result = applyNode(revealed, transfer, catalog);
    if (observedInstanceId === originals[0]) {
      expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'hand-activation-placement' } });
    } else expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
});
