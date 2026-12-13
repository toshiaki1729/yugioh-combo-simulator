import { expect, it, vi } from 'vitest';
import * as selections from '../../src/core/state/confirmDeckSelection';
import { applyNode, applyOperations, checkResponseWindow, decodeCatalog, queryResponseEligibility, type Condition,
  type EffectDefinition, type GameState, type Selector } from '../../src/core';
import { scene } from '../moves/scene';
import { activation, clause, close, commit, effect, pass, resolve, step, summonStarter, createTriggerCatalog } from './helpers/historyNodes';
import { context, monster } from './helpers/reducerBoards';
import { valueOf } from './helpers/branchRoute';

const opponent = { player: 'opponent' } as const;
const card = context.catalog.cards[0];
const inHand: Selector = { side: 'actor', zones: ['hand'], relation: 'effectSource' };
const target: Selector = { side: 'other', zones: ['monster'], face: 'up', attributes: { level: 4 } };
const clauseBase = { phase: 'activation', capability: 'supported', isMandatory: true,
  choices: [], evidenceId: 'example' } as const;
const unrelatedChoice = { ...clauseBase, key: 'declare', action: { kind: 'choose' },
  choices: [{ kind: 'option', key: 'mode', optionKeys: ['only'] }] } as const;

function definition(cid = 99101, key = 'test', fields: Partial<EffectDefinition> = {}): EffectDefinition {
  const isContinuous = fields.timing?.opportunity === 'continuous';
  return { ...effect, konamiId: cid, effectKey: key, timing: { phases: ['main1', 'battle'], opportunity: 'response' },
    conditions: [{ kind: 'present', minimum: 1, selector: inHand }], evidenceIds: [],
    activationContract: isContinuous ? undefined : {
      obligation: 'optional', requirement: { kind: 'none' }, evidenceIds: ['example'],
    }, usage: [{
      key: key + '-use', scope: 'cardName', period: 'turn', limit: 1, reserveAt: 'activation', consumeOn: 'use' }],
    clauses: [{ ...clauseBase, key: key + '-cost', action: { kind: 'move', selector: inHand, to: 'graveyard',
      reason: 'discard', cause: 'cost' } }, { ...clauseBase, key: key + '-resolve', phase: 'resolution',
      capability: 'unsupported', sourceText: 'unverified resolution' }], ...fields };
}
function setup(def: EffectDefinition) {
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: [...context.catalog.cards, {
    ...card, konamiId: def.konamiId, name: '試験札', effects: [def],
    attributes: { kinds: [def.domain === 'spellTrap' ? 'trap' : 'monster'] } }] }));
  const query = (state: GameState) => queryResponseEligibility(state, state.window!, def, catalog, opponent);
  return { query, catalog };
}

it('keeps the recorded window through trigger ordering, its link and chain closure', () => {
  const { opening, source, procedure } = summonStarter();
  if (procedure.lifecycle.kind !== 'procedure') throw Error('procedure');
  const ordered = commit(opening, { ...procedure, lifecycle: { ...procedure.lifecycle,
    triggerOrder: [{ effect, source }] } }, createTriggerCatalog(effect)).value;
  const { catalog, query } = setup(definition());
  expect(checkResponseWindow(ordered, ordered.window!, 'opponent', catalog)?.diagnostic.code).toBe('trigger-order-invalid');
  expect(query(ordered)).toMatchObject({ kind: 'cannot', code: 'trigger-order-invalid' });
  const link = commit(ordered, activation(ordered, 'trigger', source), createTriggerCatalog(effect)).value;
  expect(checkResponseWindow(link, link.window!, 'opponent', catalog)).toBeUndefined();
  expect(query(link).kind).toBe('can');
  const closed = close(resolve(pass(link)).value);
  expect(query(closed).kind).toBe('can');
  expect(queryResponseEligibility(closed, link.window!, definition(), catalog, opponent))
    .toMatchObject({ kind: 'cannot', code: 'window-mismatch' });
});

