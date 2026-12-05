import { expect, it, vi } from 'vitest';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { createCardDb, type CardData } from '../../src/carddb';
import { applyNode, applyOperations, assumeDeckIdentity, checkActivationConditions,
  checkDeclarationSpelling, checkSelector, confirmHiddenSelection, decodeDeckRegistration,
  decodeDeckVersion, decodeGameState, decodeOpening, decodeRulesContext,
  getCopyLimit, getDeckCopyBudget, listDeckIdentityCandidates, projectLanding, queryDeckPresence,
  startOpening, type CardInstance, type ClauseOutcome, type EffectDefinition, type ExecutableNode,
  type GameState, type RulesContext, type Selector } from '../../src/core';
import * as deckPresence from '../../src/core/state/queryDeckPresence';
import { hasReachedCopyLimit } from '../../src/core/state/assumeDeckIdentity';
import { checkActionSelector } from '../../src/core/history/bindActions';
import { checkSelectedCard } from '../../src/core/history/selectedCard';
import { convertDeckDraft, createDeckDraft, deckMessages, getDeckRulesContext, setFormat,
  setCardCount, setRegistration, validateDeckDraft } from '../../src/deck';
import { BASELINE_BRANCH_ID, commitBareProcedure, createRouteBook, evaluateGoals, getBookRevision,
  openBookBranch, projectGoalKnowledge, readMoveDraft, recordBookLanding, saveRouteGoals,
  startMoveDraft, startRouteSession, type GoalAlternative } from '../../src/moves';
import { updateBookSession } from '../../src/moves/bookEditor';
import { prepareClauseWalk } from '../../src/moves/choicePrefix';
import type { EffectFrame } from '../../src/moves/effectCandidates';
import { judgeGoalConditions } from '../../src/moves/judgeGoalConditions';
import { createStepSequence } from '../../src/moves/routeSession';
import { enterRoute, valueOf } from '../core/helpers/branchRoute';
import { clause as outcome, step } from '../core/helpers/historyNodes';
import { register } from '../deck/fixtures';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, drive, reference, select, selectorChoice, withEffects } from '../moves/draftScene';
import { monster as monsterSlot } from '../moves/scene';
import { activation, directActivation, directNode, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, fieldSpellTrap, prepareCard, resolution } from './activationAuditScene';
import { replayAction } from './basicAuditScene';

const monster = (konamiId: number, name: string): CardData => ({ konamiId, name,
  kinds: ['monster'], monsterTypes: ['effect'], level: 4 });
const spell = (konamiId: number, name: string): CardData => ({ konamiId, name, kinds: ['spell'] });
const forbidden = spell(4844, '強欲な壺');
const limited = monster(9455, '増殖するＧ');
const semiLimited = monster(12950, '灰流うらら');
const harpy = monster(4068, 'ハーピィ・レディ');
const alias = monster(5239, 'ハーピィ・レディ・ＳＢ');
const ritualSoldier: CardData = { ...monster(4370, 'カオス・ソルジャー'), monsterTypes: ['ritual'] };
const normalSoldier: CardData = { ...monster(19092, 'カオス・ソルジャー'), monsterTypes: ['normal'] };
const umi = [spell(4340, '海'), spell(5387, '伝説の都 アトランティス'),
  spell(10279, '忘却の都 レミューリア'), spell(12970, '幻煌の都 パシフィス'),
  spell(15293, '深海の都 マガラニカ')];
const sourceCard = monster(90001, '発動元');
const cards = [forbidden, limited, semiLimited, harpy, alias, ritualSoldier, normalSoldier,
  ...umi, sourceCard];
const database = createCardDb({ version: 1, generatedAt: 'audit', cards });
const { getCard } = database;
const catalog = assembleCatalog(cards.map(card => card.konamiId), database,
  { cards: [], evidence: [] }).catalog;
const paper = setRegistration(setFormat(createDeckDraft('paper'), 'OCG'), 'partial');
const base = register(paper, 'main', sourceCard, 1);
const policy = getDeckRulesContext('OCG');
const declaredDeckCard = { side: 'actor', zones: ['deck'], relation: 'declaredName' } as const;
const declareUmi = clause('declaration', { kind: 'declareName' }, {
  choices: [{ kind: 'declareName', key: 'name' }],
});

function convert(draft = paper, context = policy) {
  const result = convertDeckDraft(draft, getCard, context);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.value;
}

function routeFor(draft = base, context = policy) {
  const deck = convert(draft, context);
  const { opening } = valueOf(startOpening(deck, { id: 'copies', method: 'sampled',
    random: () => 0 }));
  return valueOf(startRouteSession(deck, opening, catalog, getCard));
}

function routeForDeclaration(target: CardData, effect: EffectDefinition) {
  const version = { ...convert(register(base, 'main', target, 1)), mainTotal: 6 };
  const { opening } = valueOf(startOpening(version, { id: 'declaration', method: 'specified', hand: [
    { card: { kind: 'card', konamiId: sourceCard.konamiId }, use: 'available' },
    ...Array.from({ length: 4 }, () => ({ card: { kind: 'unregistered' }, use: 'available' }) as const),
  ] }));
  const source = opening.hand[0].card.instanceId;
  const route = withEffects(valueOf(startRouteSession(version, opening, catalog, getCard)), effect);
  return { source, route: prepareCard(route, source, fieldMonster(0)) };
}

function declareName(
  state: GameState, source: CardInstance['instanceId'], effect: EffectDefinition, konamiId: number,
) {
  return directActivation(state, source, effect, 'self', [{
    ...outcome('declaration', 'activation', { kind: 'declareName', player: 'self',
      historyKey: 'name', konamiId }),
    choices: [{ kind: 'declareName', choiceKey: 'name', konamiId }],
  }]);
}

function beginDirectResolution(route: ReturnType<typeof routeFor>, activation: ExecutableNode) {
  const activated = valueOf(applyNode(route.state, activation, route.catalog, 'commit'));
  const pass = directNode(activated, { kind: 'pass', window: activated.window! }, 'self');
  return valueOf(applyNode(activated, pass, route.catalog, 'commit'));
}

function resolveDeclaredName(state: GameState, effect: EffectDefinition, clause: ClauseOutcome,
  evaluator = '7'): ExecutableNode {
  const { id: linkId, chainId } = state.chain!.links[0].link;
  return { ...directNode(state, { kind: 'resolve', chainId, linkId }, 'self',
    { rules: '1', evaluator, definitions: [reference(effect)] }, 'node:direct-resolution'),
  clauses: [clause] };
}

