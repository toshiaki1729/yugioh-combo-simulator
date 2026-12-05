import { expect, it } from 'vitest';
import { applyNode, introduceHandCard, queryResponseEligibility, type CardDefinition, type Condition, type Location,
  type GameState } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, listBookResponsePoints, listWarnedResponsePoints, queryUnwarnedResponses,
  readMoveDraft, startWindowForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activateSpellTrap } from '../core/helpers/artmageScene';
import { query, respond } from '../core/helpers/handTrapScene';
import { activation, clause as outcome } from '../core/helpers/historyNodes';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { activateResponse, openFixtureBook, question } from '../moves/windowForkScene';
import { fixtureCatalog } from '../moves/bookMedius';
import { clause, definition, hand, reference, select, selectorChoice, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { confirm, inspectAction } from '../moves/chainScene';

const mediusBook = () => openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);
const ashId = 12950, impermanenceId = 13631, ogreId = 11708, mesenaId = 21486;
const current = (cid: number) => fixtureCatalog.cards.find(card => card.konamiId === cid)!.effects[0];
const firstMainWindow = { kind: 'afterProcedure', id: 'window:audit' } as const;

function pendingMedius() {
  const editor = mediusBook();
  const point = valueOf(listBookResponsePoints(editor)).find(row =>
    row.windowId === 'window:medius')!;
  const fork = valueOf(startWindowForkDraft(editor, point, []));
  return { editor, point, fork, state: fork.editor.session.state, catalog: fork.editor.session.catalog };
}

