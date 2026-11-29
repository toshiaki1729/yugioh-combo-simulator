import { expect, it } from 'vitest';
import { applyNode, applyOperations, decodeCatalog, type CardAttributes, type EffectClause, type GameState } from '../../src/core';
import { activation, clause, step } from './helpers/historyNodes';
import { ash, fourth, fromDeck, impermanence, ogre, pick, query, respond, scene, section, send } from './helpers/handTrapScene';
import { graveyard, monster, move } from './helpers/reducerBoards';
import { valueOf } from './helpers/branchRoute';

const left = { whenOption: { choiceKey: 'mode', optionKey: 'left' } };
const right = { whenOption: { choiceKey: 'mode', optionKey: 'right' } };
const destroy = { ...send, reason: 'destroy' } as const;
const add = { ...send, reason: 'addToHand', to: 'hand' } as const;

it.each([
  ['resolution add or destroy', [section('pick', { kind: 'choose' }, { choices: [pick] }),
    section('add', add, left), section('destroy', destroy, right)], 'can'],
  ['destruction alone', [section('destroy', destroy)], 'cannot'],
  ['mutually exclusive resolution choices', [section('pick', { kind: 'choose' }, { choices: [pick] }),
    section('prepare', { kind: 'choose' }, left), section('draw', { kind: 'draw', count: 1 },
      { requiresApplied: 'prepare', ...right })], 'cannot'],
  ['special summon from deck', [section('summon', { kind: 'summon', method: 'special',
    selector: { ...fromDeck, attributes: { kinds: ['monster'] } } })], 'can'],
  ['Trap summoned from deck as a monster', [section('summon', { kind: 'summon', method: 'special',
    asMonster: 'effect', selector: { ...fromDeck, attributes: { kinds: ['trap'] } } })], 'cannot'],
  ['Spell summoned from deck as a monster', [section('summon', { kind: 'summon', method: 'special',
    asMonster: 'effect', selector: { ...fromDeck, attributes: { kinds: ['spell'] } } })], 'cannot'],
  ['nonmonster summon selector', [section('summon', { kind: 'summon', method: 'special',
    selector: { ...fromDeck, attributes: { kinds: ['spell', 'trap'] } } })], 'cannot'],
  ['unspecified summon source kind', [section('summon', { kind: 'summon', method: 'special',
    selector: fromDeck })], 'undecidable'],
  ['summon kind fixed by a card choice', [section('summon', { kind: 'summon', method: 'special',
    selector: fromDeck }, { choices: [{ kind: 'cards', key: 'recruit', minimum: 1, maximum: 1,
      selector: { ...fromDeck, attributes: { kinds: ['monster'] } } }] })], 'can'],
  ['summon restricted to a Trap CID', [section('summon', { kind: 'summon', method: 'special',
    selector: { ...fromDeck, konamiIds: [impermanence.konamiId] } })], 'cannot'],
  ['summon with a missing CID definition', [section('summon', { kind: 'summon', method: 'special',
    selector: { ...fromDeck, konamiIds: [99999] } })], 'undecidable'],
  ['special summon from extra', [section('summon', { kind: 'summon', selector: { ...fromDeck, zones: ['extra'] },
    method: 'fusion' })], 'cannot'],
  ['send from deck', [section('send', send)], 'can'],
  ['Deck material sent by effect before a Ritual Summon from hand', [
    section('send-material', { ...send, selector: { ...fromDeck, attributes: { monsterTypes: ['normal'] } } }),
    section('ritual', {
      kind: 'summon', method: 'ritual',
      selector: { side: 'actor', zones: ['hand'], attributes: { monsterTypes: ['ritual'] } },
    }, { requiresApplied: 'send-material' }),
  ], 'can'],
  ['material moved from deck without a summon method', [section('material', { ...send, reason: 'material' })], 'undecidable'],
  ['explicit release from deck', [section('tribute', { ...send, reason: 'release' })], 'cannot'],
  ['untranslated resolution', [{ key: 'unknown', phase: 'resolution', choices: [], isMandatory: true, evidenceId: 'example', capability: 'unsupported',
    sourceText: '未確認の処理です。' }], 'undecidable'],
] satisfies [string, EffectClause[], 'can' | 'cannot' | 'undecidable'][])('reads %s from the responded definition', (_, clauses, expected) => {
  const { activate, catalog } = scene(clauses);
  const board = activate();
  for (const trap of [ash, fourth]) {
    const result = query(board, trap, catalog);
    const actual = respond(board, trap, catalog);
    const outcome = actual.ok ? actual.judgment?.status : actual.diagnostic.code;
    const commitOutcome = { can: '合法', cannot: 'activation-condition-unmet', undecidable: '情報不足' };
    expect([result.kind, outcome]).toEqual([expected, commitOutcome[expected]]);
    if (expected === 'undecidable') expect(result.missingFacts).toMatchObject([{ code: 'responded-resolution-unknown', detail: 'link:original' }]);
  }
});

