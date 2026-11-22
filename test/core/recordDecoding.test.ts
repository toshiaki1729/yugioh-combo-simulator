import { expect, expectTypeOf, it } from 'vitest';
import * as core from '../../src/core';
import type {
  Catalog, ClauseAction, Decoder, Diagnostic, GameState, RecordedOperation, Selector,
} from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';

it('returns a located diagnostic from every public decoder for a malformed JSON value', () => {
  for (const [name, decode] of Object.entries(core)) {
    if (!name.startsWith('decode') && name !== 'readArchive') continue;
    const result = (decode as Decoder<unknown>)(false, [name]);
    expect(result, name).toMatchObject({ ok: false, diagnostic: {
      code: expect.any(String), path: expect.arrayContaining([name]), reason: expect.stringContaining(name),
    } });
  }
});

const selector: Selector = {
  zones: ['hand', 'material'], side: 'either', attributes: { archetypes: ['example'] },
  konamiIds: [1], relation: 'itsMaterial', face: 'up',
};
const effect = {
  konamiId: 1, effectKey: 'example', revision: '1', printedLabel: null, domain: 'granted',
} as const;
const restriction = {
  key: 'example', action: 'summon', methods: ['special'], forbidden: selector,
  exceptAny: [selector], duration: 'endOfTurn', starts: 'fieldEntry',
} as const;
const actions: ClauseAction[] = [
  { kind: 'move', selector, cause: 'effect', reason: 'send', to: 'graveyard' },
  { kind: 'summon', selector, method: 'special' }, { kind: 'attach', selector },
  { kind: 'detach', selector }, { kind: 'reveal', selector }, { kind: 'draw', count: 2 },
  { kind: 'banishTop', count: 1 }, { kind: 'shuffle' }, { kind: 'declareName' },
  { kind: 'negateActivation' }, { kind: 'negateEffect' }, { kind: 'negateInstance', selector, duration: 'endOfTurn' },
  { kind: 'payLifePoints', amount: 5 }, { kind: 'restrict', restriction },
];

it('keeps unsupported source text and decodes all shared clause actions through the catalog entry point', () => {
  const clause = { key: 'manual', phase: 'resolution', evidenceId: 'e', choices: [], isMandatory: true } as const;
  const catalog: Catalog = { evidence: [], cards: [{
    konamiId: 1, name: 'example', attributes: {}, revision: '1', aliases: [], evidenceIds: [], effects: [{
      ...effect, timing: { phases: ['main1'], opportunity: 'open' }, usage: [], evidenceIds: [],
      conditions: [{ kind: 'all', conditions: [{ kind: 'present', selector, minimum: 1 },
        { kind: 'any', conditions: [{ kind: 'summoned', selector, methods: ['normal'] },
          { kind: 'respondsTo', operations: ['shuffle'] },
          { kind: 'unsupported', sourceText: 'example', evidenceId: 'e' }] }] }],
      clauses: [{ ...clause, capability: 'unsupported', sourceText: 'example' },
        ...actions.map(action => ({ ...clause, key: action.kind, capability: 'supported' as const, action }))],
    }],
  }] };
  expect(core.decodeCatalog(JSON.parse(JSON.stringify(catalog)))).toStrictEqual({ ok: true, value: catalog });
  const invalid = { ...catalog.cards[0].effects[0].clauses[0], sourceText: null };
  expect(core.decodeEffectClause(invalid, ['clause'])).toMatchObject({ ok: false, diagnostic: {
    code: 'invalid-string', path: ['clause', 'sourceText'],
  } });
});

it('decodes nested conditions without exhausting the call stack and diagnoses a cyclic input', () => {
  let input: unknown = { kind: 'present', selector, minimum: 'incorrect' };
  for (let i = 0; i < 2048; i++) input = { kind: 'any', conditions: [input] };
  const result = core.decodeCondition(input);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.diagnostic.code).toBe('invalid-integer');
    expect(result.diagnostic.path).toHaveLength(4097);
  }
  const cycle: { kind: string; conditions: unknown[] } = { kind: 'all', conditions: [] };
  cycle.conditions.push(cycle);
  expect(core.decodeCondition(cycle)).toMatchObject({
    ok: false, diagnostic: { code: 'cyclic-condition', path: ['conditions', 0] },
  });
});

it('validates evidence provenance, identifier namespaces, and discriminated fields', () => {
  const { capturedOn: _, ...withoutCapture } = mediusArchive.evidence[0] as
    typeof mediusArchive.evidence[number] & { capturedOn: string };
  const withRevision = { ...withoutCapture, sourceRevision: 'revision' };
  expect(core.decodeEvidence(withRevision)).toEqual({ ok: true, value: withRevision });
  expect(core.decodeEvidence(withoutCapture)).toMatchObject({ ok: false, diagnostic: { path: ['sourceRevision'] } });
  expect(core.decodeInstanceId('node:x').ok).toBe(false);
  expect(core.decodeInstanceId('instance:').ok).toBe(false);
  const card = { ...mediusArchive.openings[0].hand[0].card, displayName: 'example' };
  const hand = { ...card, location: { zone: 'hand', player: 'self' } };
  expect(core.decodeLandingCard(hand)).toMatchObject({ ok: false, diagnostic: { path: ['use'] } });
  expect(core.decodeLandingCard({ ...hand, use: 'reserved' }).ok).toBe(true);
  expect(core.decodeLandingCard({ ...card, use: 'reserved', location: { zone: 'side', player: 'self' } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'unexpected-field', path: ['use'] } });
  expect(core.decodeLifecyclePoint({ kind: 'procedure', opens: { id: 'window:x', kind: 'afterChain', chainId: 'chain:x' } }))
    .toMatchObject({ ok: false, diagnostic: { path: ['opens', 'kind'] } });
  expect(core.decodeRecordedOperation({ kind: 'constructor' })).toMatchObject({ ok: false, diagnostic: { path: ['kind'] } });
});