it.each([[99101, 'first'], [99977, 'replacement']])(
  'checks a hypothetical copy, paid cost, restrictions and shared usage after renaming %s and its keys', (cid, key) => {
    const def = definition(Number(cid), String(key));
    const { state } = summonStarter();
    const before = structuredClone(state);
    const { query, catalog } = setup(def);
    const answer = query(state);
    expect(answer).toMatchObject({ kind: 'can', reason: expect.stringContaining('試験札'), missingFacts: [],
      facts: { assumedInHand: true, clauses: [expect.objectContaining({ operations: [expect.objectContaining({ reason: 'discard' })] })] } });
    expect(state).toEqual(before);
    expect(state.cards.some(row => row.identity.kind === 'known' && row.identity.konamiId === cid)).toBe(false);
    const subject = { scope: 'cardName', player: 'opponent', konamiId: def.konamiId, policyKey: def.usage[0].key } as const;
    expect(query({ ...state, usages: [{ subject, consumed: 0, turn: 1, reservations: [{ linkId: 'link:earlier' }] }] }))
      .toMatchObject({ kind: 'cannot', code: 'usage-limit-reached' });
    const banned = { ...state, restrictions: [{ id: 'ban', player: 'opponent', source: state.cards[0],
      startsAt: 'node:ban', definition: { key: 'ban', action: 'activate', forbidden: { side: 'actor', zones: ['hand'] },
        duration: 'endOfTurn', starts: 'activation' } }] } as const;
    expect(checkResponseWindow(banned, state.window!, 'opponent', catalog)?.diagnostic.code).toBe('restriction-violated');
    expect(checkResponseWindow(banned, state.window!, 'self', catalog)).toBeUndefined();
    expect(query(banned)).toMatchObject({ kind: 'cannot', code: 'restriction-violated' });
    const costly = setup({ ...def, clauses: [{ ...clauseBase, key: 'pay', action: { kind: 'payLifePoints', amount: 8001 } }] });
    expect(costly.query(state)).toMatchObject({ kind: 'cannot', code: 'life-point-payment-invalid' });
    const moved = { ...banned, restrictions: [{ ...banned.restrictions[0],
      definition: { ...banned.restrictions[0].definition, action: 'move' as const } }] };
    expect(query(moved)).toMatchObject({ kind: 'cannot', code: 'restriction-violated' });
  });

it('uses the pinned timing, preceding field source, Damage Step and unsupported condition facts', () => {
  const { state, source } = summonStarter();
  const link = commit(state, activation(state, 'field', source)).value;
  const def = definition(99101, 'timing', { conditions: [{ kind: 'outsideDamageStep' }],
    timing: { phases: ['main1', 'battle'], opportunity: 'linkResponse', responseFieldSource: { zones: ['monster'] } } });
  const { query, catalog } = setup(def);
  expect(query(link).kind).toBe('can');
  expect(query(state)).toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid' });
  expect(query({ ...link, phase: 'battle' })).toMatchObject({ kind: 'undecidable',
    missingFacts: [{ code: 'battle-step-unknown' }] });
  expect(query({ ...link, cards: link.cards.map(row => row.instanceId === source.instanceId
    ? { ...row, location: { zone: 'graveyard', player: 'self' } } : row) }))
    .toMatchObject({ kind: 'cannot', code: 'response-source-invalid' });
  expect(queryResponseEligibility(link, link.window!, { ...def, revision: 'missing' }, catalog, opponent))
    .toMatchObject({ kind: 'undecidable', code: 'definition-missing' });
  for (const condition of [{ kind: 'respondsTo', operations: ['draw'] },
    { kind: 'unsupported', sourceText: 'unverified', evidenceId: 'example' }] as Condition[]) {
    expect(setup({ ...def, conditions: [condition] }).query(link)).toMatchObject({
      kind: 'undecidable', code: 'activation-not-evaluated', missingFacts: [expect.anything()] });
  }
});