it.each(['recover', 'fusion'] as const)('uses the recorded activation target zone for %s', kind => {
  const otherZone = kind === 'recover' ? 'graveyard' : 'hand';
  const selector = { ...fromDeck, zones: ['deck', otherZone] } as const;
  const picked = section('pick', { kind: 'choose' }, { phase: 'activation',
    choices: [{ kind: 'targets', key: 'picked', selector, minimum: 1, maximum: 1 }] });
  const action = kind === 'recover' ? section('recover', { ...add, selector }, { subjectChoice: 'picked' })
    : section('fusion', { kind: 'summon', method: 'fusion', selector: { ...fromDeck, zones: ['extra'] },
      materials: { choiceKey: 'picked', to: 'graveyard' } });
  const { board, catalog, activate } = scene([picked, action]);
  const hand = board.cards.find(row => row.location.zone === 'hand')!;
  const state = valueOf(applyOperations(board, [move(hand, graveyard, 'send', 'effect')], {
    catalog, nodeId: 'node:move' }));
  for (const zone of selector.zones) {
    const target = state.cards.find(row => row.location.zone === zone)!;
    const pending = activate([{ ...clause('pick', 'activation'), choices: [
      { kind: 'targets', choiceKey: 'picked', cards: [target.instanceId] }] }], state);
    for (const trap of [ash, fourth]) {
      const result = query(pending, trap, catalog);
      const commit = respond(pending, trap, catalog);
      expect([result.kind, commit.ok ? commit.judgment?.status : commit.diagnostic.code]).toEqual(
        zone === 'deck' ? ['can', '合法'] : ['cannot', 'activation-condition-unmet']);
    }
    const [top] = pending.chain!.links;
    const missing = { ...pending, chain: { ...pending.chain!, links: [{ ...top,
      activationChoices: top.activationChoices?.map(group => ({ ...group, targetLocations: undefined })) }] } };
    expect(query(missing, ash, catalog)).toMatchObject({ kind: 'undecidable', code: 'responded-resolution-unknown',
      missingFacts: [{ code: 'responded-resolution-unknown', path: ['chain', 'links', 0] }] });
  }
});

it.each([
  ['deck', ['deck'], 'graveyard', true],
  ['deck, hand or field', ['deck', 'hand', 'monster'], 'graveyard', true],
  ['hand or field', ['hand', 'monster'], 'graveyard', false],
  ['banished deck material', ['deck'], 'banished', false],
] as const)('checks %s Fusion materials at the response window and at commit', (_, zones, to, qualifies) => {
  const { activate, catalog } = scene([section('fusion', { kind: 'summon', method: 'fusion',
    selector: { ...fromDeck, zones: ['extra'], attributes: { monsterTypes: ['fusion'] } },
    materials: { choiceKey: 'pair', to } }, { choices: [{ key: 'pair', kind: 'cards',
      selector: { ...fromDeck, zones }, minimum: 2, maximum: 2 }] })]);
  const board = activate();
  for (const trap of [ash, fourth]) {
    const result = query(board, trap, catalog);
    const commit = respond(board, trap, catalog);
    expect([result.kind, commit.ok ? commit.judgment?.status : commit.diagnostic.code])
      .toEqual(qualifies ? ['can', '合法'] : ['cannot', 'activation-condition-unmet']);
  }
});