function banishDeclaredDeckCard(state: GameState, effect: EffectDefinition, target: CardData,
  evaluator = '7') {
  const location = { zone: 'deck', player: 'self' } as const;
  const instanceId = state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === target.konamiId)!.instanceId;
  return resolveDeclaredName(state, effect, {
    ...outcome('banish', 'resolution', { kind: 'move', cause: 'effect', reason: 'banish',
      card: { instanceId, location }, to: { zone: 'banished', player: 'self', face: 'up' } }),
    choices: [{ kind: 'cards', choiceKey: 'found', cards: [instanceId], fromDeck: 'self' }],
  }, evaluator);
}

it('[B01.AppliedList] refuses the forbidden, limited and semi-limited audit decks and accepts the repaired drafts', () => {
  for (const [card, main, side, maximum] of [
    [forbidden, 1, 0, 0], [limited, 2, 1, 1], [semiLimited, 2, 1, 2],
  ] as const) {
    const draft = register(register(paper, 'main', card, main), 'side', card, side);
    const problem = { code: 'same-name-limit', konamiId: card.konamiId };
    expect(validateDeckDraft(draft, getCard)).toMatchObject([problem]);
    expect(convertDeckDraft(draft, getCard)).toMatchObject({ ok: false, problems: [problem] });
    expect(validateDeckDraft(draft, getCard)[0].reason)
      .toBe(`「${card.name}」は ${maximum} 枚までです（現在 ${main + side} 枚）。`);
    const legal = setCardCount(setCardCount(draft, 'side', card.konamiId, 0),
      'main', card.konamiId, maximum);
    expect(validateDeckDraft(legal, getCard)).toEqual([]);
    const version = convert(legal);
    expect(decodeDeckVersion(version)).toMatchObject({ ok: true });
    expect(decodeDeckVersion({ ...version, entries: { ...version.entries, main: [
      { konamiId: card.konamiId, copies: maximum + 1, certainty: 'exact' },
    ] } })).toMatchObject({ ok: false, diagnostic: { code: 'copy-limit-exceeded' } });
  }
  expect(deckMessages.problems['same-name-limit'](limited.name, 4))
    .toBe('「増殖するＧ」は 3 枚までです（現在 4 枚）。');
});

it('[B01.UnspecifiedList] pins the default dated OCG snapshot and identifies an unverified format', () => {
  const converted = convertDeckDraft(paper, getCard);
  if (!converted.ok) throw new Error(JSON.stringify(converted.problems));
  const deck = converted.value;
  expect(deck.context).toMatchObject({ format: 'OCG', effectiveDate: '2026-10-01',
    list: expect.stringMatching(/^yaml-yugi-ocg-[0-9a-f]{64}$/),
    listEvidence: { fetchedOn: '2026-11-28' },
    copyLimits: expect.arrayContaining([{ konamiId: limited.konamiId, maximum: 1 }]),
    ruleNameGroups: expect.arrayContaining([expect.objectContaining({ nameId: umi[0].konamiId })]),
  });
  expect(valueOf(decodeDeckVersion(JSON.parse(JSON.stringify(deck))))).toEqual(deck);
  const unspecified = { format: 'OCG', ruleNameGroups: policy.ruleNameGroups } as const;
  expect(convert(register(paper, 'main', forbidden, 1), unspecified).context.copyLimits).toBeUndefined();
  expect(deckMessages.copyLimitPolicy(unspecified)).toContain('適合は未確認です。');
  expect(validateDeckDraft(register(paper, 'main', forbidden, 1), getCard, unspecified)).toEqual([]);
  const md = getDeckRulesContext('MD');
  expect(md.copyLimits).toBeUndefined();
  expect(deckMessages.copyLimitPolicy(md)).toContain('マスターデュエルの禁止・制限への適合は未確認です。');
  expect(convertDeckDraft(register(setFormat(paper, 'MD'), 'main', limited, 2), getCard).ok).toBe(true);
  const shared = register(register(setFormat(paper, 'MD'), 'main', harpy, 2), 'main', alias, 2);
  expect(validateDeckDraft(shared, getCard)).toMatchObject([{ code: 'same-name-limit' }]);
});

it('round-trips each optional rules-context field through openings and boards', () => {
  const evidence = { source: 'https://example.test/list', fetchedOn: null,
    effectiveDate: null, officialSource: null };
  const cases: readonly [RulesContext, boolean][] = [
    [{ format: 'OCG' }, false], [{ format: 'OCG', listEvidence: evidence }, false],
    [{ format: 'OCG', copyLimits: policy.copyLimits }, true],
    [{ format: 'OCG', listEvidence: evidence, ruleNameGroups: policy.ruleNameGroups }, true],
  ];
  for (const [context, persists] of cases) {
    const { opening, state } = routeFor(base, context);
    const expected = persists ? context : undefined;
    expect(opening.rulesContext).toEqual(expected);
    expect(valueOf(decodeOpening(JSON.parse(JSON.stringify(opening)))).rulesContext).toEqual(expected);
    expect(state.rulesContext).toEqual(expected);
    expect(valueOf(decodeGameState(JSON.parse(JSON.stringify(state)))).rulesContext).toEqual(expected);
    if (!persists) {
      expect(opening).not.toHaveProperty('rulesContext');
      expect(state).not.toHaveProperty('rulesContext');
    }
  }
  const group = policy.ruleNameGroups![0];
  const alias = group.aliases[0];
  for (const invalid of [
    { ruleNameGroups: [group, group] },
    { ruleNameGroups: [{ ...group, aliases: [alias, alias] }] },
    { ruleNameGroups: [{ ...group, nameId: 0 }] },
    { ruleNameGroups: [{ ...group, name: 1 }] },
    { ruleNameGroups: [{ ...group, samePrintedName: 'true' }] },
    { ruleNameGroups: [{ ...group, aliases: [{ ...alias, konamiId: 0 }] }] },
    { ruleNameGroups: [{ ...group, aliases: [{ ...alias, retainsPrintedName: 'false' }] }] },
    { ruleNameGroups: [{ ...group, aliases: [{ ...alias, passage: 1 }] }] },
    { ruleNameGroups: [{ ...group, aliases: [{ ...alias, source: 1 }] }] },
    { listEvidence: { ...evidence, source: 1 } },
    { listEvidence: { ...evidence, fetchedOn: 1 } },
    { listEvidence: { ...evidence, effectiveDate: 1 } },
    { listEvidence: { ...evidence, officialSource: 1 } },
  ]) expect(decodeRulesContext({ format: 'OCG', ...invalid }).ok).toBe(false);
  const older = { registration: 'full', entries: {
    main: [{ konamiId: limited.konamiId, copies: 4 }], extra: [], side: [],
  } };
  expect(valueOf(decodeDeckRegistration(older))).toEqual(older);
});