it('tries declared alternatives in order on a private board and checks the target after placement', () => {
  const def = definition(99101, 'choices', { domain: 'spellTrap', usage: [], conditions: [],
    clauses: [{ ...clauseBase, key: 'choose', action: { kind: 'choose' },
      choices: [{ kind: 'option', key: 'mode', optionKeys: ['closed', 'open'] }] },
    ...(['closed', 'open'] as const).map(optionKey => ({ ...clauseBase, key: optionKey,
      whenOption: { choiceKey: 'mode', optionKey }, action: { kind: 'move' as const,
        reason: 'place' as const, cause: 'rule' as const, to: 'spellTrap' as const, selector: { ...inHand,
          zones: optionKey === 'open' ? ['hand' as const] : ['spellTrap' as const] } } })),
    { ...clauseBase, key: 'target', action: { kind: 'choose' }, choices: [{ key: 'target', kind: 'targets',
      selector: { ...inHand, zones: ['spellTrap'], face: 'up' }, minimum: 1, maximum: 1 }] }] });
  const { query } = setup(def);
  const { state } = summonStarter();
  const before = structuredClone(state);
  expect(query(state)).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [{ optionKey: 'open' }] },
    { clauseKey: 'open' }, { clauseKey: 'target' }] } });
  expect(state).toEqual(before);
});

