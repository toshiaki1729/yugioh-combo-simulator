import { beforeAll, expect, it } from 'vitest';
import { applyNode, decodeCatalog, queryResponseEligibility, startOpening, type DeckVersion, type GameState } from '../../src/core';
import { answerMoveDraft, BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, createRouteBook,
  listBookResponsePoints, listWarnedResponsePoints, openBookBranch, startWindowForkDraft,
  type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { findCard, impermanence, maiden, nervedo, resolution, veiler, vidrium } from '../fixtures/trials/trialBook';
import { runVidrium } from '../fixtures/trials/vidrium';
import { burnish } from '../fixtures/routes/artmageScenario';
import { resolveTriggers } from '../fixtures/trials/maiden';
import { expectDirectRefusal, expectDraftRefusal } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { inspectAction } from './chainScene';
import { clause, definition, select, withEffects } from './draftScene';
import { fillMonsters } from './scene';
import { checkTrialResponse } from './trialResponses';
import { activateResponse, checkLanding, playBook } from './windowForkScene';

let trial: ReturnType<typeof runVidrium>;
beforeAll(() => { trial = runVidrium(); }, 15000);

function forkAt(editor: BookEditor, action: number) {
  const nodeId = editor.session.actions[action].nodeIds.at(-1)!;
  const point = valueOf(listBookResponsePoints(editor)).find(row => row.nodeId === nodeId)!;
  return valueOf(startWindowForkDraft(editor, point, [veiler]));
}

it.each([
  { monsterTypes: ['effect'], hasCompleteMonsterTypes: true, expected: 'Y' },
  { monsterTypes: ['gemini', 'effect'], hasCompleteMonsterTypes: true, expected: 'N' },
  { monsterTypes: ['effect'], hasCompleteMonsterTypes: false, expected: '?' },
] as const)('T3-Q02 Veiler on an anonymous monster with $monsterTypes (complete=$hasCompleteMonsterTypes)',
  ({ monsterTypes, hasCompleteMonsterTypes, expected }) => {
    const { catalog, getCard } = trial.hand.session;
    const deck: DeckVersion = {
      deckId: 'anonymous-target', revision: '1', context: { format: 'OCG' },
      registration: 'partial', mainTotal: 40,
      entries: { main: [{ certainty: 'exact', copies: 1,
        attributes: { kinds: ['monster'], monsterTypes, hasCompleteMonsterTypes } }], extra: [], side: [] },
    };
    const other = { card: { kind: 'unregistered' }, use: 'reserved' } as const;
    const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'target',
      hand: [{ card: { kind: 'entry', entryIndex: 0 }, use: 'available' }, other, other, other, other] }));
    const book = valueOf(createRouteBook(deck, opening, catalog));
    const start = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
    const summoned = valueOf(commitBookAction(start, session => ({
      ok: true, value: fillMonsters(session, [opening.hand[0].card.instanceId]),
    })));
    const nodeId = summoned.session.nodes[0].executable.id;
    if (expected !== '?') return checkTrialResponse(summoned, nodeId, veiler, expected);

    const points = valueOf(listWarnedResponsePoints(summoned.book, summoned.ref, [veiler], catalog, getCard));
    expect(points).toMatchObject([{ nodeId, marked: false, cards: [{ konamiId: veiler, kind: 'undecidable' }] }]);
    const { editor, draft } = valueOf(startWindowForkDraft(summoned, points[0], [veiler]));
    const { state } = editor.session;
    const before = structuredClone(state);
    const effect = catalog.cards.find(card => card.konamiId === veiler)!.effects[0];
    const target = state.cards.find(card => card.location.zone === 'monster')!;
    expect(queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' }))
      .toMatchObject({ kind: 'undecidable', code: 'unnamed-cards' });
    const diagnostic = { status: '情報不足', code: 'selector-fact-unknown' };
    expect(respond(state, effect, catalog, target)).toMatchObject({
      ok: false, status: diagnostic.status, diagnostic: { code: diagnostic.code },
    });
    const action = inspectAction(editor.session, draft.request, input => {
      if (input.kind === 'declareName') return { kind: 'name', konamiId: veiler };
      if (input.kind === 'targets') return select(target.instanceId);
    });
    expect(action.read).toMatchObject({ kind: 'refusal', diagnostic });
    expect(commitBookDraft(editor, action.draft)).toMatchObject({ kind: 'refusal', diagnostic });
    expect(state).toEqual(before);
  });