it('uses the smallest pinned cap in a rule-name group and permits names that are retained', () => {
  const ids = [umi[0].konamiId, umi[1].konamiId, umi[2].konamiId];
  const group = { nameId: ids[0], name: umi[0].name, aliases: [
    { konamiId: ids[1], retainsPrintedName: false, passage: umi[0].name, source: 'evidence' },
    { konamiId: ids[2], retainsPrintedName: true, passage: umi[0].name, source: 'evidence' },
  ] };
  const context: RulesContext = { format: 'OCG', ruleNameGroups: [group],
    copyLimits: [{ konamiId: ids[0], maximum: 2 }, { konamiId: ids[1], maximum: 1 }] };
  for (const id of ids) expect(getCopyLimit(context, id)).toBe(1);
  expect(getCopyLimit(context, limited.konamiId)).toBe(3);
  const { state } = routeFor(base, context);
  const declare = (konamiId: number) => applyOperations(state, [
    { kind: 'declareName', player: 'self', historyKey: 'name', konamiId },
  ], { catalog, nodeId: 'node:retained-name', actor: 'self', phase: 'activation' });
  expect(declare(ids[1])).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'declaration-name-replaced', reason: 'ルール上の名前「海」を宣言してください。' } });
  expect(valueOf(declare(ids[2])).declarations[0]?.konamiId).toBe(ids[2]);
  const target = { instanceId: 'instance:rule-name-example',
    location: { zone: 'deck', player: 'self' }, identity: { kind: 'known', konamiId: ids[0] } } as const;
  expect(checkSelector(state, declaredDeckCard, target, catalog, 'self', undefined, ids[2]))
    .toMatchObject({ diagnostic: { code: 'selector-mismatch' } });
  const samePrinted = { ...state, rulesContext: { ...context,
    ruleNameGroups: [{ ...group, samePrintedName: true }] } };
  expect(checkDeclarationSpelling(samePrinted, ids[1], '7')).toBeUndefined();
});

it('distinguishes registered and known copies when calculating a historical copy budget', () => {
  const route = routeFor(register(base, 'side', limited, 1));
  const state = { ...route.state, cards: route.state.cards.filter(card =>
    card.identity.kind !== 'known' || card.identity.konamiId !== limited.konamiId) };
  expect(getDeckCopyBudget(state, limited.konamiId, catalog)).toBe(0);
  expect(hasReachedCopyLimit(state, limited.konamiId, catalog)).toBe(true);
  expect(getDeckCopyBudget(state, limited.konamiId, catalog, '6')).toBe(2);
  expect(getDeckCopyBudget(state, limited.konamiId, catalog, '6', false)).toBe(3);
  expect(getDeckCopyBudget(state, limited.konamiId, catalog, '7', false)).toBe(0);
  expect(projectGoalKnowledge(state, route.opening, catalog, 'self', '6').anonymousLimits[limited.konamiId])
    .toBe(3);
  expect(listDeckIdentityCandidates(state, limited.konamiId, catalog)).toEqual([]);
  expect(listDeckIdentityCandidates(state, limited.konamiId, catalog, '6').length).toBeGreaterThan(0);
  expect(queryDeckPresence(state, limited.konamiId, catalog)).toEqual({ presence: 'absent' });
  const opponent = { ...state, players: { ...state.players,
    opponent: { ...state.players.opponent, remainingDeckCount: 1 },
  }, cards: [...state.cards, { instanceId: 'instance:unknown-opponent',
    identity: { kind: 'anonymous', attributes: {} }, owner: 'opponent',
    location: { zone: 'deck', player: 'opponent' }, knownTo: [],
  } as const] };
  expect(queryDeckPresence(opponent, limited.konamiId, catalog, 'opponent', 'self'))
    .toMatchObject({ presence: 'undetermined' });
  const { opening } = route;
  const originals = [...opening.hand.map(({ card }) => card), ...opening.remaining.main,
    ...opening.remaining.side];
  const overLimit = { ...route.state, identitySources: [...originals,
    { ...opening.remaining.side[0], instanceId: 'instance:assumed-extra-copy' as const }] };
  expect(getDeckCopyBudget(overLimit, limited.konamiId, catalog, '6')).toBe(1);
  expect(getDeckCopyBudget(overLimit, limited.konamiId, catalog, '7')).toBe(0);
});

it('distinguishes confirmed, exhausted and possible deck names under the pinned copy budget', () => {
  for (const [target, spent, remaining] of [
    [limited, register(base, 'side', limited, 1), base],
    [alias, register(base, 'side', harpy, 3), register(base, 'side', harpy, 2)],
  ] as const) {
    const query = (draft: typeof base, evaluator: string) => {
      const { state } = valueOf(startOpening(convert(draft), {
        id: 'presence', method: 'sampled', random: size => size - 1,
      }));
      return queryDeckPresence(state, target.konamiId, catalog,
        'self', 'self', undefined, [], evaluator);
    };
    expect(query(spent, '7')).toEqual({ presence: 'absent' });
    for (const [draft, evaluator] of [[remaining, '7'], [spent, '6']] as const) {
      expect(query(draft, evaluator)).toMatchObject({ presence: 'undetermined',
        status: '情報不足', diagnostic: { code: 'deck-presence-unknown' } });
    }
    const confirmed = register(remaining, 'main', target, 1);
    expect(query(confirmed, '7')).toEqual({ presence: 'present' });
    expect(query(confirmed, '6')).toEqual({ presence: 'present' });
  }
  const route = routeFor(register(base, 'side', limited, 1));
  const sideCopy = route.opening.remaining.side[0].instanceId;
  const confirmCopy = (evaluator: string) =>
    confirmHiddenSelection(route.state, [{ zone: 'deck', player: 'self' }], [sideCopy],
      catalog, 'self', evaluator);
  expect(confirmCopy('7')).toMatchObject({ ok: false, diagnostic: { code: 'deck-card-absent' } });
  expect(confirmCopy('6')).toMatchObject({ ok: false, diagnostic: { code: 'instance-not-in-origin' } });
});

it('forwards the evaluator when an uncertain recorded deck choice queries name presence', () => {
  const { route } = routeForDeclaration(umi[0], definition([]));
  const target = route.state.cards.find(card => card.location.zone === 'deck')!;
  const other = route.state.cards.find(card => card.location.zone === 'hand')!;
  const candidates = [target.instanceId, other.instanceId];
  const state = { ...route.state, cards: route.state.cards.map(card => candidates.includes(card.instanceId)
    ? { ...card, possibleInstances: { actual: [card.instanceId], self: candidates, opponent: candidates } }
    : card) };
  const call = vi.spyOn(deckPresence, 'queryDeckPresence');
  try {
    expect(confirmHiddenSelection(state, [{ zone: 'deck', player: 'self' }], [target.instanceId],
      route.catalog, 'self', '6')).toMatchObject({ ok: false, diagnostic: { code: 'deck-presence-unknown' } });
    expect(call).toHaveBeenCalledWith(state, umi[0].konamiId, route.catalog, 'self', 'self',
      undefined, [], '6');
  } finally {
    call.mockRestore();
  }
});