it('checks the Set turn of a recorded source without substituting a fresh hand card', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'set', { domain: 'spellTrap', usage: [], conditions: [],
    clauses: [unrelatedChoice, { ...clauseBase, key: 'place', action: { kind: 'move', reason: 'place', cause: 'rule',
      to: 'spellTrap', selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource', face: 'down' } } }] });
  const { catalog } = setup(def);
  const source = state.cards[1];
  const location = { zone: 'spellTrap', slot: 0, player: 'opponent', controller: 'opponent', face: 'down',
    position: 'spellTrap', occurrenceId: 'occurrence:set' } as const;
  function query(setTurn?: number) {
    const set = { ...source, owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: def.konamiId },
      location, setTurn };
    const cards = state.cards.map(row => row === source ? set : row);
    return queryResponseEligibility({ ...state, cards, turn: 2 }, state.window!, def, catalog, { ...opponent, source: set });
  }
  expect(query(2)).toMatchObject({ kind: 'cannot', code: 'set-turn-invalid' });
  expect(query(3)).toMatchObject({ kind: 'cannot', code: 'future-set-turn' });
  expect(query()).toMatchObject({ kind: 'undecidable', code: 'set-turn-unknown' });
  expect(query(1).kind).toBe('can');
});

it('binds a discard choice to the effect source even when another hand card comes first', () => {
  const choice = { kind: 'cards', key: 'payment', minimum: 1, maximum: 1,
    selector: { side: 'actor', zones: ['hand'] } } as const;
  const { state } = summonStarter();
  const action = { kind: 'move', reason: 'discard', cause: 'cost', to: 'graveyard', selector: inHand } as const;
  const def = definition(99101, 'bound', { clauses: [{ ...clauseBase, key: 'discard', action, choices: [choice] }] });
  const { catalog } = setup(def);
  expect(state.cards.some(card => card.location.zone === 'hand' && card.owner === 'self')).toBe(true);
  for (const player of ['self', 'opponent'] as const) {
    const result = queryResponseEligibility(state, state.window!, def, catalog, { player });
    expect(result.kind).toBe('can');
    if (result.kind !== 'can') throw Error(result.reason);
    const cost = result.facts.clauses[0];
    const move = cost.operations[0];
    if (move.kind !== 'move') throw Error('expected discard');
    expect(cost.choices[0]).toMatchObject({ cards: [move.card.instanceId] });
    expect(state.cards.some(card => card.instanceId === move.card.instanceId)).toBe(false);
  }
});

it('uses a card chosen in an earlier clause as the subject of the later move', () => {
  const { state } = summonStarter();
  const selector = { side: 'actor', zones: ['hand'], konamiIds: [90001] } as const;
  const def = definition(99101, 'prior', { clauses: [{ ...clauseBase, key: 'pick',
    choices: [{ kind: 'cards', key: 'payment', minimum: 1, maximum: 1, selector }], action: { kind: 'choose' } },
    { ...clauseBase, key: 'discard', subjectChoice: 'payment',
      action: { kind: 'move', reason: 'discard', cause: 'cost', to: 'graveyard', selector } }] });
  const { catalog } = setup(def);
  const result = queryResponseEligibility(state, state.window!, def, catalog, { player: 'self' });
  expect(result.kind).toBe('can');
  if (result.kind !== 'can') throw Error(result.reason);
  const [pick, cost] = result.facts.clauses;
  const payment = state.cards.find(card => card.location.zone === 'hand')!.instanceId;
  expect(pick.choices[0]).toMatchObject({ cards: [payment] });
  expect(cost.operations[0]).toMatchObject({ card: { instanceId: payment } });
});

it('distinguishes a possible Quick-Play hand permission from a proven timing refusal', () => {
  const summoned = summonStarter().state;
  const state = { ...summoned, turnPlayer: 'opponent' as const };
  const def = definition(99101, 'spell', { domain: 'spellTrap', conditions: [], usage: [],
    clauses: [{ ...clauseBase, key: 'place', action: { kind: 'move', selector: inHand,
      reason: 'place', cause: 'rule', to: 'spellTrap' } }] });
  const provider = definition(90001, 'permission', { timing: { phases: ['main1'], opportunity: 'continuous' },
    usage: [], clauses: [], conditions: [], permitsQuickPlayFromHand: {
      sourceZones: ['monster'], selector: { side: 'actor', zones: ['hand'] } } });
  const base = setup(def).catalog;
  function query(board: GameState, spell = def, player: 'self' | 'opponent' = 'self') {
    const cards = base.cards.map(row => row.konamiId === def.konamiId
      ? { ...row, effects: [spell], isQuickPlaySpell: true, attributes: { kinds: ['spell' as const] } }
      : row.konamiId === provider.konamiId ? { ...row, effects: [...row.effects, provider] } : row);
    return queryResponseEligibility(board, board.window!, spell, { ...base, cards }, { player });
  }
  const result = query(state);
  expect(result).toMatchObject({ kind: 'undecidable', missingFacts: [{ code: 'hand-permission-unverified',
    path: ['lifecycle', 'link', 'handActivationPermission'], detail: summoned.cards[0].instanceId }] });
  expect(query(summoned, def, 'opponent')).toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid' });
  const linkOnly = { ...def, timing: { phases: ['main1'], opportunity: 'linkResponse' } } as const;
  const fieldOnly = { ...def, timing: { ...def.timing, responseFieldSource: { zones: ['monster'] } } } as const;
  for (const spell of [linkOnly, fieldOnly]) {
    expect(query(state, spell)).toMatchObject({ kind: 'undecidable', code: 'hand-permission-unverified' });
  }
  expect(query(summoned, linkOnly, 'opponent')).toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid' });
  expect(query(summoned, fieldOnly, 'opponent')).toMatchObject({ kind: 'cannot', code: 'response-source-invalid' });
});

it('tries a different earlier choice when it supplies the later cost', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'later', { clauses: [{ ...clauseBase, key: 'pick',
    choices: [{ kind: 'cards', key: 'payment', minimum: 1, maximum: 1,
      selector: { side: 'actor', zones: ['hand'] } }], action: { kind: 'choose' } },
    { ...clauseBase, key: 'cost', subjectChoice: 'payment',
      action: { kind: 'move', selector: inHand, reason: 'discard', cause: 'cost', to: 'graveyard' } }] });
  const { catalog, query } = setup(def);
  expect(queryResponseEligibility(state, state.window!, def, catalog, { player: 'self' }))
    .toMatchObject({ kind: 'can', facts: { clauses: [
      { choices: [{ cards: ['instance:response-query'] }] },
      { operations: [{ card: { instanceId: 'instance:response-query' } }] },
    ] } });
  expect(query(state).kind).toBe('can');
});