it.each([
  ['ritual', 'hand', 'deck', 'cannot'],
  ['ritual', 'hand', 'hand', 'cannot'],
  ['ritual', 'deck', 'hand', 'can'],
  ['link', 'extra', 'deck', 'undecidable'],
  ['link', 'extra', 'monster', 'cannot'],
] as const)('checks a %s summon from %s with materials from %s at query and commit', (method, source, from, expected) => {
  const { activate, catalog } = scene([section('summon', { kind: 'summon', method,
    selector: { side: 'actor', zones: [source], attributes: { monsterTypes: [method] } },
    materials: { choiceKey: 'materials', to: 'graveyard' } }, { choices: [{ key: 'materials', kind: 'cards',
      selector: { side: 'actor', zones: [from], attributes: { kinds: ['monster'] } }, minimum: 1, maximum: 2 }] })]);
  const board = activate();
  for (const trap of [ash, fourth]) {
    const result = query(board, trap, catalog);
    const commit = respond(board, trap, catalog);
    const judgment = { can: '合法', cannot: 'activation-condition-unmet', undecidable: '情報不足' };
    expect([result.kind, commit.ok ? commit.judgment?.status : commit.diagnostic.code]).toEqual([expected, judgment[expected]]);
    if (expected === 'undecidable') expect(result.missingFacts).toMatchObject([
      { code: 'responded-resolution-unknown', clauseKey: 'summon' }]);
  }
});

it('matches Ritual Deck Tributes only to a release pattern', () => {
  const { activate, catalog } = scene([section('ritual', { kind: 'summon', method: 'ritual',
    selector: { side: 'actor', zones: ['hand'], attributes: { monsterTypes: ['ritual'] } },
    materials: { choiceKey: 'tributes', to: 'graveyard' } }, { choices: [{ key: 'tributes', kind: 'cards',
      selector: fromDeck, minimum: 1, maximum: 2 }] })]);
  const board = activate();
  for (const reason of ['release', 'send', 'material'] as const) {
    const trap = { ...fourth, conditions: [{ kind: 'respondedResolution',
      actions: [{ kind: 'move', from: 'deck', to: 'graveyard', reason }] }] } as const;
    const definitions = { ...catalog, cards: catalog.cards.map(card =>
      card.konamiId === trap.konamiId ? { ...card, effects: [trap] } : card) };
    const commit = respond(board, trap, definitions);
    expect([query(board, trap, definitions).kind, commit.ok ? commit.judgment?.status : commit.diagnostic.code])
      .toEqual(reason === 'release' ? ['can', '合法'] : ['cannot', 'activation-condition-unmet']);
  }
});

it('uses the declared draw option and excludes a disabled prerequisite', () => {
  const { activate, catalog } = scene([section('declare', { kind: 'choose' }, { phase: 'activation', choices: [pick] }),
    section('prepare', { kind: 'choose' }, left), section('draw', { kind: 'draw', count: 2 }, { requiresApplied: 'prepare' }),
    section('alternative', destroy, right)]);
  for (const optionKey of ['left', 'right']) {
    const board = activate([{ ...clause('declare', 'activation'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] }]);
    for (const trap of [ash, fourth]) expect(query(board, trap, catalog)).toMatchObject({
      kind: optionKey === 'left' ? 'can' : 'cannot',
      facts: { respondedActivationChoices: [{ clauseKey: 'declare', choices: [{ optionKey }] }] } });
    const pending = board.chain!.links[0];
    const missing = { ...board, chain: { ...board.chain!, links: [{ ...pending, activationChoices: undefined }] } };
    expect(query(missing, ash, catalog)).toMatchObject({ kind: 'undecidable', code: 'responded-resolution-unknown' });
  }
});

it('excludes a cost-only send and a separate effect on the same card', () => {
  const { board, catalog, activate, definition } = scene([section('pay', { ...send, cause: 'cost' }, { phase: 'activation' })]);
  const payment = board.cards.find(card => card.location.zone === 'deck')!;
  const state = activate([clause('pay', 'activation', move(payment, graveyard, 'send', 'cost'))]);
  const separate = { ...definition, effectKey: 'later', clauses: [section('draw', { kind: 'draw', count: 1 })] };
  const expanded = { ...catalog, cards: catalog.cards.map(card => card.konamiId === definition.konamiId
    ? { ...card, effects: [...card.effects, separate] } : card) };
  for (const trap of [ash, fourth]) expect(query(state, trap, expanded).kind).toBe('cannot');
});

