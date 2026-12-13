import { expect } from 'vitest';
import { applyNode, MAIN_MONSTER_ZONE_COUNT, type CardDefinition, type ClauseOutcome, type EffectDefinition, type ExecutableNode,
  type GameState, type InstanceId, type Selector } from '../../src/core';
import { commitMoveDraft, type DraftAnswer, type DraftQuestion, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, select, selectorChoice } from '../moves/draftScene';
import { directActivation, directNode, fieldSpellTrap, spellTrapActivation } from './activationAuditScene';
import { field, hand, id, main, prepare } from './summonAuditScene';

export type ClauseOperation = ClauseOutcome['operations'][number];

export const fields = ['monster', 'extraMonster'] as const;
export const selfField = { side: 'actor', zones: fields } as const;
export const selfHand = { side: 'actor', zones: ['hand'] } as const;
export const opponentField = { side: 'other', zones: fields } as const;
export const targetChoice = (selector: Selector, key = 'target') =>
  ({ kind: 'targets' as const, key, selector, minimum: 1, maximum: 1 });

export function withCardDefinition(route: RouteSession, name: string, facts: Partial<CardDefinition>,
  effects: EffectDefinition[] = []) {
  const card = route.state.cards.find(entry => entry.instanceId === id(name))!;
  if (card.identity.kind !== 'known') throw Error('Expected a known prepared card');
  const { konamiId } = card.identity;
  return { ...route, catalog: { ...route.catalog, cards: route.catalog.cards.map(entry =>
    entry.konamiId !== konamiId ? entry : { ...entry, ...facts, effects: effects.map(effect =>
      ({ ...effect, konamiId })) }) } };
}

export function getNamedCard(route: RouteSession, name: string) {
  const card = route.state.cards.find(entry => entry.instanceId === id(name))!;
  if (card.identity.kind !== 'known') throw Error('Expected a known prepared card');
  const { konamiId } = card.identity;
  return route.catalog.cards.find(entry => entry.konamiId === konamiId)!;
}

export function setTrapEffect(clauses: EffectDefinition['clauses'], selector: Selector) {
  return definition([
    clause('flip', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
      selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' } }),
    clause('choose', { kind: 'choose' }, { choices: [targetChoice(selector)] }),
    ...clauses,
  ], { domain: 'spellTrap', requiresSourceCleanup: true,
    timing: { phases: ['main1'], opportunity: ['open', 'response'] } });
}

export function normalTrap(route: RouteSession, name: string, effect: EffectDefinition) {
  const updated = withCardDefinition(route, name, { attributes: { kinds: ['trap'] } }, [effect]);
  return { ...updated, state: { ...updated.state, turn: 2,
    cards: updated.state.cards.map(card => card.instanceId === id(name) ? { ...card, setTurn: 1 } : card) } };
}

export function boundReturn(destination: 'hand' | 'extra', selector: Selector = selfField, key = 'return') {
  return clause(key, { kind: 'move', reason: 'return', cause: 'effect', selector, to: destination,
    ...(destination === 'extra' && { destinationFace: 'down' }) },
  { phase: 'resolution', subjectChoice: 'target' });
}

export function activateNamed(route: RouteSession, name: string, target?: string,
  actor: 'self' | 'opponent' = 'self') {
  return inspectAction(route, { kind: 'activation', source: id(name), actor }, question => {
    if (question.kind === 'targets' && target) return select(id(target));
    if (question.kind === 'face') return select('up');
    if (question.kind === 'slot') return select(question.candidates[0].id);
  });
}

export function resolveNamed(route: RouteSession, answer?: (question: DraftQuestion) => DraftAnswer,
  slot = 'monster/self/2') {
  return inspectAction(route, { kind: 'resolution' }, question => {
    if (question.kind === 'slot') return select(slot);
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'face') return select('up');
    return answer?.(question);
  });
}

export function getDirectPass(route: RouteSession) {
  const { chain, window } = route.state;
  if (!window) return route.state;
  const actor = chain!.links.at(-1)!.link.actor;
  return valueOf(applyNode(route.state, directNode(route.state, { kind: 'pass', window }, actor),
    route.catalog, 'commit'));
}

export function directResolve(route: RouteSession, clauses: readonly ClauseOutcome[],
  processing?: ExecutableNode['processing']) {
  const state = getDirectPass(route);
  const { link } = [...state.chain!.links].reverse().find(row => row.status === 'pending')!;
  if (link.effect.kind) throw Error('Expected a defined effect');
  const node = directNode(state, { kind: 'resolve', chainId: link.chainId, linkId: link.id }, link.actor,
    { rules: '1', evaluator: '7', definitions: [link.effect] }, 'node:audit-resolution');
  const before = structuredClone(state);
  const result = applyNode(state, { ...node, clauses, ...(processing && { processing }) }, route.catalog, 'commit');
  expect(state).toEqual(before);
  return result;
}

export function applied(clauseKey: string, ...operations: ClauseOperation[]): ClauseOutcome {
  return { clauseKey, phase: 'resolution', status: 'applied', choices: [], operations };
}

export function failed(clauseKey: string, ...operations: ClauseOperation[]): ClauseOutcome {
  return { ...applied(clauseKey, ...operations), status: 'failed', code: 'clause-failed',
    reason: '処理を行いませんでした。' };
}

export function readZone(state: GameState, instance: InstanceId) {
  return state.cards.find(row => row.instanceId === instance)!.location.zone;
}