it('uses the pinned copy budget for a deck-presence activation condition', () => {
  const effect = definition([], { conditions: [{
    kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['deck'], konamiIds: [limited.konamiId] },
  }] });
  const sideOnly = withEffects(routeFor(register(base, 'side', limited, 1)), effect);
  const source = sideOnly.opening.hand[0].card.instanceId;
  const route = prepareCard(sideOnly, source, fieldMonster(0));
  const node = directActivation(route.state, source, effect);
  const before = structuredClone(route.state);
  for (const mode of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, node, route.catalog, mode)).toMatchObject({
      ok: false, diagnostic: { code: 'activation-condition-unmet' },
      judgment: { status: '条件を満たさない' },
    });
    expect(route.state).toEqual(before);
  }
  const legacy = { ...node, versions: { ...node.versions, evaluator: '6' } };
  expect(applyNode(route.state, legacy, route.catalog, 'replay')).toMatchObject({
    ok: true, judgment: { status: '情報不足', finding: { code: 'deck-presence-unknown' } },
  });
  expect(route.state).toEqual(before);
  expectDraftRefusal(route, inspectAction(route, { ...activation, source }).draft,
    'activation-condition-unmet');

  const main = routeForDeclaration(limited, effect);
  expect(applyNode(main.route.state, directActivation(main.route.state, main.source, effect),
    main.route.catalog, 'commit')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const draft = inspectAction(main.route, { ...activation, source: main.source }).draft;
  expect(confirm(main.route, draft).nodes.at(-1)?.historical.judgment.status).toBe('合法');
});

it('[B01.RuleNames] [P16.CopyLimit] counts the Harpie rule name across Main and Side during registration and decoding', () => {
  for (const [first, second] of [[harpy, alias], [alias, harpy]]) {
    const main = register(paper, 'main', first, 2);
    const legal = convert(register(main, 'side', second, 1));
    const excess = register(main, 'side', second, 2);
    expect(validateDeckDraft(excess, getCard)).toMatchObject([{ code: 'same-name-limit' }]);
    expect(convertDeckDraft(excess, getCard).ok).toBe(false);
    expect(decodeDeckVersion({ ...legal, entries: { ...legal.entries,
      side: [{ konamiId: second.konamiId, copies: 2, certainty: 'exact' }] } })).toMatchObject({
      ok: false, diagnostic: { code: 'copy-limit-exceeded', path: ['entries', 'side', 0, 'copies'] },
    });
  }
});

it('shares counts and declarations for normal and ritual cards with the same printed name', () => {
  const draft = register(register(base, 'side', ritualSoldier, 2), 'side', normalSoldier, 1);
  const route = routeFor(draft);
  expect(getDeckCopyBudget(route.state, normalSoldier.konamiId, route.catalog, '6')).toBe(0);
  const overflow = register(draft, 'side', normalSoldier, 2);
  expect(validateDeckDraft(overflow, getCard)).toMatchObject([{ code: 'same-name-limit' }]);
  expect(decodeDeckVersion({ ...route.deck, entries: { ...route.deck.entries,
    side: overflow.entries.side.map(row => ({ ...row, certainty: 'exact' })) } })).toMatchObject({
    ok: false, diagnostic: { code: 'copy-limit-exceeded' },
  });
  const selector: Selector = { relation: 'declaredName', zones: ['side'], side: 'actor' };
  for (const name of [ritualSoldier, normalSoldier]) {
    for (const card of route.state.cards.filter(card => card.location.zone === 'side')) {
      expect(checkSelector(route.state, selector, card, route.catalog, 'self', undefined,
        name.konamiId)).toBeUndefined();
      expect(checkSelector(route.state, selector, card, route.catalog, 'self', undefined,
        umi[0].konamiId)).toMatchObject({ diagnostic: { code: 'selector-mismatch' } });
    }
  }
  const effect = definition([clause('name', { kind: 'declareName' }, {
    choices: [{ kind: 'declareName', key: 'name', distinctWithin: 'audit' }],
  })]);
  const source = route.opening.hand[0].card.instanceId;
  const ready = prepareCard(withEffects(route, effect), source, fieldMonster(0));
  ready.state.declarations = [{ player: 'self', turn: ready.state.turn,
    historyKey: 'audit', konamiId: ritualSoldier.konamiId }];
  const repeated = inspectAction(ready, { ...activation, source }, q => q.kind === 'declareName'
    ? { kind: 'name', konamiId: normalSoldier.konamiId } : undefined);
  expectDraftRefusal(ready, repeated.draft, 'declaration-repeated');
  expectDirectRefusal(ready, directActivation(ready.state, source, effect, 'self', [{
    ...outcome('name', 'activation', { kind: 'declareName', player: 'self', historyKey: 'audit',
      konamiId: normalSoldier.konamiId }),
    choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: normalSoldier.konamiId }],
  }]), 'declaration-repeated');
  const replaced = { ...ready, state: { ...ready.state, declarations: [
    { ...ready.state.declarations[0], konamiId: umi[1].konamiId },
  ] } };
  expectDirectRefusal(replaced, directActivation(replaced.state, source, effect, 'self', [{
    ...outcome('name', 'activation', { kind: 'declareName', player: 'self', historyKey: 'audit',
      konamiId: umi[0].konamiId }),
    choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: umi[0].konamiId }],
  }]), 'declaration-repeated');
});