it('accounts for the permission cost that supplies the spell’s graveyard target', () => {
  const { state, source } = summonStarter();
  const def = definition(99101, 'quick', { domain: 'spellTrap', usage: [], conditions: [], clauses: [
    { ...clauseBase, key: 'target', action: { kind: 'choose' }, choices: [{ kind: 'targets', key: 'grave',
      minimum: 1, maximum: 1, selector: { side: 'actor', zones: ['graveyard'] } }] },
    { ...clauseBase, key: 'place', action: { kind: 'move', selector: inHand, reason: 'place', cause: 'rule', to: 'spellTrap' } }] });
  const provider = definition(90001, 'permission', { timing: { phases: ['main1'], opportunity: 'continuous' },
    usage: [], conditions: [], permitsQuickPlayFromHand: { sourceZones: ['monster'], selector: { side: 'actor', zones: ['hand'] } },
    clauses: [{ ...clauseBase, key: 'send', action: { kind: 'move', reason: 'send', cause: 'cost', to: 'graveyard',
      selector: { side: 'actor', zones: ['monster'], relation: 'effectSource' } } }] });
  const base = setup(def).catalog;
  const catalog = valueOf(decodeCatalog({ ...base, cards: base.cards.map(row => row.konamiId === def.konamiId
    ? { ...row, isQuickPlaySpell: true, attributes: { kinds: ['spell'] } }
    : row.konamiId === provider.konamiId ? { ...row, effects: [...row.effects, provider] } : row) }));
  const hand = state.cards.find(row => row.location.zone === 'hand')!;
  const spell = { ...hand, identity: { kind: 'known' as const, konamiId: def.konamiId } };
  const board = { ...state, turnPlayer: 'opponent' as const, cards: state.cards.map(row => row === hand ? spell : row) };
  const node = activation(board, 'permitted', spell);
  const cost = { ...clause('send', 'activation', { kind: 'move', reason: 'send', cause: 'cost', card: source,
    to: { zone: 'graveyard', player: 'self' } }), effect: provider };
  const pick = { ...clause('target', 'activation'), choices: [{ kind: 'targets' as const, choiceKey: 'grave', cards: [source.instanceId] }] };
  const place = clause('place', 'activation', { kind: 'move', reason: 'place', cause: 'rule', card: spell,
    to: { zone: 'spellTrap', slot: 0, player: 'self', controller: 'self', face: 'up', position: 'spellTrap', occurrenceId: 'occurrence:quick' } });
  const record = { ...node, versions: { ...node.versions, definitions: [def, provider] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: def, handActivationPermission: {
      source: { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId }, effect: provider } } },
    clauses: [cost, pick, place] };
  expect(applyNode(board, record, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(queryResponseEligibility(board, board.window!, def, catalog, { player: 'self' }))
    .toMatchObject({ kind: 'undecidable', missingFacts: [{ path: ['lifecycle', 'link', 'handActivationPermission'] }] });
});

it('identifies the unbound grant source of a legal granted response', () => {
  const { state, source } = summonStarter();
  const def = definition(90001, 'granted', { domain: 'granted', usage: [], conditions: [], clauses: [],
    grantSource: { side: 'actor', zones: ['monster'], face: 'up' } });
  const base = context.catalog;
  const catalog = valueOf(decodeCatalog({ ...base, cards: base.cards.map(row => row.konamiId === def.konamiId
    ? { ...row, effects: [...row.effects, def] } : row) }));
  const hand = state.cards.find(row => row.location.zone === 'hand')!;
  const node = activation(state, 'granted', hand);
  const record = { ...node, versions: { ...node.versions, definitions: [def] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, grantSource: source, effect: def } } };
  expect(applyNode(state, record, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(queryResponseEligibility(state, state.window!, def, catalog, { player: 'self', source: hand }))
    .toMatchObject({ kind: 'undecidable', missingFacts: [{ path: ['lifecycle', 'link', 'grantSource'] }] });
});

it('keeps the unknown selector fact and identifies the earlier subjectChoice', () => {
  const { state } = summonStarter();
  const selector = { side: 'actor', zones: ['hand'] } as const;
  const def = definition(99101, 'subject', { clauses: [{ ...clauseBase, key: 'pick', action: { kind: 'choose' },
    choices: [{ kind: 'cards', key: 'payment', minimum: 1, maximum: 1, selector }] },
    { ...clauseBase, key: 'discard', subjectChoice: 'payment', action: { kind: 'move', reason: 'discard',
      cause: 'cost', to: 'graveyard', selector: { ...selector, attributes: { level: 4 } } } }] });
  expect(setup(def).query(state)).toMatchObject({ kind: 'undecidable', code: 'selector-fact-unknown',
    missingFacts: expect.arrayContaining([expect.objectContaining({ code: 'selector-fact-unknown' }),
      expect.objectContaining({ detail: 'payment' })]) });
});

it('keeps a refusal dependent on a zero-or-one source placement undecidable', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'quick-play', { domain: 'spellTrap', usage: [], conditions: [],
    clauses: [{ ...clauseBase, key: 'place', choices: [{ kind: 'cards', key: 'from-hand',
      selector: inHand, minimum: 0, maximum: 1 }], action: { kind: 'move', selector: inHand,
      reason: 'place', cause: 'rule', to: 'spellTrap' } }] });
  const base = setup(def).catalog;
  const catalog = { ...base, cards: base.cards.map(card => card.konamiId === def.konamiId
    ? { ...card, isQuickPlaySpell: true, attributes: { kinds: ['spell' as const] } } : card) };
  const source = { instanceId: 'instance:quick-play', owner: 'opponent', identity: { kind: 'known',
    konamiId: def.konamiId }, location: { zone: 'hand', player: 'opponent' } } as const;
  const node = activation(state, 'without-placement', source, 'opponent');
  const empty = { ...node, versions: { ...node.versions, definitions: [def] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: def } },
    premises: [{ kind: 'introduce', cards: [source], assumptions: [], evidenceIds: [] }] as const,
    clauses: [{ ...clause('place', 'activation'), choices: [{ kind: 'cards' as const, choiceKey: 'from-hand', cards: [] }] }] };
  expect(applyNode(state, empty, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(queryResponseEligibility(state, state.window!, def, catalog, opponent)).toMatchObject({
    kind: 'undecidable', missingFacts: [{ detail: 'from-hand' }] });
});

it('keeps option values with their declaring clauses when two choices reuse a key', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'scoped', { clauses: [
    { ...clauseBase, key: 'first', choices: [{ kind: 'option', key: 'mode', optionKeys: ['on'] }],
      action: { kind: 'choose' } },
    { ...clauseBase, key: 'payment', whenOption: { choiceKey: 'mode', optionKey: 'on' },
      action: { kind: 'payLifePoints', amount: 1 } },
    { ...clauseBase, key: 'second', choices: [{ kind: 'option', key: 'mode', optionKeys: ['off'] }],
      action: { kind: 'choose' } }] });
  expect(setup(def).query(state)).toMatchObject({ kind: 'can', facts: { clauses: [
    { clauseKey: 'first', choices: [{ optionKey: 'on' }] },
    { clauseKey: 'payment', operations: [{ kind: 'payLifePoints', amount: 1 }] },
    { clauseKey: 'second', choices: [{ optionKey: 'off' }] }] } });
});