it('[V85.Query.KnownEmptyTarget] [C85.Consumer.UnavailableGroup] leaves Crow out when the opposing graveyard is empty [V83.responseTargets.findMissingRequiredTarget.failResponse.S2dc850164f58abca]', () => {
  const { editor, point, state, catalog } = pendingMedius();
  const effect = definition([
    clause('discard', { kind: 'move', cause: 'cost', reason: 'discard', to: 'graveyard',
      selector: { ...hand, relation: 'effectSource' } }),
    clause('pick', { kind: 'choose' }, { choices: [{ ...selectorChoice('target',
      { side: 'other', zones: ['graveyard'] }), kind: 'targets' }] }),
  ], { konamiId: 6980, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const crow: CardDefinition = { konamiId: 6980, name: 'Ｄ．Ｄ．クロウ', revision: 'audit',
    attributes: { kinds: ['monster'], monsterTypes: ['effect'] }, effects: [effect],
    aliases: [], evidenceIds: [] };
  const target = state.cards.find(card => card.instanceId === state.chain!.links.at(-1)!.link.source.instanceId)!;
  const configured = { ...catalog, cards: [...catalog.cards, crow] };
  const changed = { ...state, cards: state.cards.map(card => card === target
    ? { ...card, location: { zone: 'graveyard' as const, player: 'self' as const } } : card) };
  expect(state.cards.some(card => card.location.zone === 'graveyard'
    && card.location.player === 'self')).toBe(false);
  const fork = valueOf(startWindowForkDraft({ ...editor, session: { ...editor.session, catalog: configured } }, point, []));
  const groups = question(fork.editor, fork.draft).cardGroups!;
  expect(groups.flatMap(group => group.candidates.map(card => card.konamiId))).not.toContain(6980);
  for (const board of [state, changed]) {
    const snapshot = structuredClone(board);
    const answer = query(board, effect, configured);
    const source = { instanceId: 'instance:crow', identity: { kind: 'known', konamiId: 6980 },
      owner: 'opponent', location: { zone: 'hand', player: 'opponent' } } as const;
    const { lifecycle, versions, ...start } = activation(board, 'crow', source, 'opponent',
      board.chain!.id);
    const pin = reference(effect);
    const direct = applyNode(board, { ...start, versions: { ...versions, definitions: [pin] },
      lifecycle: { ...lifecycle, link: { ...lifecycle.link, effect: pin } },
      premises: [{ kind: 'introduce', cards: [source], evidenceIds: [], assumptions: [] }],
      clauses: [outcome('discard', 'activation', { kind: 'move', cause: 'cost', reason: 'discard',
        card: source, to: { zone: 'graveyard', player: 'opponent' } }),
      { ...outcome('pick', 'activation'), choices: [
        { kind: 'targets', choiceKey: 'target', cards: [target.instanceId] },
      ] }] }, configured);
    if (board === state) {
      expect(answer).toMatchObject({ kind: 'cannot', code: 'activation-target-missing' });
      expect(direct).toMatchObject({ ok: false, status: '条件を満たさない',
        diagnostic: { code: 'selector-mismatch' } });
    } else {
      expect(answer).toMatchObject({ kind: 'can', facts: { clauses: [
        { operations: [{ kind: 'move', reason: 'discard' }] },
        { choices: [{ kind: 'targets', cards: [target.instanceId] }] },
      ] } });
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
    expect(board).toEqual(snapshot);
  }
});

it('[V85.Query.Witness] [V85.Condition.Resolution] records Ash at the Medius link and rejects a nonqualifying pinned resolution', () => {
  const { editor, point, state, catalog } = pendingMedius();
  const ash = current(ashId);
  const original = structuredClone(state);
  expect(query(state, ash, catalog)).toMatchObject({ kind: 'can', code: 'response-available',
    facts: { assumedInHand: true, window: { id: point.windowId }, clauses: [
      { operations: [{ kind: 'move', reason: 'discard', cause: 'cost' }] }] }, missingFacts: [] });
  expect(respond(state, ash, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const branch = activateResponse(editor, point.nodeId, ashId);
  expect(branch.session.nodes.at(-1)?.historical.judgment.status).toBe('合法');
  const top = state.chain!.links.at(-1)!;
  const pin = top.link.effect;
  const owner = catalog.cards.find(card => card.konamiId === pin.konamiId)!;
  const saved = [...owner.effects, ...owner.previousEffects ?? []].find(effect =>
    effect.effectKey === pin.effectKey && effect.revision === pin.revision)!;
  const withoutRecruit = { ...saved, clauses: saved.clauses.filter(row => row.phase !== 'resolution') };
  for (const [recorded, current, kind] of [
    [saved, withoutRecruit, 'can'], [withoutRecruit, saved, 'cannot'],
  ] as const) {
    const revised = { ...catalog, cards: catalog.cards.map(card => card === owner ? {
      ...card,
      effects: [...card.effects.filter(effect => effect.effectKey !== pin.effectKey),
        { ...current, revision: 'audit-current' }],
      previousEffects: [...(card.previousEffects ?? []).filter(effect =>
        effect.effectKey !== pin.effectKey || effect.revision !== pin.revision), recorded],
    } : card) };
    expect(query(state, ash, revised)).toMatchObject(kind === 'can'
      ? { kind, code: 'response-available', missingFacts: [] }
      : { kind, code: 'activation-condition-unmet', missingFacts: [] });
    expect(respond(state, ash, revised)).toMatchObject(kind === 'can'
      ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない', diagnostic: { code: 'activation-condition-unmet' } });
  }
  expect(state).toEqual(original);
});

it('[V85.Query.Definition] reports the missing response pin separately from a known failure', () => {
  const { state, catalog } = pendingMedius();
  const ash = { ...current(ashId), revision: 'absent' };
  const result = query(state, ash, catalog);
  expect(result).toMatchObject({ kind: 'undecidable', code: 'definition-missing',
    facts: { effect: { revision: 'absent' } }, missingFacts: [{ code: 'definition-missing' }] });
  expect(respond(state, ash, catalog)).toMatchObject({ ok: false,
    judgment: { status: '情報不足', finding: { code: 'definition-missing' } } });
});

it('[V85.Query.UsageLimit] distinguishes an unused Ash from another copy used by the same player this turn', () => {
  const { state, catalog, editor } = pendingMedius();
  const ash = current(ashId);
  const subject = { scope: 'cardName', player: 'opponent', konamiId: ashId, policyKey: ash.usage[0].key } as const;
  const spent = { ...state, usages: [{ subject, turn: state.turn, consumed: 1, reservations: [] }] };
  const before = structuredClone(spent);
  expect(query(state, ash, catalog)).toMatchObject({ kind: 'can', missingFacts: [] });
  expect(respond(state, ash, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(query(spent, ash, catalog)).toMatchObject({ kind: 'cannot', code: 'usage-limit-reached', missingFacts: [] });
  expect(respond(spent, ash, catalog)).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'usage-limit-reached' } });
  const source = { instanceId: 'instance:ash-usage-audit', owner: 'opponent',
    identity: { kind: 'known', konamiId: ashId },
    location: { zone: 'hand', player: 'opponent' } } as const;
  for (const input of [state, spent]) {
    const board = { ...input };
    introduceHandCard(board, source);
    const snapshot = structuredClone(board);
    const session = { ...editor.session, state: board, catalog };
    const draft = inspectAction(session, { kind: 'activation', source: source.instanceId, actor: 'opponent' },
      prompt => prompt.kind === 'operand' ? select(source.instanceId) : undefined);
    if (input === state) {
      expect(draft.read.kind).toBe('complete');
      expect(confirm(session, draft.draft).nodes.at(-1)?.historical.judgment.status).toBe('合法');
    } else {
      expect(commitMoveDraft(session, draft.draft)).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'usage-limit-reached', status: '条件を満たさない' } });
    }
    expect(board).toEqual(snapshot);
  }
  expect(spent).toEqual(before);
});

it('[V85.Condition.EmptyField] [V85.Condition.Target] distinguishes the activating side and proves a specific Impermanence target', () => {
  const { state, catalog, editor, point } = pendingMedius();
  const effect = current(impermanenceId);
  const target = state.cards.find(card => card.location.zone === 'monster' && card.location.face === 'up')!;
  if (target.location.zone !== 'monster') throw Error('Expected Medius on the field');
  const board = (replacement: GameState['cards'][number]) => ({
    ...state, cards: state.cards.map(card => card.instanceId === replacement.instanceId ? replacement : card),
  });
  const spare = state.cards.find(card => card.location.zone === 'hand'
    && card.location.player === 'self')!;
  const opposingSet = board({ ...spare, location: { zone: 'spellTrap', player: 'opponent',
    controller: 'opponent', face: 'down', slot: 2, position: 'spellTrap', occurrenceId: 'occurrence:set' } });
  const negated = { ...state, negatedEffects: [{ occurrence: { instanceId: target.instanceId,
    occurrenceId: target.location.occurrenceId }, duration: 'endOfTurn' as const }] };
  for (const [input, expected] of [[state, 'can'], [opposingSet, 'cannot'], [negated, 'cannot']] as const) {
    const before = structuredClone(input);
    expect(query(input, effect, catalog)).toMatchObject(expected === 'can'
      ? { kind: 'can', code: 'response-available', facts: { clauses: expect.arrayContaining([
        expect.objectContaining({ choices: [{ kind: 'targets', choiceKey: 'monster',
          cards: [target.instanceId] }] })]) } }
      : { kind: 'cannot', code: 'activation-condition-unmet', missingFacts: [] });
    expect(respond(input, effect, catalog, target)).toMatchObject(expected === 'can'
      ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない', diagnostic: { code: 'activation-condition-unmet' } });
    if (expected === 'cannot') {
      const hand = { instanceId: 'instance:imperm-audit', owner: 'opponent',
        identity: { kind: 'known', konamiId: impermanenceId },
        location: { zone: 'hand', player: 'opponent' } } as const;
      const draftState = { ...input };
      introduceHandCard(draftState, hand);
      const result = inspectAction({ ...editor.session, state: draftState, catalog },
        { kind: 'activation', source: hand.instanceId, actor: 'opponent' });
      expect(result.read).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'activation-condition-unmet', status: '条件を満たさない' } });
    }
    expect(input).toEqual(before);
  }
  const branch = activateResponse(editor, point.nodeId, impermanenceId, prompt => {
    if (prompt.kind === 'effect' || prompt.kind === 'targets') return select(prompt.candidates[0].id);
  });
  expect(branch.session.nodes.at(-1)?.historical.judgment.status).toBe('合法');
});