it('[B01.HiddenCopies] refuses an assumption after the Side Deck spends the last limited or shared copy', () => {
  for (const [draft, target] of [[register(base, 'side', limited, 1), limited],
    [register(register(base, 'side', harpy, 1), 'side', alias, 2), alias]] as const) {
    const search = { side: 'actor', zones: ['deck'], konamiIds: [target.konamiId] } as const;
    const effect = definition([clause('search', { kind: 'move', selector: search, reason: 'addToHand',
      cause: 'effect', to: 'hand' }, { phase: 'resolution', choices: [selectorChoice('found', search)] })]);
    let route = withEffects(routeFor(draft), effect);
    const source = route.opening.hand[0].card.instanceId;
    route = prepareCard(route, source, fieldMonster(0));
    const slot = route.state.cards.find(card => card.location.zone === 'deck')!;
    const before = structuredClone(route.state);
    const node = step(route.state, 'node:assume', { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:assume' } }, {
      premises: [{ kind: 'assumeDeckIdentity', instanceId: slot.instanceId,
        konamiId: target.konamiId, cardName: target.name, assumptions: [], evidenceIds: [] }],
      clauses: [outcome('assume', 'procedure')],
    });
    expectDirectRefusal(route, node, 'deck-identity-invalid');
    const premise = node.premises[0];
    if (premise.kind !== 'assumeDeckIdentity') throw Error('Expected a deck identity premise');
    expect(assumeDeckIdentity(route.state, premise, route.catalog)).toBeUndefined();
    const legacy = { ...node, versions: { ...node.versions, evaluator: '6' } };
    expect(applyNode(route.state, legacy, route.catalog, 'replay').ok).toBe(true);
    expect(route.state).toEqual(before);
    expect(valueOf(decodeGameState(JSON.parse(JSON.stringify(route.state)))).rulesContext).toEqual(policy);
    const active = confirm(route, inspectAction(route, { ...activation, source }).draft);
    const draftSearch = inspectAction(active, resolution, q => q.kind === 'cards'
      ? { kind: 'name', konamiId: target.konamiId } : undefined);
    expectDraftRefusal(active, draftSearch.draft, 'deck-card-absent');
  }
});

it('[B01.GoalCopies] rules out the T55 limited and shared-copy goals after two unknown draws', () => {
  const draft = register(register(base, 'side', limited, 1), 'side', harpy, 2);
  const effect = definition([clause('draw', { kind: 'draw', count: 2 }, { phase: 'resolution' })]);
  let route = withEffects(routeFor(draft), effect);
  const source = route.opening.hand[0].card.instanceId;
  route = prepareCard(route, source, fieldMonster(0));
  const active = confirm(route, inspectAction(route, { ...activation, source }).draft);
  const drawn = confirm(active, inspectAction(active, resolution, q =>
    q.kind === 'drawMode' ? select('unknown') : undefined).draft);
  expect(replayAction(active, drawn)).toEqual(drawn.state);
  const knowledge = projectGoalKnowledge(drawn.state, drawn.opening, drawn.catalog, 'self');
  expect(knowledge.anonymousLimits).toMatchObject({ [limited.konamiId]: 0,
    [harpy.konamiId]: 1, [alias.konamiId]: 1 });
  const noDefinitions = projectGoalKnowledge(drawn.state, drawn.opening,
    { ...drawn.catalog, cards: [] }, 'self');
  expect(noDefinitions.anonymousLimits).toMatchObject({ [limited.konamiId]: 0,
    [harpy.konamiId]: 1, [alias.konamiId]: 1 });
  const alt = (card: CardData, count = 1) =>
    ({ konamiId: card.konamiId, cardName: card.name, zone: 'hand' as const, count });
  const condition = (...alternatives: GoalAlternative[]) => ({ alternatives });
  const { route: baseline } = enterRoute();
  const landing = projectLanding({ ...baseline, state: drawn.state }, baseline.branch, drawn.catalog);
  const evaluate = (facts: typeof knowledge) => evaluateGoals({ revision: 'one', tiers: [
    { name: 'limited', conditions: [condition(alt(limited))] },
    { name: 'two limited', conditions: [condition(alt(limited, 2))] },
    { name: 'shared', conditions: [condition(alt(harpy)), condition(alt(alias))] },
    { name: 'either', conditions: [condition(alt(harpy), alt(alias))] },
  ] }, { ...landing, knowledge: facts });
  expect(evaluate(knowledge).tiers.map(tier => tier.status))
    .toEqual(['unreached', 'unreached', 'unreached', 'undecidable']);
  const legacy = projectGoalKnowledge(drawn.state, drawn.opening, drawn.catalog, 'self', '6');
  expect(legacy).not.toHaveProperty('copyGroupIds');
  expect(evaluate(legacy).tiers.slice(0, 3).map(tier => tier.status))
    .toEqual(['undecidable', 'undecidable', 'undecidable']);
  expect(judgeGoalConditions(knowledge, [
    condition({ ...alt(alias), zone: 'graveyard' }, alt(harpy)),
  ])).toBe('undecidable');
  const saved = { ...knowledge, anonymousLimits: { [harpy.konamiId]: 1 } };
  expect(judgeGoalConditions(saved, [condition(alt(alias, 2))])).toBe('unreached');
});

it('uses the original evaluator for a choice fork with a shared standalone assumption', () => {
  const effect = definition([clause('options', { kind: 'choose' }, {
    choices: [{ kind: 'option', key: 'option', optionKeys: ['first', 'second'] }],
  })]);
  const session = withEffects(routeFor(register(base, 'side', limited, 1)), effect);
  const source = session.state.cards[0];
  const instanceId = session.opening.remaining.main[0].instanceId;
  const premise = { kind: 'assumeDeckIdentity', instanceId, konamiId: limited.konamiId,
    cardName: limited.name, assumptions: [], evidenceIds: [] } as const;
  const choice = { kind: 'option', choiceKey: 'option', optionKey: 'first' } as const;
  const original = { ...outcome('options', 'activation'), choices: [choice] };
  const node = directActivation(session.state, source.instanceId, effect, 'self', [original]);
  const prepare = (evaluator: string) => {
    const versions = { ...node.versions, evaluator };
    const frame: EffectFrame = { session, state: session.state, source, effect, actor: 'self',
      phase: 'activation', step: createStepSequence(20n).nextStep(session.state),
      identityPremises: [], selectedInstances: new Set(), choices: [], preceding: [], operations: [],
      legend: {}, manual: {}, activation: [], choiceFork: { cardName: sourceCard.name,
        branch: { id: BASELINE_BRANCH_ID, revision: '1' }, clause: original, choice,
        record: { executable: { ...node, versions, premises: [premise] },
          historical: { nodeId: node.id, versions, summary: sourceCard.name, labels: [],
            judgment: { origin: 'recomputed', scope: 'clause', status: '合法', evidenceIds: [],
              finding: { code: 'binding-complete', reason: sourceCard.name, path: ['clauses'] } } } },
      },
    };
    return { frame, result: prepareClauseWalk(frame).next() };
  };
  const legacy = prepare('6');
  expect(legacy.result.done).toBe(true);
  expect(legacy.frame.identityPremises).toEqual([premise]);
  expect(prepare('7').result).toMatchObject({
    done: false, value: { code: 'draft-answer-invalid' },
  });
  expect(session.state.assumptions).toEqual([]);
});