it('proves an unaffordable payment whether fixed or required by the sole option', () => {
  const { state } = summonStarter();
  const option = { ...clauseBase, key: 'pick', action: { kind: 'choose' },
    choices: [{ kind: 'option', key: 'mode', optionKeys: ['pay'] }] } as const;
  const payment = { ...clauseBase, key: 'cost', action: { kind: 'payLifePoints', amount: 8001 } } as const;
  const def = definition(99101, 'payment', { clauses: [option, payment] });
  expect(setup(def).query(state)).toMatchObject({ kind: 'cannot', code: 'life-point-payment-invalid' });
  expect(setup({ ...def, clauses: [option, { ...payment, whenOption: { choiceKey: 'mode', optionKey: 'pay' } }] })
    .query(state)).toMatchObject({ kind: 'cannot', code: 'response-options-refused' });
});

it('keeps definite window, activation, and payment refusals next to an unrelated option', () => {
  const { state, procedure, opening, source } = summonStarter();
  const base = definition();
  const def = { ...base, clauses: [unrelatedChoice, ...base.clauses] };
  const { query, catalog } = setup(def);
  const window = state.window!;
  if (procedure.lifecycle.kind !== 'procedure') throw Error('procedure');
  const pending = commit(opening, { ...procedure, lifecycle: {
    ...procedure.lifecycle, triggerOrder: [{ effect, source }] } }, createTriggerCatalog(effect)).value;
  const stale = { ...window, id: 'window:stale' } as const;
  expect(queryResponseEligibility(state, stale, def, catalog, opponent))
    .toMatchObject({ kind: 'cannot', code: 'window-mismatch' });
  expect(query({ ...state, window: stale })).toMatchObject({ kind: 'cannot', code: 'invalid-link-window' });
  expect(query(pending)).toMatchObject({ kind: 'cannot', code: 'trigger-order-invalid' });
  expect(query({ ...state, players: { ...state.players, self: { ...state.players.self, lifePoints: 0 } } }))
    .toMatchObject({ kind: 'cannot', code: 'duel-ended' });
  const usage = { subject: { scope: 'cardName', player: 'opponent', konamiId: def.konamiId,
    policyKey: def.usage[0].key }, consumed: 1, turn: state.turn, reservations: [] } as const;
  expect(query({ ...state, usages: [usage] })).toMatchObject({ kind: 'cannot', code: 'usage-limit-reached' });
  expect(setup({ ...def, conditions: [{ kind: 'absent', selector: inHand }] }).query(state))
    .toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
  expect(setup({ ...def, timing: { phases: ['battle'], opportunity: 'response' } }).query(state))
    .toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid' });
  expect(setup({ ...def, timing: { ...def.timing, responseFieldSource: { zones: ['monster'] } } }).query(state))
    .toMatchObject({ kind: 'cannot', code: 'response-source-invalid' });
  for (const action of ['activate', 'move'] as const) {
    const rule = { id: 'ban', player: 'opponent', source, startsAt: 'node:ban', definition: {
      key: 'ban', action, forbidden: { side: 'actor', zones: ['hand'] }, duration: 'endOfTurn', starts: 'activation' } } as const;
    expect(query({ ...state, restrictions: [rule] })).toMatchObject({ kind: 'cannot', code: 'restriction-violated' });
  }
});