const order = { knownTop: ['instance:a'], knownBottom: [], unordered: ['instance:b'] } as const;
const card = { instanceId: 'instance:a', location: { zone: 'hand', player: 'self' } } as const;
const host = { instanceId: 'instance:b', occurrenceId: 'occurrence:b' } as const;
const destination = {
  zone: 'extraMonster', slot: 0, occurrenceId: 'occurrence:a', face: 'up',
  position: 'attack', controller: 'self',
} as const;
const active = { id: 'rule', definition: restriction, player: 'self', source: card, startsAt: 'node:a' } as const;
const usage = { kind: 'usage', subject: { player: 'opponent', policyKey: 'rule', scope: 'group', groupKey: 'g' },
  transition: 'confirm', effect, commitment: { linkId: 'link:a' } } as const;

it('decodes each recorded operation and excludes usage transitions from clause operations', () => {
  const operations: RecordedOperation[] = [
    { kind: 'move', card, to: card.location, reason: 'addToHand', cause: 'rule' },
    { kind: 'summon', card, to: destination, method: 'link', materials: [] }, { kind: 'attach', card, host },
    { kind: 'detach', material: 'instance:a', host, to: { zone: 'banished', player: 'self', face: 'down' } },
    { kind: 'reveal', card, toPlayer: 'opponent', observedInstanceId: 'instance:b' },
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:draw', candidates: ['instance:a'] }] },
    { kind: 'banishTop', player: 'self', face: 'down', results: [{ kind: 'specified', instanceId: 'instance:a' }] },
    { kind: 'shuffle', player: 'self', outcome: 'specified', order }, { kind: 'payLifePoints', player: 'opponent', amount: 1 },
    { kind: 'declareName', player: 'self', historyKey: 'name', konamiId: 2 }, { kind: 'negateActivation', linkId: 'link:a' },
    { kind: 'negateEffect', linkId: 'link:a' }, { kind: 'negateInstance', occurrence: host, duration: 'permanent' },
    { kind: 'applyRestriction', restriction: active }, { kind: 'expireRestriction', restrictionId: 'rule' }, usage,
  ];
  for (const operation of operations) {
    expect(core.decodeRecordedOperation(operation)).toStrictEqual({ ok: true, value: operation });
  }
  const applied = { status: 'applied', phase: 'activation', clauseKey: 'cost', choices: [], operations: [usage] };
  expect(core.decodeClauseOutcome(applied)).toMatchObject({ ok: false, diagnostic: { path: ['operations', 0, 'kind'] } });
  expect(core.decodeClauseOutcome({ ...applied, status: 'failed', operations: [], code: 'example' }))
    .toMatchObject({ ok: false, diagnostic: { path: ['reason'] } });
});

it('decodes a game state and diagnoses nested state corruption without replay', () => {
  const player = { registeredDeck: null, lifePoints: 8000, normalSummonsRemaining: 1, remainingDeckCount: null,
    deckKnowledgeByViewer: { self: order, opponent: order } };
  const state: GameState = {
    turn: 1, turnPlayer: 'self', phase: 'main1', players: { self: player, opponent: player },
    cards: [{ ...mediusArchive.openings[0].hand[0].card, location: card.location, knownTo: ['self'] }],
    reserved: [], chain: null, window: null, pendingTriggers: [{ source: card, effect }],
    usages: [{ subject: usage.subject, turn: 1, consumed: 0, reservations: [usage.commitment] }],
    declarations: [{ player: 'opponent', historyKey: 'example', turn: 1, konamiId: 2 }],
    restrictions: [active], negatedEffects: [{ occurrence: host, duration: 'whileOnField' }],
    assumptions: [], manualNodeIds: [],
  };
  expectTypeOf(core.decodeGameState).toMatchTypeOf<Decoder<GameState>>();
  expectTypeOf(core.decodeDiagnostic).toMatchTypeOf<Decoder<Diagnostic>>();
  expect(core.decodeGameState(state)).toStrictEqual({ ok: true, value: state });
  const changed = { ...player, deckKnowledgeByViewer: { self: { ...order, knownTop: [1] }, opponent: order } };
  expect(core.decodeGameState({ ...state, players: { self: changed, opponent: player } })).toMatchObject({
    ok: false, diagnostic: { code: 'invalid-identifier', path: ['players', 'self', 'deckKnowledgeByViewer', 'self', 'knownTop', 0] },
  });
});
