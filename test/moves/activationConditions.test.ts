import { expect, it } from 'vitest';
import { applyNode, isCardActivation, startOpening, type Condition, type ClauseAction } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, listDraftEffects, readMoveDraft, startMoveDraft,
  startRouteSession, type RouteSession } from '../../src/moves';
import { catalog, getEffect } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { specify } from '../core/helpers/reducerBoards';
import { academy, burnish, deck, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { activating, clause, definition, question, select, selectorChoice, withEffects } from './draftScene';
import { instance, play } from './routeChoices';
import { inspectAction, orderTriggers, requestOtherTriggers } from './chainScene';
import { scene } from './scene';

function academyOpening(monster = medius) {
  const { opening } = valueOf(startOpening(deck, specify([{ kind: 'card', konamiId: academy },
    { kind: 'card', konamiId: monster }, { kind: 'card', konamiId: burnish },
    { kind: 'unregistered' }, { kind: 'unregistered' }])));
  return valueOf(startRouteSession(deck, opening, catalog, () => undefined));
}

function chooseEffect(route: RouteSession, cid: number, effectKey: string) {
  const draft = startMoveDraft({ kind: 'activation', source: instance(route, cid) });
  const candidate = question(route, draft).candidates.find(row => row.effect?.effectKey === effectKey)!;
  return { candidate, draft: answerMoveDraft(draft, select(candidate.id)) };
}

it('refuses Academy ② in hand before costs and offers only hand operands after card activation', () => {
  const start = academyOpening();
  const before = structuredClone(start.state);
  const denied = chooseEffect(start, academy, 'declare-and-search');
  const diagnostic = { code: 'activation-condition-unmet', status: '条件を満たさない',
    reason: '「神芸学都アルトメギア」がフィールドゾーンに表側表示で存在しないため、この効果は発動できません。' };
  expect(denied.candidate).toMatchObject({ isCardActivation: false, diagnostic });
  for (const read of [readMoveDraft, commitMoveDraft]) {
    expect(read(start, denied.draft)).toMatchObject({ kind: 'refusal', diagnostic, draft: denied.draft });
  }
  expect(start.state).toEqual(before);
  expect(start.nodes).toHaveLength(0);
  const source = instance(start, academy);
  const active = play(start, { kind: 'activation', source }, { effect: 'activate-field-spell',
    cards: { 'check-face-up-activation': source } });
  expect(active.nodes.at(-1)!.historical.summary).toBe('神芸学都アルトメギアを発動しました。');
  expect(active.state.window?.kind).toBe('link');
  const ready = play(active, { kind: 'resolution' });
  expect(ready.nodes.find(row => row.executable.lifecycle.kind === 'resolve')!.historical.summary)
    .toBe('神芸学都アルトメギアの発動を処理しました。');
  expect(ready.state.cards.find(card => card.instanceId === source)?.location).toMatchObject({ zone: 'fieldSpell', face: 'up' });
  const allowed = chooseEffect(ready, academy, 'declare-and-search');
  expect(allowed.candidate.diagnostic).toBeUndefined();
  const cost = question(ready, allowed.draft);
  expect(cost).toMatchObject({ kind: 'operand', action: 'move', clauseKey: 'discard' });
  expect(cost.candidates.map(row => row.card?.location.zone)).toEqual(Array(4).fill('hand'));
  expect(cost.candidates.map(row => row.id)).not.toContain(source);
  const discard = instance(ready, burnish);
  expect(cost.candidates.find(row => row.id === discard)).toMatchObject({ match: 'matches' });
  expect(cost.candidates.find(row => row.id === start.opening.hand[3].card.instanceId))
    .toMatchObject({ match: 'informationMissing', diagnostic: { code: 'selector-fact-unknown' } });
  expect(question(ready, answerMoveDraft(allowed.draft, select(discard))).kind).toBe('declareName');
});

it('checks the recorded Academy declaration on the pre-cost board', () => {
  const start = academyOpening(litera);
  const normal = play(start, { kind: 'procedure', procedure: 'normal' },
    { source: instance(start, litera), slot: 0 });
  const source = instance(normal, academy);
  const active = play(normal, { kind: 'activation', source }, { effect: 'activate-field-spell',
    cards: { 'check-face-up-activation': source } });
  const route = play(active, { kind: 'resolution' });
  const before = structuredClone(route.state);
  const declare = (konamiId: number) => {
    const { draft } = inspectAction(route, { kind: 'activation', source }, q => {
      if (q.kind === 'effect') return select(q.candidates.find(row =>
        row.effect?.effectKey === 'declare-and-search')!.id);
      if (q.kind === 'operand') return select(instance(route, burnish));
      if (q.kind === 'declareName') return { kind: 'name', konamiId };
      if (q.kind === 'windowTiming') return select('pass');
    });
    return commitMoveDraft(route, draft);
  };
  expect(declare(litera)).toMatchObject({ kind: 'refusal', diagnostic: {
    status: '条件を満たさない', code: 'activation-condition-unmet',
    reason: '発動条件を満たしていないため、「神芸学都アルトメギア」の効果は発動できません。' } });
  expect(route.state).toEqual(before);
  const accepted = declare(graflare);
  expect(accepted.kind).toBe('complete');
  if (accepted.kind === 'complete') expect(accepted.session.nodes.at(-1)!.historical.judgment)
    .toMatchObject({ status: '合法', finding: { code: 'binding-complete' } });
});

it('refuses Medius ② on the field at effect selection', () => {
  const start = academyOpening();
  const source = instance(start, medius);
  const normal = play(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const { draft, candidate } = chooseEffect(normal, medius, 'return-and-revive');
  expect(candidate.isCardActivation).toBe(false);
  expect(readMoveDraft(normal, draft)).toMatchObject({ kind: 'refusal', diagnostic: {
    code: 'activation-condition-unmet', reason: '「無垢なる者 メディウス」が墓地に存在しないため、この効果は発動できません。' } });
});

it('limits a cost with an explicit card choice to the operand zones', () => {
  const hand = { side: 'actor', zones: ['hand'] } as const;
  const action = { kind: 'move', reason: 'discard', cause: 'cost', to: 'graveyard', selector: hand } as const;
  const entry = clause('discard', action, { choices: [
    selectorChoice('card', { ...hand, zones: ['deck', 'hand'] })] });
  const route = withEffects(scene(), definition([entry]));
  const draft = activating(route);
  const chosen = answerMoveDraft(draft, select(question(route, draft).candidates[0].id));
  expect(question(route, chosen).candidates.map(row => row.id)).toEqual(route.opening.hand.map(row => row.card.instanceId));
});

it.each([
  [academy, 'activate-field-spell', 'hand'], [burnish, 'place-or-search', 'hand'],
  [burnish, 'place-or-search', 'set'], [maecenas, 'recruit-and-protect', 'set'],
  [13631, 'negate-monster', 'hand'], [13631, 'negate-monster', 'set'],
] as const)('flags card activation %s/%s from %s', (cid, key, origin) => {
  const base = scene([cid, 90001, 90002, 90003, 90004]);
  let route = { ...base, catalog };
  const source = instance(route, cid);
  if (origin === 'set') route = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 0 });
  const { candidate } = chooseEffect(route, cid, key);
  expect(candidate).toMatchObject({ isCardActivation: true, effect: { printedLabel: getEffect(cid, key).printedLabel } });
});