it('uses the pinned revision of the immediate link, including an intervening player-described effect', () => {
  const { activate, catalog, definition } = scene([section('draw', { kind: 'draw', count: 1 })]);
  const first = activate();
  const later = { ...definition, revision: '2', clauses: [] };
  const expanded = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => card.konamiId === definition.konamiId
    ? { ...card, previousEffects: [definition], effects: [later] } : card) }));
  const node = activation(first, 'intervening', first.cards[0], 'self', first.chain!.id);
  const ref = { ...node.lifecycle.link.effect, revision: '2' };
  const second = valueOf(applyNode(first, { ...node, versions: { ...node.versions, definitions: [ref] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: ref } } }, expanded));
  const manualEffect = { ...ref, kind: 'playerDescribed', domain: 'monster',
    effectKey: node.lifecycle.link.source.instanceId, revision: node.id } as const;
  const manual = { ...second, chain: { ...second.chain!, links: second.chain!.links.map((row, i) =>
    i === 1 ? { ...row, link: { ...row.link, effect: manualEffect } } : row) } };
  for (const trap of [ash, fourth]) {
    expect(query(first, trap, expanded).kind).toBe('can');
    expect(query(second, trap, expanded).kind).toBe('cannot');
    expect(query(manual, trap, expanded)).toMatchObject({ kind: 'undecidable',
      missingFacts: [{ code: 'responded-resolution-unknown', detail: node.lifecycle.link.id }] });
  }
});

it.each([
  ['effect', { kinds: ['monster'], monsterTypes: ['effect'] }, 'can'],
  ['Normal', { kinds: ['monster'], monsterTypes: ['normal'] }, 'cannot'],
  ['token', { kinds: ['monster'], monsterTypes: ['token'] }, 'cannot'],
  ['Gemini treated as Normal', { kinds: ['monster'], monsterTypes: ['normal', 'gemini'] }, 'can'],
  ['unknown type', { kinds: ['monster'] }, 'undecidable'],
  ['unrecorded monster treatment', { kinds: ['trap'] }, 'undecidable'],
] satisfies [string, CardAttributes, string][])('checks an Impermanence target with %s status', (_, attributes, expected) => {
  const { board, catalog } = scene([], 'monster', attributes);
  const result = query(board, impermanence, catalog);
  expect(result.kind).toBe(expected);
  if (expected === 'undecidable') expect(result.missingFacts[0]).toMatchObject({ code: 'selector-fact-unknown', factKey: 'monsterTypes' });
});