it('[V85.Condition.FieldEffect] compares the same face-up occurrence before and after departure', () => {
  const { state, catalog, editor, point } = pendingMedius();
  const effect = current(ogreId);
  const instance = state.chain!.links.at(-1)!.link.source.instanceId;
  const departed = { ...state, cards: state.cards.map(card => card.instanceId === instance
    ? { ...card, location: { zone: 'graveyard' as const, player: 'self' as const } } : card) };
  expect(query(state, effect, catalog).kind).toBe('can');
  expect(respond(state, effect, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const branch = activateResponse(editor, point.nodeId, ogreId);
  expect(branch.session.nodes.at(-1)?.historical.judgment.status).toBe('合法');
  const before = structuredClone(departed);
  expect(query(departed, effect, catalog)).toMatchObject({ kind: 'cannot',
    code: 'response-source-invalid', missingFacts: [] });
  expect(respond(departed, effect, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'response-source-invalid' } });
  expect(departed).toEqual(before);
});

it('[V85.Condition.FieldDomain] checks the activation zone and occurrence without the timing filter', () => {
  const { state, catalog } = pendingMedius();
  const original = current(ogreId);
  const { responseFieldSource: _sourceRule, ...timing } = original.timing;
  const effect = { ...original, timing };
  const [top] = state.chain!.links;
  const field = { ...top.link.source.location };
  if (field.zone !== 'monster') throw Error('Expected Medius on the field');
  const notOnField = { ...top.link.source, location: { zone: 'hand', player: 'self' } as const };
  const configured = { ...catalog, cards: catalog.cards.map(card => card.konamiId === ogreId
    ? { ...card, effects: [effect] } : card) };
  const handActivation = { ...state, chain: { ...state.chain!, links: [{ ...top,
    link: { ...top.link, source: notOnField },
  }] } };
  const returned = { ...state, cards: state.cards.map(card => card.instanceId === top.link.source.instanceId
    ? { ...card, location: { ...field, occurrenceId: 'occurrence:returned-medius' as const } } : card) };
  expect(query(state, effect, configured).kind).toBe('can');
  expect(respond(state, effect, configured)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  for (const input of [handActivation, returned]) {
    const before = structuredClone(input);
    expect(query(input, effect, configured)).toMatchObject({ kind: 'cannot',
      code: 'activation-condition-unmet', missingFacts: [] });
    expect(respond(input, effect, configured)).toMatchObject({ ok: false, diagnostic: {
      code: 'activation-condition-unmet',
    } });
    expect(input).toEqual(before);
  }
});

it('[V85.Condition.CounterTrap] compares a Normal Trap, a Counter Trap and a missing Trap subtype', () => {
  const { state, catalog } = pendingMedius();
  const effect = current(impermanenceId);
  const target = state.cards.find(card => card.location.zone === 'monster' && card.location.face === 'up')!;
  const trap = { ...state.cards.find(card => card.location.zone === 'hand')!,
    identity: { kind: 'known', konamiId: 99922 } as const };
  const placement = { zone: 'spellTrap', player: 'self', slot: 4, controller: 'self',
    position: 'spellTrap', face: 'up', occurrenceId: 'occurrence:pending-trap' } satisfies Location;
  const source = { instanceId: trap.instanceId, location: { ...placement, face: 'down' as const } };
  const [top] = state.chain!.links;
  const original = definition([{
    phase: 'activation', isMandatory: true, choices: [], capability: 'supported', key: 'turn-up',
    evidenceId: catalog.evidence[0].id,
    action: { kind: 'move', selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' },
      reason: 'place', cause: 'rule', to: 'spellTrap' },
  }], { konamiId: 99922, domain: 'spellTrap' });
  const board = { ...state,
    cards: state.cards.map(card => card.instanceId === trap.instanceId ? { ...trap, location: placement } : card),
    identitySources: state.identitySources?.map(card => card.instanceId === trap.instanceId
      ? { ...card, identity: trap.identity } : card),
    chain: { ...state.chain!, links: [{ ...top, activationPlacement: placement,
      link: { ...top.link, effect: reference(original), source } }] },
  };
  for (const isCounterTrap of [false, true, undefined]) {
    const configured = { ...catalog, cards: [...catalog.cards, {
      konamiId: original.konamiId, name: '直前に発動した罠', aliases: [], evidenceIds: [],
      revision: '1', attributes: { kinds: ['trap' as const] }, effects: [original], isCounterTrap,
    }] };
    const answer = query(board, effect, configured);
    const commit = respond(board, effect, configured, target);
    if (isCounterTrap === undefined) {
      expect(answer).toMatchObject({ kind: 'undecidable', code: 'trap-subtype-unknown',
        missingFacts: [{ code: 'trap-subtype-unknown' }] });
      expect(commit).toMatchObject({ ok: true, judgment: { status: '情報不足',
        finding: { code: 'trap-subtype-unknown' } } });
    } else if (isCounterTrap) {
      expect(answer).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet', missingFacts: [] });
      expect(commit).toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
    } else {
      expect(answer).toMatchObject({ kind: 'can', missingFacts: [] });
      expect(commit).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
  }
});

it('[V85.Query.TrapMethod] [V85.Query.SetTurn] distinguishes a hand method and the actual turn an explicit Trap was Set', () => {
  const { state, catalog } = pendingMedius();
  const effect = current(impermanenceId);
  const mesena = current(mesenaId);
  const location = { zone: 'spellTrap', player: 'opponent', controller: 'opponent', face: 'down',
    slot: 1, position: 'spellTrap', occurrenceId: 'occurrence:response-set' } as const;
  const target = state.cards.find(card => card.location.zone === 'monster' && card.location.face === 'up')!;
  expect(query(state, effect, catalog).kind).toBe('can');
  expect(query(state, mesena, catalog)).toMatchObject({ kind: 'cannot',
    code: 'trap-hand-method-excluded', missingFacts: [] });
  const hand = { instanceId: 'instance:mesena-audit', identity: { kind: 'known', konamiId: mesenaId },
    location: { zone: 'hand', player: 'opponent' }, owner: 'opponent' } as const;
  const record = activateSpellTrap(state, hand, mesena, 'mesena-audit', { ...location, face: 'up' }, 'opponent');
  expect(applyNode(state, { ...record, premises: [{ kind: 'introduce', cards: [hand],
    assumptions: [], evidenceIds: [] }] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'trap-hand-method-excluded' },
  });
  for (const setTurn of [1, 2, 3, undefined]) {
    const set = { instanceId: 'instance:response-set', identity: { kind: 'known', konamiId: impermanenceId },
      location, owner: 'opponent', knownTo: ['opponent'], setTurn } as const;
    const board = { ...state, turn: 2 };
    introduceHandCard(board, { ...set, location: { zone: 'hand', player: 'opponent' } });
    board.cards = board.cards.map(card => card.instanceId === set.instanceId ? { ...card, ...set } : card);
    const before = structuredClone(board);
    const answer = query(board, effect, catalog, set);
    const direct = applyNode(board, activateSpellTrap(board, set, effect, 'set-audit',
      { ...location, face: 'up' }, 'opponent', target), catalog);
    if (setTurn === undefined) {
      expect(answer).toMatchObject({ kind: 'undecidable', code: 'set-turn-unknown',
        missingFacts: [{ code: 'set-turn-unknown' }] });
      expect(direct).toMatchObject({ ok: false, judgment: { status: '情報不足',
        finding: { code: 'set-turn-unknown' } } });
    } else if (setTurn >= board.turn) {
      const code = setTurn === board.turn ? 'set-turn-invalid' : 'future-set-turn';
      expect(answer).toMatchObject({ kind: 'cannot', code, missingFacts: [] });
      expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
    } else {
      expect(answer).toMatchObject({ kind: 'can', facts: { assumedInHand: false, source: location } });
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
    expect(board).toEqual(before);
  }
});

it('[V85.Consumer.Aggregate] [C85.Consumer.Marks] [C85.Consumer.ForkGroups] groups each outcome at the same link and keeps name search available', () => {
  const { editor, point, state, catalog } = pendingMedius();
  const makeCard = (konamiId: number, name: string, conditions: Condition[]): CardDefinition => ({
    konamiId, name, aliases: [], attributes: { kinds: ['monster'] }, revision: '1', evidenceIds: [],
    effects: [definition([], { konamiId, conditions, timing: { phases: ['main1'], opportunity: 'linkResponse' } })],
  });
  const opaque = makeCard(99920, '未確認の応答', [{ kind: 'unsupported',
    evidenceId: catalog.evidence[0].id, sourceText: '確認していない発動条件' }]);
  const manualOnly = { ...opaque, konamiId: 99921, name: '定義なしの応答', effects: [] };
  const legalAndOpaque = makeCard(99923, '発動できる効果を含む応答', []);
  legalAndOpaque.effects = [{ ...opaque.effects[0], konamiId: legalAndOpaque.konamiId, effectKey: 'opaque' },
    ...legalAndOpaque.effects];
  const refusedAndOpaque = makeCard(99924, '未確認の効果を含む応答', [{ kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['graveyard'], relation: 'effectSource' } }]);
  refusedAndOpaque.effects = [...refusedAndOpaque.effects,
    { ...opaque.effects[0], konamiId: refusedAndOpaque.konamiId, effectKey: 'opaque' }];
  const expanded = { ...catalog, cards: [...catalog.cards, opaque, manualOnly, legalAndOpaque, refusedAndOpaque] };
  const warnings = [ashId, ashId, mesenaId, opaque.konamiId, manualOnly.konamiId];
  const marked = valueOf(listWarnedResponsePoints(editor.book, editor.ref, warnings, expanded))
    .find(row => row.windowId === point.windowId)!;
  expect(marked.marked).toBe(true);
  expect(marked.cards.map(row => [row.konamiId, row.kind]))
    .toEqual([[ashId, 'can'], [mesenaId, 'cannot'], [opaque.konamiId, 'undecidable'],
      [manualOnly.konamiId, 'manual-only']]);
  expect(marked.cards[2].effects[0]).toMatchObject({ missingFacts: [{ code: 'activation-not-evaluated' }] });
  const [withoutAsh] = valueOf(listWarnedResponsePoints(editor.book, editor.ref, warnings.slice(2), expanded))
    .filter(row => row.windowId === point.windowId);
  expect(withoutAsh.marked).toBe(false);
  const answers = queryUnwarnedResponses(state, state.window!, expanded, [ashId]);
  expect(answers.find(row => row.konamiId === mesenaId)?.kind).toBe('cannot');
  expect(answers.find(row => row.konamiId === opaque.konamiId)?.kind).toBe('undecidable');
  expect(answers.find(row => row.konamiId === impermanenceId)?.kind).toBe('can');
  for (const [card, kind, effects] of [
    [legalAndOpaque, 'can', ['undecidable', 'can']], [refusedAndOpaque, 'undecidable', ['cannot', 'undecidable']],
  ] as const) {
    const answer = answers.find(row => row.konamiId === card.konamiId)!;
    expect(answer.kind).toBe(kind);
    expect(answer.effects.map(effect => effect.kind)).toEqual(effects);
  }
  expect(answers.some(row => [ashId, manualOnly.konamiId].includes(row.konamiId))).toBe(false);
  const fork = valueOf(startWindowForkDraft({ ...editor, session: { ...editor.session, catalog: expanded } },
    point, [ashId, mesenaId, mesenaId]));
  const groups = question(fork.editor, fork.draft).cardGroups!;
  expect(groups.map(group => group.label)).toEqual(
    ['警戒している誘発', '定義のある誘発', '確かめられない誘発', '名前で探す']);
  expect(groups[0].candidates.map(row => row.konamiId)).toEqual([ashId, mesenaId]);
  expect(groups[1].candidates.map(row => row.konamiId)).toContain(impermanenceId);
  expect(groups[1].candidates.map(row => row.konamiId)).toContain(legalAndOpaque.konamiId);
  expect(groups[2].candidates.map(row => row.konamiId)).toContain(opaque.konamiId);
  expect(groups[2].candidates.map(row => row.konamiId)).toContain(refusedAndOpaque.konamiId);
  expect(groups.slice(1).flatMap(group => group.candidates).some(row => row.konamiId === mesenaId)).toBe(false);
  const unwarned = valueOf(startWindowForkDraft({ ...editor, session: { ...editor.session, catalog: expanded } },
    point, [ashId]));
  expect(question(unwarned.editor, unwarned.draft).cardGroups!.flatMap(group => group.candidates)
    .some(row => row.konamiId === mesenaId)).toBe(false);
  const searched = answerMoveDraft(fork.draft, { kind: 'name', konamiId: manualOnly.konamiId });
  expect(question(fork.editor, searched).candidates.map(row => row.id)).toEqual(['manual']);
});

it('[V85.Condition.Boolean] [V85.Condition.Opaque] keeps core and draft outcomes for present, absent, all and any', () => {
  const condition = { kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['hand'], konamiIds: [90002] } } as const;
  const absent = { kind: 'absent', selector: condition.selector } as const;
  const unread = { kind: 'unsupported', evidenceId: 'evidence', sourceText: '確認していない条件' } as const;
  const cases: [Condition, 'can' | 'cannot' | 'undecidable'][] = [
    [condition, 'can'], [absent, 'cannot'],
    [{ kind: 'all', conditions: [condition, unread] }, 'undecidable'],
    [{ kind: 'all', conditions: [absent, unread] }, 'cannot'],
    [{ kind: 'any', conditions: [condition, unread] }, 'can'],
    [{ kind: 'any', conditions: [absent, unread] }, 'undecidable'],
  ];
  for (const [requirement, expected] of cases) {
    const effect = definition([], { conditions: [requirement],
      timing: { opportunity: 'response', phases: ['main1'] } });
    const initial = withEffects(scene(), effect);
    const state = { ...initial.state, window: firstMainWindow };
    const session = { ...initial, state };
    const source = state.cards[0];
    const before = structuredClone(state);
    const answer = queryResponseEligibility(state, firstMainWindow, reference(effect), session.catalog,
      { player: 'self', source });
    const start = activation(state, 'boolean', source);
    const pin = reference(effect);
    const node = { ...start, versions: { ...start.versions, definitions: [pin] },
      lifecycle: { ...start.lifecycle, link: { ...start.lifecycle.link, effect: pin } } };
    const direct = applyNode(state, node, session.catalog);
    const request = { kind: 'activation', source: source.instanceId } as const;
    const draft = inspectAction(session, request);
    expect(answer.kind).toBe(expected);
    if (expected === 'cannot') {
      expect(readMoveDraft(session, draft.draft)).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'activation-condition-unmet' } });
      expect(direct).toMatchObject({ ok: false, status: '条件を満たさない',
        diagnostic: { code: 'activation-condition-unmet' } });
    } else {
      expect(draft.read).toMatchObject({ kind: 'complete' });
      expect(direct).toMatchObject({ ok: true,
        judgment: { status: expected === 'can' ? '合法' : '自動判定未対応' } });
    }
    if (expected === 'undecidable') expect(answer.missingFacts).toMatchObject([{ code: 'activation-not-evaluated' }]);
    expect(state).toEqual(before);
  }
});