it('reports a missing mandatory target despite an earlier empty selection', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'empty', { clauses: [{ ...clauseBase, key: 'pick',
    choices: [{ kind: 'cards', key: 'payment', minimum: 0, maximum: 1,
      selector: { side: 'actor', zones: ['monster'] } }], action: { kind: 'choose' } },
    { ...clauseBase, key: 'target', action: { kind: 'choose' }, choices: [{
      kind: 'targets', key: 'monster', selector: { side: 'actor', zones: ['monster'] }, minimum: 1, maximum: 1 }] }] });
  expect(setup(def).query(state)).toMatchObject({ kind: 'cannot', code: 'activation-target-missing' });
});

it('uses the same target test for existence and the actual choice, retaining undecidable choices', () => {
  const { state } = summonStarter();
  const def = definition(99101, 'target', { usage: [], clauses: [{ ...clauseBase, key: 'pick',
    action: { kind: 'choose' }, choices: [{ key: 'target', kind: 'targets', selector: target, minimum: 1, maximum: 1 }] }] });
  const { catalog, query } = setup(def);
  const opponentCard = { instanceId: 'instance:hypothesis', owner: 'opponent', identity: { kind: 'known', konamiId: def.konamiId },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const board = { ...state, cards: state.cards.map((row, i) => i === 1 ? { ...row, location: monster(row, 1) } : row) };
  const cards = catalog.cards.map(c => c.konamiId === 90001 ? { ...c, attributes: { ...c.attributes, level: 4 } } : c);
  const known = { ...catalog, cards };
  const makeTarget = (id: typeof state.cards[number]['instanceId']) => {
    const node = activation(board, 'answer', opponentCard, 'opponent');
    return { ...node, versions: { ...node.versions, definitions: [def] },
      lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: def } },
      premises: [{ kind: 'introduce', cards: [opponentCard], assumptions: [], evidenceIds: [] }] as const,
      clauses: [{ ...clause('pick', 'activation'), choices: [{ kind: 'targets', choiceKey: 'target', cards: [id] } as const] }] };
  };
  const empty = { ...board, cards: board.cards.map(row => row.location.zone === 'monster'
    ? { ...row, location: { zone: 'graveyard' as const, player: 'self' as const } } : row) };
  expect(query(empty)).toMatchObject({ kind: 'cannot', code: 'activation-target-missing' });
  expect(query(board)).toMatchObject({ kind: 'undecidable', code: 'selector-fact-unknown' });
  expect(queryResponseEligibility(board, board.window!, def, known, opponent).kind).toBe('can');
  expect(applyNode(board, makeTarget(board.cards[0].instanceId), known)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(applyNode(board, makeTarget(board.cards[2].instanceId), known))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  expect(applyNode(board, makeTarget(board.cards[0].instanceId), catalog))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'selector-fact-unknown' } });
});