it('records an unreached hand goal at a landing when the Side Deck uses the only allowed copy', () => {
  const effect = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
  const initial = withEffects(routeFor(register(base, 'side', limited, 1)), effect);
  initial.catalog.cards = initial.catalog.cards.map(card => card.konamiId === sourceCard.konamiId
    ? { ...card, attributes: { ...card.attributes, hasCompleteMonsterTypes: true } } : card);
  initial.catalog.evidence = [{ id: 'evidence', kind: 'cardText',
    url: 'https://example.test/landing', context: { format: 'OCG' }, sourceRevision: 'test',
    premises: [], derivedFrom: [], isUnconfirmed: false }];
  const source = initial.opening.hand[0].card.instanceId;
  const route = valueOf(commitBareProcedure(initial, { kind: 'normal',
    card: source, destination: monsterSlot(0), materials: [] }));
  const active = confirm(route, inspectAction(route, { ...activation, source }).draft);
  const drawn = confirm(active, inspectAction(active, resolution, question =>
    question.kind === 'drawMode' ? select('unknown') : undefined).draft);
  const book = valueOf(createRouteBook(drawn.deck, drawn.opening, drawn.catalog));
  const withGoals = valueOf(saveRouteGoals(book, [{ name: '目標', conditions: [{
    alternatives: [{ konamiId: limited.konamiId, cardName: limited.name, zone: 'hand', count: 1 }],
  }] }]));
  const editor = valueOf(openBookBranch(withGoals, BASELINE_BRANCH_ID, drawn.catalog, getCard));
  const current = valueOf(recordBookLanding(updateBookSession(editor, drawn)));
  expect(valueOf(getBookRevision(current.book, current.ref)).landingFacts?.evaluation?.tiers)
    .toMatchObject([{ status: 'unreached' }]);

  const tip = drawn.nodes.at(-1)!;
  const legacy = { ...drawn, nodes: [...drawn.nodes.slice(0, -1), {
    ...tip, executable: { ...tip.executable, versions: { ...tip.executable.versions, evaluator: '6' } },
  }] };
  const previous = valueOf(recordBookLanding(updateBookSession(editor, legacy)));
  expect(valueOf(getBookRevision(previous.book, previous.ref)).landingFacts?.evaluation?.tiers)
    .toMatchObject([{ status: 'undecidable' }]);
});

it('checks the pinned copy cap for assumptions attached to either a choice or an operation', () => {
  const selector = { side: 'actor', zones: ['deck'], konamiIds: [limited.konamiId] } as const;
  const choose = definition([clause('choose', { kind: 'choose' }, {
    choices: [selectorChoice('copy', selector)],
  })]);
  const move = definition([clause('add', { kind: 'move', selector, to: 'hand',
    reason: 'addToHand', cause: 'effect' })]);
  for (const [draft, evaluator, allowed] of [
    [base, '7', true], [register(base, 'side', limited, 1), '7', false],
    [register(base, 'side', limited, 1), '6', true],
  ] as const) {
    for (const effect of [choose, move]) {
      const initial = withEffects(routeFor(draft), effect);
      const source = initial.opening.hand[0].card.instanceId;
      const route = prepareCard(initial, source, fieldMonster(0));
      const instanceId = route.opening.remaining.main[0].instanceId;
      const clause = effect === choose
        ? { ...outcome('choose', 'activation'), choices: [
          { kind: 'cards', choiceKey: 'copy', cards: [instanceId], fromDeck: 'self' },
        ] } as const
        : outcome('add', 'activation', { kind: 'move', cause: 'effect', reason: 'addToHand',
          card: { instanceId, location: { zone: 'deck', player: 'self' } },
          to: { zone: 'hand', player: 'self' } });
      const node = directActivation(route.state, source, effect, 'self', [clause]);
      const result = applyNode(route.state, { ...node, versions: { ...node.versions, evaluator },
        premises: [{ kind: 'assumeDeckIdentity', instanceId, konamiId: limited.konamiId,
          cardName: limited.name, evidenceIds: [], assumptions: [],
          selection: effect === choose ? { clauseKey: 'choose', choiceKey: 'copy' }
            : { clauseKey: 'add' } }],
      }, route.catalog, 'replay');
      if (allowed) expect(result).toMatchObject({ ok: true });
      else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
    }
  }
});

it('[B01.Declaration] [P16] [X01.RuleName] [V83.declarationRules.checkDeclarationSpelling.wrapper.S7f659a9232f961b5] [V83.declarationRules.checkDeclarationSpelling.failOperation.Sdaf745700093c5b9] [V83.declarationRules.checkDeclaredName.expression.Se5593959f5c52823] [V83.clauseDraft.readChoice.expression.S0d9ee19c0031d404] declares 海 and selects every rule-name match in the composer and reducer', () => {
  const effect = definition([
    declareUmi,
    clause('banish', { kind: 'move', selector: declaredDeckCard, reason: 'banish', cause: 'effect',
      to: 'banished' }, { phase: 'resolution', choices: [selectorChoice('found', declaredDeckCard)] }),
  ]);
  for (const target of umi) {
    const { source, route } = routeForDeclaration(target, effect);
    const declare = (konamiId: number) => inspectAction(route, { ...activation, source },
      q => q.kind === 'declareName' ? { kind: 'name', konamiId } : undefined);
    const direct = (konamiId: number) => declareName(route.state, source, effect, konamiId);
    if (target !== umi[0]) {
      expectDraftRefusal(route, declare(target.konamiId).draft, 'declaration-name-replaced');
      const before = structuredClone(route.state);
      expect(applyNode(route.state, direct(target.konamiId), route.catalog, 'commit'))
        .toMatchObject({ ok: false, diagnostic: {
          code: 'declaration-name-replaced', path: ['clauses', 0, 'choices'],
        } });
      expect(route.state).toEqual(before);
    }
    const action = declare(umi[0].konamiId);
    expect(action.questions.find(q => q.kind === 'declareName')?.candidates.filter(c =>
      umi.slice(1).some(card => c.konamiId === card.konamiId))).toEqual([]);
    expect(applyNode(route.state, direct(umi[0].konamiId), route.catalog, 'commit'))
      .toMatchObject({ ok: true, judgment: { status: '合法' } });
    const pending = beginDirectResolution(route, direct(umi[0].konamiId));
    const targetId = pending.cards.find(card => card.location.zone === 'deck'
      && card.identity.kind === 'known' && card.identity.konamiId === target.konamiId)!.instanceId;
    const directResolution = banishDeclaredDeckCard(pending, effect, target);
    const applied = applyNode(pending, directResolution, route.catalog, 'commit');
    expect(applied).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(valueOf(applied).cards.find(card => card.instanceId === targetId)?.location)
      .toEqual({ zone: 'banished', player: 'self', face: 'up' });
    const active = confirm(route, action.draft);
    expect(active.nodes.at(-1)?.historical.judgment.status).toBe('合法');
    const resolved = confirm(active, inspectAction(active, resolution, q =>
      q.kind === 'searchName' ? { kind: 'name', konamiId: target.konamiId }
        : q.kind === 'cards' ? select(targetId) : q.kind === 'face' ? select('up') : undefined).draft);
    expect(resolved.state.cards.find(card => card.instanceId === targetId)?.location.zone).toBe('banished');
    expect(replayAction(active, resolved)).toEqual(resolved.state);
  }
});