it('T3-Q02 also permits Main Phase 2 in the core on a prepared board', () => {
  const { editor } = forkAt(trial.hand, 1);
  const { catalog } = editor.session;
  const state = { ...editor.session.state, phase: 'main2' } as const;
  const effect = catalog.cards.find(card => card.konamiId === veiler)!.effects[0];
  expect(queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' }).kind).toBe('can');
  expect(respond(state, effect, catalog, findCard(editor, maiden)))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
});

it.each(['main1', 'standby', 'own turn', 'face down', 'own monster',
  'Normal', 'Gemini', 'protected', 'Counter Trap'] as const)(
  'T3-Q02 checks Veiler timing and target eligibility before paying the cost (%s)', variant => {
    const isCounter = variant === 'Counter Trap';
    const { editor, draft } = isCounter ? forkAt(trial.impermanence, 2) : forkAt(trial.hand, 1);
    const target = findCard(editor, maiden);
    if (target.location.zone !== 'monster') throw Error('Expected Maiden in a Monster Zone');
    const state: GameState = structuredClone(editor.session.state);
    const cards = editor.session.catalog.cards.map(card => {
      if (isCounter && card.konamiId === impermanence) return { ...card, isCounterTrap: true };
      if (card.konamiId !== maiden || (variant !== 'Normal' && variant !== 'Gemini')) return card;
      const monsterTypes = variant === 'Normal' ? ['normal'] : ['effect', 'gemini'];
      return { ...card, attributes: { ...card.attributes, monsterTypes, hasCompleteMonsterTypes: true } };
    });
    const catalog = { ...editor.session.catalog, cards };
    if (variant === 'standby') state.phase = variant;
    if (variant === 'own turn') state.turnPlayer = 'opponent';
    if (variant === 'face down' || variant === 'own monster') {
      const location = variant === 'face down'
        ? { ...target.location, face: 'down', position: 'defense' } as const
        : { ...target.location, player: 'opponent', controller: 'opponent' } as const;
      state.cards = state.cards.map(row => row.instanceId === target.instanceId ? { ...row, location } : row);
    }
    if (variant === 'protected') {
      state.restrictions = [{ id: 'restriction:protection', source: target, player: 'opponent',
        startsAt: editor.session.nodes[0].executable.id, definition: { key: 'protection',
          starts: 'application', duration: 'endOfTurn', action: 'activate', appliesTo: 'target',
          forbidden: { side: 'other', zones: ['monster'] } } }];
    }
    const session = { ...editor.session, state, catalog };
    const before = structuredClone(state);
    const effect = cards.find(card => card.konamiId === veiler)!.effects[0];
    const answer = queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' });
    const direct = respond(state, effect, catalog, target);
    const action = inspectAction(session, draft.request, input => {
      if (input.kind === 'declareName') return { kind: 'name', konamiId: veiler };
      if (input.kind === 'targets') return select(target.instanceId);
    });
    const committed = commitBookDraft({ ...editor, session }, action.draft);
    if (variant === 'main1') {
      expect(answer.kind).toBe('can');
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(committed.kind).toBe('complete');
    } else {
      const code = variant === 'standby' ? 'effect-timing-invalid' : 'activation-condition-unmet';
      expect(answer).toMatchObject({ kind: 'cannot', code });
      expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
      expect(action.questions.map(input => input.kind)).toEqual(['declareName', 'effect']);
      const refusal = { kind: 'refusal', diagnostic: { code }, preview: { operations: [] } };
      expect(action.read).toMatchObject(refusal);
      expect(committed).toMatchObject(refusal);
    }
    expect(state).toEqual(before);
  });

it.each([
  ['T3-W08', 4, vidrium, nervedo],
  ['T3-W12', 8, nervedo, maiden],
] as const)('%s permits the field target but refuses the responding link’s face-up Extra Deck source',
  (_, index, source, valid) => {
    const { editor, draft } = forkAt(trial.field, index);
    const { session } = editor;
    const { state, catalog } = session;
    const before = structuredClone(state);
    const effect = catalog.cards.find(row => row.konamiId === veiler)!.effects[0];
    const invalid = findCard(editor, source);
    expect(invalid.location).toMatchObject({ zone: 'extra', face: 'up' });
    expect(state.chain?.links.at(-1)?.link.source.instanceId).toBe(invalid.instanceId);
    for (const target of [findCard(editor, valid), invalid]) {
      const action = inspectAction(session, draft.request, input => {
        if (input.kind === 'declareName') return { kind: 'name', konamiId: veiler };
        if (input.kind === 'targets') return select(target.instanceId);
      });
      const direct = respond(state, effect, catalog, target);
      const composed = commitBookDraft(editor, action.draft);
      if (target === invalid) {
        const diagnostic = { code: 'selector-mismatch' };
        expect(direct).toMatchObject({ ok: false, diagnostic });
        expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
      } else {
        expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
        expect(composed.kind).toBe('complete');
      }
      expect(state).toEqual(before);
    }
  });

it('T3-Q02 accepts and refuses the same responses with another CID, effect, clause and choice keys', () => {
  const { book, ref, session } = trial.hand;
  const { catalog, getCard } = session;
  const original = catalog.cards.find(card => card.konamiId === veiler)!;
  const konamiId = 99033;
  const keys = ['effectKey', 'key', 'clauseKey', 'choiceKey', 'subjectChoice'];
  const copy = JSON.parse(JSON.stringify({ ...original, name: 'Alternate', aliases: [] }, (key, value) => {
    if (key === 'konamiId') return konamiId;
    return keys.includes(key) ? 'alternate-' + value : value;
  }));
  const changed = valueOf(decodeCatalog({ ...catalog, cards: [...catalog.cards, copy] }));
  const hand = valueOf(openBookBranch(book, ref.id, changed, getCard));
  const firstLink = hand.session.nodes[1].executable.id;
  checkTrialResponse(hand, firstLink, konamiId, 'Y');
  const target = findCard(hand, maiden);
  const response = activateResponse(hand, firstLink, konamiId,
    input => input.kind === 'targets' ? select(target.instanceId) : undefined);
  const closed = playBook(playBook(response, resolution), resolution);
  expect(closed.session.state.negatedEffects).toMatchObject([
    { occurrence: { instanceId: target.instanceId }, duration: 'endOfTurn' },
  ]);
  checkTrialResponse(closed, closed.session.nodes.at(-1)!.executable.id, konamiId, 'N', 'activation-condition-unmet');
});

it('T3-S22–24/S40 refuses a false failure and a Set through an applied Veiler', () => {
  const { sent, afterVeiler, hand, veiler: closed } = trial;
  const [pass, negate] = afterVeiler.session.nodes.slice(-2).map(row => row.executable);
  const passed = valueOf(applyNode(sent.session.state, pass, sent.session.catalog));
  const attempted = inspectAction(sent.session, resolution);
  expect(attempted.questions).toEqual([]);
  expectDraftRefusal(sent.session, answerMoveDraft(attempted.draft, select('fail')), 'draft-answer-invalid');
  expectDirectRefusal({ ...sent.session, state: passed }, { ...negate, clauses: [{
    ...negate.clauses[0], status: 'failed', code: 'clause-failed', reason: 'test', operations: [],
  }] }, 'clause-outcome-invalid');
  const set = hand.session.nodes.at(-2)!.executable;
  const skipped = closed.session.nodes.at(-2)!.executable;
  const invalid = { ...skipped, clauses: set.clauses };
  expectDirectRefusal(afterVeiler.session, invalid, 'clause-outcome-invalid');
  const requested = inspectAction(afterVeiler.session, resolution);
  expect(requested.questions).toEqual([]);
  expectDraftRefusal(afterVeiler.session, answerMoveDraft(requested.draft, select('spell-trap')),
    'draft-answer-invalid');
  expect(findCard(closed, burnish).location.zone).toBe('deck');
  expect(closed.session.state.manualNodeIds).toEqual([]);
});

it.each(['cost', 'effect'] as const)(
  'T3-R03 resolves Veiler without negation when CL3 removes the target by %s', cause => {
    const { sent, afterVeiler } = trial;
    const target = findCard(sent, maiden);
    // 実際の CL2 までを使い、対象が先に離れる対照にだけ CL3 の効果を加える。
    const departure = clause('leave', { kind: 'move', reason: cause === 'cost' ? 'release' : 'destroy',
      cause, selector: { relation: 'effectSource', side: 'actor', zones: ['monster'] }, to: 'graveyard' },
      { phase: cause === 'cost' ? 'activation' : 'resolution' });
    const check = clause('check', { kind: 'checkPresence', subject: 'respondedLink' }, { phase: 'resolution' });
    const response = definition(cause === 'cost' ? [departure, check] : [departure], {
      konamiId: maiden, effectKey: 'departure-control', timing: { phases: ['main1'], opportunity: 'response' },
    });
    const effects = sent.session.catalog.cards.flatMap(card => card.effects);
    const session = withEffects(sent.session, ...effects, response);
    const active = playBook({ ...sent, session }, { kind: 'activation', source: target.instanceId },
      { effect: response.effectKey });
    const departed = playBook(active, resolution);
    expect(findCard(departed, maiden).location.zone).toBe('graveyard');
    const result = playBook(departed, resolution);
    expect(result.session.nodes.at(-1)).toMatchObject({
      executable: { clauses: [{ status: 'failed', operations: [] }] },
      historical: { judgment: { status: '合法' } },
    });
    expect(result.session.state.negatedEffects).toEqual([]);
    const failed = result.session.nodes.at(-1)!.executable;
    const applied = afterVeiler.session.nodes.at(-1)!.executable;
    expectDirectRefusal(departed.session, { ...failed, clauses: applied.clauses }, 'selector-mismatch');
    const attempt = inspectAction(departed.session, resolution);
    expect(attempt.questions).toEqual([]);
    expectDraftRefusal(departed.session, answerMoveDraft(attempt.draft, select('apply')), 'draft-answer-invalid');
    const closed = checkLanding(resolveTriggers(result, [maiden]));
    expect(findCard(closed, burnish).location).toMatchObject({ zone: 'spellTrap', face: 'down' });
    for (const intent of ['commit', 'replay'] as const) {
      expect(replayAction(session, closed.session, intent)).toEqual(closed.session.state);
    }
  });