it.each([0, 1])('selects the proven hand target when copy %i is revealed to the opponent', index => {
  const { state: opening } = scene([90001, 90002, 90002, 90003, 90004], [90002, 90006, 90008]);
  const state = commit(opening, step(opening, 'node:window', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:target' } })).value;
  const inHand = state.cards.filter(card => card.location.zone === 'hand' && card.owner === 'self');
  const copies = inHand.filter(card => card.identity.kind === 'known' && card.identity.konamiId === 90002);
  const revealed = copies[index];
  if (revealed?.identity.kind !== 'known') throw Error('Expected a pair in hand');
  const selector = { side: 'other', zones: ['hand'], konamiIds: [revealed.identity.konamiId] } as const;
  const def = definition(99102, 'target', { clauses: [{ ...clauseBase, key: 'pick', action: { kind: 'choose' },
    choices: [{ kind: 'targets', key: 'which', minimum: 1, maximum: 1, selector }] }] });
  const { query, catalog } = setup(def);
  expect(query(state).kind).toBe('can');
  const seen = valueOf(applyOperations(state, [{ kind: 'reveal', card: revealed,
    observedInstanceId: revealed.instanceId, toPlayer: 'opponent' }], { nodeId: 'node:observation', catalog }));
  expect(query(seen)).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [{ cards: [copies[0].instanceId] }] }] } });
  const pair = setup(definition(99102, 'target', { clauses: [{ ...clauseBase, key: 'pick', action: { kind: 'choose' },
    choices: [{ kind: 'targets', key: 'which', minimum: 2, maximum: 2, selector }] }] }));
  expect(pair.query(seen).kind).toBe('can');
  const other = copies[1 - index];
  const both = valueOf(applyOperations(seen, [{ kind: 'reveal', card: other, observedInstanceId: other.instanceId,
    toPlayer: 'opponent' }], { nodeId: 'node:next-observation', catalog }));
  expect(pair.query(both).kind).toBe('can');
});

it.each([9, 12])('checks each candidate before combining %i mixed targets on a 40-card deck', count => {
  const names = Array.from({ length: 40 }, (_, i) => 91000 + i);
  const session = scene(names.slice(0, 5), names.slice(5));
  const state = commit(session.state, step(session.state, 'node:window', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:target' } })).value;
  const selector = { side: 'other', zones: ['hand', 'deck'], konamiIds: names } as const;
  const { query, catalog } = setup(definition(99102, 'pick', { clauses: [{ ...clauseBase, key: 'pick',
    action: { kind: 'choose' }, choices: [{ kind: 'targets', key: 'which', minimum: count, maximum: count, selector }] }] }));
  const extra = session.opening.remaining.main.slice(0, count - 5);
  const drawn = valueOf(applyOperations(state, [{ kind: 'draw', player: 'self',
    results: extra.map(card => ({ kind: 'specified', instanceId: card.instanceId })) }], { catalog, nodeId: 'node:draw' }));
  const seen = valueOf(applyOperations(drawn, drawn.cards.filter(card => card.location.zone === 'hand').slice(1)
    .map(card => ({ kind: 'reveal', card, toPlayer: 'opponent', observedInstanceId: card.instanceId })),
    { catalog, nodeId: 'node:reveals' }));
  const confirm = selections.confirmHiddenSelection;
  const bound = 2 * names.length;
  const spy = vi.spyOn(selections, 'confirmHiddenSelection').mockImplementation((...args) => {
    if (spy.mock.calls.length > bound) throw Error('Exceeded candidate proof bound: ' + bound);
    return confirm(...args);
  });
  try {
    expect(query(seen).kind).toBe('can');
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(bound);
  } finally {
    spy.mockRestore();
  }
});