it('intersects a declared rule name with the explicit CIDs of a deck selection', () => {
  for (const [target, allowed, evaluator, shouldResolve] of [
    [umi[0], umi[0], '7', true], [umi[1], umi[0], '7', false], [umi[0], umi[1], '6', false],
  ] as const) {
    const selector = { ...declaredDeckCard, konamiIds: [allowed.konamiId] };
    const effect = definition([declareUmi, clause('banish', { kind: 'move', selector, to: 'banished',
      reason: 'banish', cause: 'effect' }, {
      phase: 'resolution', choices: [selectorChoice('found', selector)],
    })]);
    const { source, route } = routeForDeclaration(target, effect);
    const pending = beginDirectResolution(route, declareName(route.state, source, effect, umi[0].konamiId));
    const before = structuredClone(pending);
    const record = banishDeclaredDeckCard(pending, effect, target, evaluator);
    const result = applyNode(pending, record, route.catalog, evaluator === '7' ? 'commit' : 'replay');
    if (shouldResolve) {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
    }
    expect(pending).toEqual(before);
  }
});

it('filters declared-name search results and rejects a replaced name in the draft', () => {
  const effect = definition([{ ...declareUmi, choices: [
    ...declareUmi.choices, { kind: 'option', key: 'later', optionKeys: ['first', 'second'],
      optionLabels: { first: '一方', second: '他方' } },
  ] }]);
  const { source, route } = routeForDeclaration(umi[1], effect);
  const request = startMoveDraft({ ...activation, source });
  const search = () => [umi[0], umi[1]];
  const legal = drive(route, request, question => {
    if (question.kind === 'declareName') return { kind: 'name', konamiId: umi[0].konamiId };
    if (question.kind === 'option') return select(question.candidates[0].id);
  }, search);
  const prompt = legal.questions.find(question => question.kind === 'declareName')!;
  expect(prompt.search?.('海').map(candidate => candidate.konamiId)).toEqual([umi[0].konamiId]);
  const pick = legal.questions.find(question => question.kind === 'effect')!;
  const illegal = { ...request, answers: [select(pick.candidates[0].id),
    { kind: 'name', konamiId: umi[1].konamiId } as const] };
  expect(readMoveDraft(route, illegal, search)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'declaration-name-replaced', path: ['konamiId'] } });
});

it('replays a recorded deck choice under the evaluator pinned to that choice', () => {
  const effect = definition([declareUmi, clause('banish', { kind: 'move', selector: declaredDeckCard,
    to: 'banished', reason: 'banish', cause: 'effect' }, {
    phase: 'resolution', choices: [selectorChoice('found', declaredDeckCard)],
  })]);
  const { source, route } = routeForDeclaration(umi[1], effect);
  const pending = beginDirectResolution(route, declareName(route.state, source, effect, umi[0].konamiId));
  const before = structuredClone(pending);
  const current = banishDeclaredDeckCard(pending, effect, umi[1]);
  expect(applyNode(pending, current, route.catalog, 'replay'))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  const legacy = { ...current, versions: { ...current.versions, evaluator: '6' } };
  expect(applyNode(pending, legacy, route.catalog, 'replay')).toMatchObject({
    ok: false, diagnostic: { code: 'selector-mismatch', path: ['clauses', 0, 'choices', 0, 'cards', 0] },
  });
  expect(pending).toEqual(before);
});

it('uses the recorded evaluator for a declared-name activation condition outside the deck', () => {
  const effect = definition([], { conditions: [{
    kind: 'present', minimum: 1, selector: { ...declaredDeckCard, zones: ['graveyard'] },
  }] });
  const { source, route } = routeForDeclaration(umi[1], effect);
  const atlantis = route.state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === umi[1].konamiId)!;
  const ready = prepareCard(route, atlantis.instanceId, { zone: 'graveyard', player: 'self' });
  const activated = ready.state.cards.find(card => card.instanceId === source)!;
  const check = (evaluator: string) => checkActivationConditions(ready.state, ready.catalog, effect,
    'self', activated, null, { declaredName: umi[0].konamiId, evaluator });
  expect(check('6')).toMatchObject({ kind: 'disproved', finding: { code: 'activation-condition-unmet' } });
  expect(check('7')).toEqual({ kind: 'satisfied' });
});

it('enforces declaration spelling at the operation entry point only from evaluator 7', () => {
  const { state } = routeFor();
  const before = structuredClone(state);
  const declare = (konamiId: number, evaluator: string) => applyOperations(state, [
    { kind: 'declareName', player: 'self', historyKey: 'name', konamiId },
  ], { catalog, nodeId: 'node:operation-declaration', actor: 'self', phase: 'activation', evaluator });
  expect(declare(umi[1].konamiId, '7')).toMatchObject({
    ok: false, diagnostic: { code: 'declaration-name-replaced' },
  });
  expect(state).toEqual(before);
  for (const [card, evaluator] of [[umi[1], '6'], [umi[0], '7']] as const) {
    expect(valueOf(declare(card.konamiId, evaluator)).declarations).toEqual([
      { player: 'self', historyKey: 'name', konamiId: card.konamiId, turn: state.turn },
    ]);
    expect(state).toEqual(before);
  }
});

it('applies rule names to revealed operands only at evaluator 7 and refuses an unrelated name', () => {
  const effect = definition([declareUmi, clause('show', { kind: 'reveal',
    selector: declaredDeckCard, recipient: 'other' }, { phase: 'resolution' })]);
  for (const [target, evaluator, shouldResolve] of [
    [umi[1], '6', false], [umi[1], '7', true], [umi[0], '6', true], [semiLimited, '7', false],
  ] as const) {
    const { source, route } = routeForDeclaration(target, effect);
    const pending = beginDirectResolution(route, declareName(route.state, source, effect,
      umi[0].konamiId));
    const targetId = pending.cards.find(card => card.location.zone === 'deck'
      && card.identity.kind === 'known' && card.identity.konamiId === target.konamiId)!.instanceId;
    const resolve = resolveDeclaredName(pending, effect, outcome('show', 'resolution', {
      kind: 'reveal', toPlayer: 'opponent',
      card: { instanceId: targetId, location: { zone: 'deck', player: 'self' } },
    }), evaluator);
    const before = structuredClone(pending);
    const result = applyNode(pending, resolve, route.catalog, 'replay');
    if (shouldResolve) {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(valueOf(result).cards.find(card => card.instanceId === targetId)?.knownTo)
        .toContain('opponent');
    } else {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
    }
    expect(pending).toEqual(before);
  }
});