it('finds a valid target beside a negated target and refuses the chosen invalid occurrence', () => {
  const { board, catalog } = scene();
  const invalid = board.cards[0];
  const valid = { ...board.cards[1], location: monster(board.cards[1], 1) };
  const occurrence = { instanceId: invalid.instanceId, occurrenceId: monster(invalid).occurrenceId };
  const negated: GameState = { ...board, negatedEffects: [{ occurrence, duration: 'endOfTurn' }] };
  expect(query(negated, impermanence, catalog)).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
  const both = { ...negated, cards: negated.cards.map(row => row.instanceId === valid.instanceId ? valid : row) };
  expect(query(both, impermanence, catalog).kind).toBe('can');
  expect(respond(both, impermanence, catalog, invalid)).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
  expect(respond(both, impermanence, catalog, valid)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const unknownIdentity = { kind: 'anonymous', attributes: { kinds: ['monster'] } } as const;
  const unknown = { ...both, negatedEffects: [],
    cards: both.cards.map(card => card.instanceId === invalid.instanceId ? { ...card, identity: unknownIdentity } : card),
    identitySources: both.identitySources?.map(card => card.instanceId === invalid.instanceId
      ? { ...card, identity: unknownIdentity } : card) };
  expect(query(unknown, impermanence, catalog)).toMatchObject({ kind: 'can', facts: {
    clauses: expect.arrayContaining([expect.objectContaining({ choices: [{ kind: 'targets', choiceKey: 'monster', cards: [valid.instanceId] }] })]) } });
  expect(respond(unknown, impermanence, catalog, invalid)).toMatchObject({ ok: true, judgment: {
    status: '情報不足', finding: { code: 'selector-fact-unknown' } } });
});

it('decodes the response vocabulary and rejects an invalid pattern or target reference', () => {
  const { catalog } = scene();
  function decode(conditions: unknown[]) {
    const data = { ...catalog.cards[1], effects: [{ ...impermanence, conditions }] };
    return decodeCatalog({ cards: [{ ...data, konamiId: impermanence.konamiId }], evidence: catalog.evidence });
  }
  expect(decode([{ kind: 'respondedResolution', actions: [{ kind: 'move', from: 'deck', to: 'hand' }] }]).ok).toBe(false);
  expect(decode([{ kind: 'all', conditions: [{ kind: 'targetAvailable', clauseKey: 'absent', choiceKey: 'monster' }] }]))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(decode([{ kind: 'targetAvailable', clauseKey: 'activation-origin', choiceKey: 'origin' }]))
    .toMatchObject({ ok: false, diagnostic: { code: 'option-choice-invalid' } });
});

it('leaves all three responses undecidable if the Battle Phase step is unknown', () => {
  const { activate, catalog } = scene([section('draw', { kind: 'draw', count: 1 })]);
  const state = activate();
  for (const trap of [ash, impermanence, ogre]) {
    expect(query(state, trap, catalog).kind).toBe('can');
    expect(query({ ...state, phase: 'battle' }, trap, catalog)).toMatchObject({ kind: 'undecidable',
      missingFacts: [{ code: 'battle-step-unknown' }] });
  }
});

it('checks the empty field for hand activation and the actual Set turn for field activation', () => {
  const { board, catalog } = scene();
  const set = { ...board.cards[1], owner: 'opponent', setTurn: 1, identity: { kind: 'known', konamiId: impermanence.konamiId },
    location: { zone: 'spellTrap', player: 'opponent', controller: 'opponent', slot: 0,
      face: 'down', position: 'spellTrap', occurrenceId: 'occurrence:set' } } as const;
  const state = { ...board, turn: 2, cards: board.cards.map(row => row.instanceId === set.instanceId ? set : row) };
  expect(query(board, impermanence, catalog).kind).toBe('can');
  expect(query(state, impermanence, catalog)).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
  expect(query(state, impermanence, catalog, set).kind).toBe('can');
  expect(query({ ...state, turn: 1 }, impermanence, catalog, set)).toMatchObject({ kind: 'cannot', code: 'set-turn-invalid' });
});

it('distinguishes an already face-up Spell or Trap effect from a card activation', () => {
  const location = { zone: 'spellTrap', position: 'spellTrap', controller: 'self', player: 'self',
    slot: 0, face: 'up', occurrenceId: 'occurrence:backrow' } as const;
  const { board, catalog, activate } = scene([], 'spellTrap', { kinds: ['trap'] });
  const backrow = { ...board.cards[0], location };
  const boardWithTrap = { ...board, cards: board.cards.map((row, i) => i ? row : backrow) };
  const continuous = activate([], boardWithTrap, backrow);
  expect(query(continuous, ogre, catalog).kind).toBe('can');
  expect(respond(continuous, ogre, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const place = section('place', { kind: 'move', selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' },
    reason: 'place', cause: 'rule', to: 'spellTrap' }, { phase: 'activation' });
  const fresh = scene([place], 'spellTrap', { kinds: ['trap'] });
  const set = { ...backrow, setTurn: 1, location: { ...location, face: 'down' as const } };
  const state = { ...boardWithTrap, turn: 2, cards: boardWithTrap.cards.map((row, i) => i ? row : set) };
  const cardActivation = fresh.activate([clause('place', 'activation', move(set, location, 'place', 'rule'))], state, set);
  expect(query(cardActivation, ogre, fresh.catalog).kind).toBe('cannot');
  expect(respond(cardActivation, ogre, fresh.catalog).ok).toBe(false);
});

it('refuses a Counter Trap card activation and leaves a missing Trap subtype undecidable', () => {
  const { activate, catalog, definition } = scene([section('draw', { kind: 'draw', count: 1 })], 'spellTrap');
  const state = activate();
  const top = state.chain!.links[0];
  const placement = { zone: 'spellTrap', position: 'spellTrap', controller: 'self', player: 'self',
    slot: 0, face: 'up', occurrenceId: 'occurrence:placed' } as const;
  const trap = { ...state.cards[0], location: placement };
  const target = { ...state.cards[1], location: monster(state.cards[1], 1), identity: { kind: 'known', konamiId: ash.konamiId } } as const;
  const source = { instanceId: trap.instanceId, location: { ...placement, face: 'down' as const } };
  const board = { ...state, cards: state.cards.map((card, i) => [trap, target][i] ?? card),
    identitySources: state.identitySources?.map(card => card.instanceId === target.instanceId
      ? { ...card, identity: target.identity } : card),
    chain: { ...state.chain!, links: [{ ...top, activationPlacement: placement, link: { ...top.link, source } }] } };
  for (const isCounterTrap of [true, false, undefined]) {
    const known = { ...catalog, cards: catalog.cards.map(card => card.konamiId === definition.konamiId
      ? { ...card, attributes: { kinds: ['trap' as const] }, isCounterTrap } : card) };
    for (const reply of [ash, impermanence]) {
      const expected = isCounterTrap === undefined ? 'undecidable' : isCounterTrap ? 'cannot' : 'can';
      const result = query(board, reply, known);
      expect(result.kind, JSON.stringify([reply.konamiId, result.code, result.missingFacts])).toBe(expected);
      if (isCounterTrap === undefined) expect(result.code).toBe('trap-subtype-unknown');
    }
    const described = { ...top.link.effect, kind: 'playerDescribed', domain: 'spellTrap', activation: 'sendToGraveyard',
      effectKey: source.instanceId, revision: top.link.committedAt } as const;
    const manual = { ...board, chain: { ...board.chain, links: [{ ...board.chain.links[0],
      link: { ...board.chain.links[0].link, effect: described } }] } };
    if (isCounterTrap) {
      expect(query(manual, impermanence, known).kind).toBe('cannot');
      expect(respond(board, impermanence, known, target)).toMatchObject({ ok: false,
        diagnostic: { code: 'activation-condition-unmet' } });
    }
    if (isCounterTrap === undefined) {
      const set = { ...board.cards[2], owner: 'opponent', setTurn: board.turn - 1,
        identity: { kind: 'known', konamiId: impermanence.konamiId }, location: { ...placement,
          face: 'down', player: 'opponent', controller: 'opponent', occurrenceId: 'occurrence:set' } } as const;
      const withSet = { ...board, cards: board.cards.map(card => card.instanceId === set.instanceId ? set : card),
        identitySources: board.identitySources?.map(card => card.instanceId === set.instanceId
          ? { ...card, identity: set.identity, owner: set.owner } : card) };
      const result = query(withSet, impermanence, known, set);
      expect(result).toMatchObject({ kind: 'undecidable', code: 'trap-subtype-unknown', missingFacts: expect.arrayContaining([
        expect.objectContaining({ code: 'trap-subtype-unknown', path: ['chain', 'links', 0] })]) });
    }
  }
});

it('checks the source occurrence when Ogre responds and again when its destruction resolves', () => {
  const { activate, catalog } = scene();
  const first = activate();
  expect(query(first, ogre, catalog).kind).toBe('can');
  const second = valueOf(respond(first, ogre, catalog));
  const gone = valueOf(applyOperations(second, [move(second.cards[0], graveyard, 'destroy', 'effect')], {
    catalog, nodeId: 'node:departure' }));
  const passed = valueOf(applyNode(gone, { ...step(gone, 'node:pass', { kind: 'pass', window: gone.window! },
    { actor: 'opponent' }), versions: { rules: '1', evaluator: '6', definitions: [] } }, catalog));
  const link = second.chain!.links.at(-1)!.link;
  const resolve = step(passed, 'node:resolve', { kind: 'resolve', linkId: link.id, chainId: link.chainId }, { actor: 'opponent' });
  const before = passed.cards;
  const resolved = valueOf(applyNode(passed, { ...resolve, versions: { ...resolve.versions, definitions: [link.effect] },
    clauses: ogre.clauses.filter(row => row.phase === 'resolution').map((row, i) => ({ ...clause(row.key, 'resolution'),
      status: i ? 'skipped' : 'failed', code: 'source-left', reason: '発動元が場を離れました。' })) }, catalog));
  expect(resolved.cards).toEqual(before);
  const cost = scene([section('release', { ...send, selector: { side: 'actor', zones: ['monster'], relation: 'effectSource' },
    reason: 'release', cause: 'cost' }, { phase: 'activation' })]);
  const departed = cost.activate([clause('release', 'activation', move(cost.board.cards[0], graveyard, 'release', 'cost'))]);
  expect(query(departed, ogre, cost.catalog)).toMatchObject({ kind: 'cannot', code: 'response-source-invalid' });
  expect(respond(departed, ogre, cost.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'response-source-invalid' } });
});