it('classifies placement by its phase, source, reason, cause, destination and face across changed keys and CIDs', () => {
  const action = { kind: 'move', selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' },
    reason: 'place', cause: 'rule', to: 'spellTrap' } as const;
  for (const [cid, key] of [[90002, 'first'], [90003, 'second']] as const) {
    const placements: [ClauseAction, 'activation' | 'resolution', boolean][] = [
      [action, 'activation', true], [{ ...action, destinationFace: 'up', to: 'fieldSpell' }, 'activation', true],
      [{ ...action, destinationFace: 'down' }, 'activation', false], [action, 'resolution', false],
      [{ ...action, selector: { ...action.selector, relation: undefined } }, 'activation', false],
      [{ ...action, reason: 'send' }, 'activation', false], [{ ...action, cause: 'effect' }, 'activation', false],
      [{ ...action, to: 'monster' }, 'activation', false],
    ];
    for (const [move, phase, flag] of placements) {
      const effect = definition([clause(key, move, { phase })], { domain: 'spellTrap', effectKey: key, konamiId: cid });
      const route = withEffects(scene(), effect);
      const card = route.state.cards.find(row => row.instanceId === instance(route, cid))!;
      expect(listDraftEffects(route, card, 'self').map(row => row.isCardActivation)).toEqual([flag]);
      expect(isCardActivation(effect)).toBe(flag);
    }
  }
});

it.each(['summoned', 'hand'])('keeps the %s trigger with an unknown condition selectable and activatable', origin => {
  const conditions: Condition[] = [{ kind: 'absent', selector: { side: 'other', zones: ['hand'] } }];
  const effect = definition([], { conditions, timing: { phases: ['main1'], opportunity: 'trigger' } });
  const start = withEffects(scene(), effect);
  const [summoned, other] = start.state.cards;
  const action = inspectAction(start, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? summoned.instanceId : 'monster/self/0'));
  const source = origin === 'summoned' ? summoned.instanceId : other.instanceId;
  const route = orderTriggers(start, origin === 'summoned' ? action : requestOtherTriggers(start, action), source);
  expect(route.state.pendingTriggers).toHaveLength(1);
  const active = play(route, { kind: 'activation', source });
  const { executable, historical } = active.nodes.at(-1)!;
  expect(historical.judgment).toMatchObject({ status: '合法',
    finding: { code: 'binding-complete' } });
  const legacy = { ...executable, versions: { ...executable.versions, evaluator: '6' } };
  expect(applyNode(route.state, legacy, route.catalog, 'replay')).toMatchObject({ ok: true,
    judgment: { status: '情報不足', finding: { code: 'activation-zone-unknown' } } });
});