it('uses the observed identity when revealing a concealed rule-name match', () => {
  const atlantis = umi[1];
  const draft = register(register(base, 'main', atlantis, 1), 'main', semiLimited, 1);
  const selector = { ...declaredDeckCard, zones: ['banished'] } as const;
  const effect = definition([declareUmi, clause('show', { kind: 'reveal',
    selector, recipient: 'other' }, { phase: 'resolution' })]);
  const initial = withEffects(routeFor(draft), effect);
  const source = initial.opening.hand[0].card.instanceId;
  const route = prepareCard(initial, source, fieldMonster(0));
  const target = route.state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === atlantis.konamiId)!;
  const alternative = route.state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === semiLimited.konamiId)!;
  const location = { zone: 'banished', player: 'self', face: 'down' } as const;
  const candidates = [target.instanceId, alternative.instanceId];
  const state = { ...route.state, cards: route.state.cards.map(card => {
    if (!candidates.includes(card.instanceId)) return card;
    return { ...card, location, knownTo: [],
      possibleInstances: { actual: [card.instanceId], self: candidates, opponent: candidates } };
  }) };
  const pending = beginDirectResolution({ ...route, state },
    declareName(state, source, effect, umi[0].konamiId));
  const reveal = outcome('show', 'resolution', { kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: target.instanceId, location } });
  const before = structuredClone(pending);
  const current = resolveDeclaredName(pending, effect, reveal);
  for (const mode of ['commit', 'replay'] as const) {
    const result = applyNode(pending, current, route.catalog, mode);
    expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(valueOf(result).cards.find(card => card.instanceId === target.instanceId)?.knownTo)
      .toContain('opponent');
    expect(pending).toEqual(before);
  }
  const legacy = resolveDeclaredName(pending, effect, reveal, '6');
  expect(applyNode(pending, legacy, route.catalog, 'replay'))
    .toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
  expect(pending).toEqual(before);
});

it('checks concealed selections and moves against the actor view from evaluator 7', () => {
  const draft = register(register(base, 'main', umi[0], 1), 'main', semiLimited, 1);
  const { state } = routeFor(draft);
  const target = state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === umi[0].konamiId)!;
  const alternative = state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === semiLimited.konamiId)!;
  const candidates = [target.instanceId, alternative.instanceId];
  const location = { zone: 'banished', player: 'self', face: 'down' } as const;
  const concealed = { ...state, cards: state.cards.map(card => candidates.includes(card.instanceId)
    ? { ...card, location, knownTo: [],
      possibleInstances: { actual: [card.instanceId], self: candidates, opponent: candidates } }
    : card) };
  const selector = { ...declaredDeckCard, zones: ['banished'] } as const;
  const operation = { kind: 'move', cause: 'effect', reason: 'send',
    card: { instanceId: target.instanceId, location },
    to: { zone: 'graveyard', player: 'self' } } as const;
  expect(checkSelectedCard(concealed, selector, target.instanceId, catalog, 'self', undefined,
    undefined, umi[0].konamiId, undefined, false, '7')).toMatchObject({
    status: '情報不足', diagnostic: { code: 'selector-fact-unknown' },
  });
  const match = (evaluator: string) => checkActionSelector(concealed, { kind: 'move',
    selector, to: 'graveyard', cause: 'effect', reason: 'send' }, operation, catalog, 'self',
  undefined, umi[0].konamiId, undefined, false, evaluator);
  expect(match('7')).toMatchObject({ status: '情報不足', diagnostic: { code: 'selector-fact-unknown' } });
  expect(match('6')).toBeUndefined();
});

it('distinguishes a known rule name from mixed declared-name candidates', () => {
  const draft = register(register(register(base, 'main', umi[0], 1), 'main', umi[1], 1),
    'main', semiLimited, 1);
  const { state } = valueOf(startOpening(convert(draft), { id: 'mixed-name', method: 'sampled',
    random: size => size - 1 }));
  const original = (card: CardData) => state.cards.find(entry =>
    entry.identity.kind === 'known' && entry.identity.konamiId === card.konamiId)!;
  const sea = original(umi[0]);
  const check = (other: CardData, evaluator: string) =>
    checkSelector(state, declaredDeckCard, { ...sea, identity: { kind: 'unresolved',
      candidates: [sea.instanceId, original(other).instanceId] } }, catalog,
    'self', undefined, umi[0].konamiId, undefined, undefined, evaluator);
  expect(check(umi[1], '7')).toBeUndefined();
  for (const [card, evaluator] of [[umi[1], '6'], [semiLimited, '7']] as const) {
    expect(check(card, evaluator)).toMatchObject({ status: '情報不足',
      diagnostic: { code: 'selector-fact-unknown', path: ['konamiIds'] } });
  }
});

it('checks the declared rule name against the source of a resolving effect', () => {
  const atlantis = umi[1];
  const effect = definition([clause('name-source', { kind: 'declareName' }, {
    phase: 'resolution', choices: [{ kind: 'declareName', key: 'name',
      selector: { relation: 'effectSource' } }],
  })], { konamiId: atlantis.konamiId, domain: 'spellTrap' });
  const initial = withEffects(routeFor(register(base, 'main', atlantis, 1)), effect);
  const source = initial.state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === atlantis.konamiId)!.instanceId;
  const route = prepareCard(initial, source, fieldSpellTrap(0, 'up'));
  const pending = beginDirectResolution(route, directActivation(route.state, source, effect));
  const resolve = (konamiId: number, evaluator: string) => applyNode(pending,
    resolveDeclaredName(pending, effect, {
      ...outcome('name-source', 'resolution', { kind: 'declareName', player: 'self',
        konamiId, historyKey: 'name' }),
      choices: [{ kind: 'declareName', choiceKey: 'name', konamiId }],
    }, evaluator), route.catalog, 'replay');
  const before = structuredClone(pending);
  expect(resolve(umi[0].konamiId, '7')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  for (const [name, evaluator] of [[semiLimited, '7'], [umi[0], '6']] as const) {
    expect(resolve(name.konamiId, evaluator))
      .toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
  }
  expect(resolve(atlantis.konamiId, '6')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(pending).toEqual(before);
});