export function coverResolution(route: RouteSession, reply: ReturnType<typeof resolveNamed>) {
  const composed = confirm(route, reply.draft);
  const group = composed.nodes.slice(route.nodes.length);
  const resolve = group.find(row => row.executable.lifecycle.kind === 'resolve')!;
  let state = route.state;
  for (const row of group) {
    const direct = applyNode(state, row.executable, route.catalog, 'commit');
    state = valueOf(direct);
    if (row === resolve) expect(direct).toMatchObject({ judgment: { status: '合法' } });
  }
  expect(state).toEqual(composed.state);
  expect(resolve.historical.judgment.status).toBe('合法');
  return { composed, node: resolve.executable };
}

export function preparedActivation(route: RouteSession, name: string, target: string) {
  const effect = getNamedCard(route, name).effects[0];
  const attempt = activateNamed(route, name, target);
  const result = commitMoveDraft(route, attempt.draft);
  const reference = at(route.state.cards.find(card => card.instanceId === id(name))!);
  const node = directActivation(route.state, id(name), effect, 'self', [
    ...(effect.domain === 'spellTrap' && reference.location.zone === 'spellTrap' ? [{
      ...applied('flip', { kind: 'move', card: reference, reason: 'place', cause: 'rule',
        to: { ...reference.location, face: 'up' } }),
      phase: 'activation' as const,
    }] : []),
    { ...applied('choose'), phase: 'activation',
      choices: [{ kind: 'targets', choiceKey: 'target', cards: [id(target)] }] },
  ]);
  const direct = applyNode(route.state, node, route.catalog, 'commit');
  return { result, direct, questions: attempt.questions };
}

export function monsterRelief(isFusion: boolean) {
  const target = isFusion ? 'Ｅ・ＨＥＲＯ フレイム・ウィングマン' : 'デーモンの召喚';
  const occupants = ['青眼の白龍', 'ブラック・マジシャン', '真紅眼の黒竜', '暗黒騎士ガイア'];
  expect(occupants).toHaveLength(MAIN_MONSTER_ZONE_COUNT - 1);
  const ready = prepare(
    { name: 'モンスターレリーフ', location: fieldSpellTrap(0, 'down'), types: [] },
    { name: target, location: field(target, main(0)),
      types: isFusion ? ['fusion', 'effect'] : ['normal'] },
    { name: 'アレキサンドライドラゴン', location: hand, types: ['normal'], level: 4 },
    ...occupants.map((name, index) => ({
      name, location: field(name, main(index + 1)), types: ['normal' as const],
    })),
  );
  const summonable = { ...selfHand, attributes: { level: 4, kinds: ['monster'] } } as const;
  const route = normalTrap(ready, 'モンスターレリーフ', {
    ...setTrapEffect([boundReturn('hand'), clause('summon',
      { kind: 'summon', method: 'special', selector: summonable }, {
        phase: 'resolution', requiresApplied: 'return',
        choices: [selectorChoice('hand-monster', summonable)],
      })], selfField),
    conditions: [{ kind: 'present', selector: summonable, minimum: 1 }],
  });
  return { route, target };
}

export function dragonmaidRelaxation(hasMainDeckTarget: boolean) {
  const source = 'ドラゴンメイド・リラクゼーション';
  const fusion = 'ドラゴンメイド・ハスキー';
  const mainDeck = 'ドラゴンメイド・ナサリー';
  const opposingTrap = '強制脱出装置';
  const initial = prepare(
    { name: source, location: fieldSpellTrap(0, 'down'), types: [] },
    { name: fusion, location: field(fusion, main(0)), types: ['fusion', 'effect'] },
    ...(hasMainDeckTarget ? [{
      name: mainDeck, location: field(mainDeck, main(1)), types: ['effect' as const],
    }] : []),
    { name: opposingTrap, location: fieldSpellTrap(0, 'down', 'opponent'), types: [], owner: 'opponent' },
  );
  const targets = { ...selfField, konamiIds: (hasMainDeckTarget ? [fusion, mainDeck] : [fusion])
    .map(name => getNamedCard(initial, name).konamiId) };
  const backRow = { side: 'other', zones: ['spellTrap', 'fieldSpell'] } as const;
  const tail = clause('return-opposing', {
    kind: 'move', reason: 'return', cause: 'effect', selector: backRow, to: 'hand',
  }, { phase: 'resolution', requiresApplied: 'return', choices: [selectorChoice('opposing', backRow)] });
  // 発動時に選んだ 2 つ目の「●」だけを調べます。
  const route = normalTrap(withCardDefinition(initial, opposingTrap, { attributes: { kinds: ['trap'] } }),
    source, { ...setTrapEffect([boundReturn('hand'), tail], targets), requiresSourceCleanup: false });
  return { route, source, fusion, mainDeck, opposingTrap };
}

export function openMaterialSpell(route: RouteSession, name: string, method: 'fusion' | 'ritual',
  summonable: Selector, material: Selector, count: number) {
  const spell = spellTrapActivation(getNamedCard(route, name).konamiId, 'hand', 'open');
  const effect = { ...spell, requiresSourceCleanup: true, clauses: [...spell.clauses,
    clause('bring', { kind: 'summon', method, selector: summonable,
      materials: { choiceKey: 'materials', to: 'graveyard' } },
    { phase: 'resolution', choices: [{ kind: 'cards' as const, key: 'materials',
      selector: material, minimum: count, maximum: count }] }),
  ] };
  const prepared = withCardDefinition(route, name, { attributes: { kinds: ['spell'] } }, [effect]);
  return confirm(prepared, activateNamed(prepared, name).draft);
}
