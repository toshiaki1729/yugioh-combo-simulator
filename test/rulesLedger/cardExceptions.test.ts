import { expect, it } from 'vitest';
import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { applyNode, decodeExecutableNode, startOpening, type DeckVersion, type Selector } from '../../src/core';
import { startRouteSession, type RouteSession } from '../../src/moves';
import { entryMethods } from '../../src/ui/route/moveFormState';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, select, withEffects } from '../moves/draftScene';
import {
  activationDraft, directActivation, expectDirectRefusal, expectDraftRefusal, fieldMonster,
  prepareCard, resolution, spellTrapActivation,
} from './activationAuditScene';
import { replayAction } from './basicAuditScene';

const filler: CardData = {
  konamiId: 4028, name: 'デーモンの召喚', kinds: ['monster'], monsterTypes: ['normal'], level: 6,
};
const grave = { zone: 'graveyard', player: 'self' } as const;

function prepare(hand: readonly CardData[], deck: readonly CardData[] = [],
  extra: readonly CardData[] = []): RouteSession {
  const data = [...new Map([...hand, ...deck, ...extra, filler].map(card => [card.konamiId, card])).values()];
  const db = createCardDb({
    cards: data, version: 1, generatedAt: 'exceptions-audit',
    specialSummonList: { checkedAt: '2026-12-01', count: 0 },
  });
  const catalog = assembleCatalog(data.map(card => card.konamiId), db, { cards: [], evidence: [] }).catalog;
  const openingCards = [...hand, ...Array.from({ length: 5 - hand.length }, () => filler)];
  const counts = new Map<number, number>();
  for (const { konamiId } of [...openingCards, ...deck]) counts.set(konamiId, (counts.get(konamiId) ?? 0) + 1);
  const version: DeckVersion = {
    deckId: 'exceptions', revision: '1', registration: 'full', context: { format: 'OCG' },
    mainTotal: openingCards.length + deck.length,
    entries: { main: [...counts].map(([konamiId, copies]) => ({ konamiId, copies })),
      extra: extra.map(({ konamiId }) => ({ konamiId, copies: 1 })), side: [] },
  };
  const { opening } = valueOf(startOpening(version, {
    id: 'exceptions', method: 'specified',
    hand: openingCards.map(({ konamiId }) => ({ card: { kind: 'card', konamiId }, use: 'available' })),
  }));
  return valueOf(startRouteSession(version, opening, catalog, db.getCard));
}

const warrior: CardData = {
  konamiId: 7107, name: 'アトランティスの戦士', kinds: ['monster'], monsterTypes: ['effect'], level: 4,
};
const umiNames = [
  [4340, '海'],
  [5387, '伝説の都 アトランティス'],
  [10279, '忘却の都 レミューリア'],
  [12970, '幻煌の都 パシフィス'],
  [15293, '深海の都 マガラニカ'],
] as const;
const umiCards = umiNames.map(([konamiId, name]): CardData =>
  ({ konamiId, name, kinds: ['spell'], property: 'field' }));
const atlantis = umiCards[1];

it('[X01] binds the Atlantis search to the printed card identity', () => {
  // 公式補足で指定された印刷名を、監査用の効果定義では個別 CID で表す。
  const allowed: Selector = { zones: ['deck'], side: 'actor', konamiIds: [atlantis.konamiId] };
  const search = definition([
    clause('discard', { kind: 'move', reason: 'discard', cause: 'cost', to: 'graveyard',
      selector: { zones: ['hand'], side: 'actor', relation: 'effectSource' } }),
    clause('search', { kind: 'move', reason: 'addToHand', cause: 'effect', to: 'hand',
      selector: allowed }, { phase: 'resolution' }),
  ], { konamiId: warrior.konamiId });
  for (const differentCard of umiCards.filter(card => card !== atlantis)) {
    const ready = withEffects(prepare([warrior, filler], [atlantis, differentCard]), search);
    const source = ready.opening.hand[0].card.instanceId;
    const other = ready.state.cards.find(card =>
      card.identity.kind === 'known' && card.identity.konamiId === differentCard.konamiId)!;
    const target = ready.state.cards.find(card =>
      card.identity.kind === 'known' && card.identity.konamiId === atlantis.konamiId)!;
    const active = confirm(ready, activationDraft(ready, source));
    expect(replayAction(ready, active)).toEqual(active.state);
    expect(active.state.cards.find(card => card.instanceId === source)?.location).toEqual(grave);
    const action = inspectAction(active, resolution, question => {
      if (question.kind === 'searchName') return { kind: 'name', konamiId: atlantis.konamiId };
      if (question.kind === 'clauseStatus') return select('apply');
      return select(question.candidates[0].id);
    });
    const resolved = confirm(active, action.draft);
    const selection = action.questions.find(question =>
      question.kind === 'operand' || question.kind === 'searchName');
    expect(selection?.candidates.find(row => row.card?.instanceId === target.instanceId))
      .toMatchObject({ id: target.instanceId });
    expect(selection?.candidates.find(row => row.card?.instanceId === other.instanceId)?.diagnostic?.code)
      .toBe('selector-mismatch');
    expect(replayAction(active, resolved)).toEqual(resolved.state);
    expect(resolved.state.cards.find(card => card.instanceId === target.instanceId)?.location.zone).toBe('hand');
    expect(resolved.state.cards.find(card => card.instanceId === other.instanceId)?.location).toEqual(other.location);
    const wrong = inspectAction(active, resolution, question =>
      question.kind === 'clauseStatus' ? select('apply') : select(other.instanceId));
    expectDraftRefusal(active, wrong.draft, 'selector-mismatch');
    const [pass, resolve] = resolved.nodes.slice(active.nodes.length).map(row => row.executable);
    const state = valueOf(applyNode(active.state, pass, active.catalog));
    const [outcome] = resolve.clauses;
    const [move] = outcome.operations;
    if (move.kind !== 'move') throw new Error('Expected the search move');
    expectDirectRefusal({ ...active, state }, {
      ...resolve, clauses: [{ ...outcome, operations: [{ ...move, card: at(other) }] }],
    }, 'selector-mismatch');
  }
});

const swords = [
  { konamiId: 4354, name: '光の護封剣', property: 'normal' },
  { konamiId: 6268, name: '闇の護封剣', property: 'continuous' },
] as const;
const typhoon: CardData = { konamiId: 4909, name: 'サイクロン', kinds: ['spell'], property: 'quickPlay' };

it('[X06] [X06.PresenceGate] separates the two Swords resolutions from card cleanup', () => {
  for (const swordsCard of swords) {
    const isContinuous = swordsCard.property === 'continuous';
    const startingFace = isContinuous ? 'up' : 'down';
    const endingFace = isContinuous ? 'down' : 'up';
    const monsters: Selector = { zones: ['monster'], side: 'other', face: startingFace };
    const placement = spellTrapActivation(swordsCard.konamiId, 'hand', 'open');
    const swordsEffect = { ...placement, requiresSourceCleanup: false, clauses: [
      ...placement.clauses,
      ...(isContinuous ? [clause('present', { kind: 'checkPresence', subject: 'faceUpSourceInZone' },
        { phase: 'resolution' })] : []),
      clause('turn', { kind: 'move', selector: monsters, to: 'monster', destinationSide: 'other',
        destinationFace: endingFace, reason: 'place', cause: 'effect' },
      { phase: 'resolution', ...(isContinuous && { requiresApplied: 'present' }) }),
    ] };
    const cyclonePlacement = spellTrapActivation(typhoon.konamiId, 'hand', 'linkResponse');
    const target: Selector = { zones: ['spellTrap'], side: 'either' };
    const cyclone = { ...cyclonePlacement, requiresSourceCleanup: true, clauses: [
      ...cyclonePlacement.clauses,
      clause('pick', { kind: 'choose' }, { choices: [
        { kind: 'targets', key: 'target', selector: target, minimum: 1, maximum: 1 },
      ] }),
      clause('destroy', { kind: 'move', selector: target, to: 'graveyard', reason: 'destroy',
        cause: 'effect' }, { phase: 'resolution', subjectChoice: 'target' }),
    ] };
    const start = withEffects(prepare([{ ...swordsCard, kinds: ['spell'] }, typhoon, filler]), swordsEffect, cyclone);
    const [source, responder, monster] = start.opening.hand.map(row => row.card.instanceId);
    const ready = prepareCard(start, monster, {
      ...fieldMonster(0, 'opponent'), face: startingFace, position: isContinuous ? 'attack' : 'defense',
    });
    const active = confirm(ready, activationDraft(ready, source));
    expect(replayAction(ready, active)).toEqual(active.state);
    const response = activationDraft(active, responder, 'self', question =>
      question.kind === 'targets' ? select(source) : undefined);
    const challenged = confirm(active, response);
    expect(replayAction(active, challenged)).toEqual(challenged.state);
    const removed = confirm(challenged, inspectAction(challenged, resolution).draft);
    expect(replayAction(challenged, removed)).toEqual(removed.state);
    expect(removed.state.chain?.links[0].status).toBe('pending');
    expect(removed.state.cards.find(card => card.instanceId === source)?.location).toEqual(grave);
    const retainedOutcomes = [];
    for (const position of [active, removed]) {
      const survives = position === active;
      const draft = inspectAction(position, resolution, question => {
        if (question.kind === 'operand') return select(monster);
        if (question.kind === 'slot') return select('monster/opponent/0');
        if (question.kind === 'position') return select('defense');
      }).draft;
      const final = confirm(position, draft);
      expect(replayAction(position, final)).toEqual(final.state);
      expect(final.state.cards.find(card => card.instanceId === monster)?.location)
        .toMatchObject({ face: isContinuous && !survives ? startingFace : endingFace });
      expect(final.state.cards.find(card => card.instanceId === source)?.location.zone)
        .toBe(survives ? 'spellTrap' : 'graveyard');
      const resolve = final.nodes.slice(position.nodes.length).find(row =>
        row.executable.lifecycle.kind === 'resolve')!.executable;
      expect(resolve.clauses.at(-1)?.status).toBe(isContinuous && !survives ? 'skipped' : 'applied');
      if (isContinuous) expect(resolve.clauses[0].status).toBe(survives ? 'applied' : 'failed');
      if (survives) retainedOutcomes.push(...resolve.clauses);
      if (isContinuous && !survives) {
        expectDirectRefusal(removed, { ...resolve, clauses: retainedOutcomes }, 'clause-outcome-invalid');
      }
    }
  }
});

it('[X06.AttackLock] [X07.BattleFlip] [X07.Swordsman] keeps the named battle actions outside the first-turn editor', () => {
  const swordsman: CardData = {
    konamiId: 6179, name: 'ミスティック・ソードマン ＬＶ６', kinds: ['monster'], monsterTypes: ['effect'], level: 6,
  };
  const parasite: CardData = {
    konamiId: 4769, name: '寄生虫パラサイド', kinds: ['monster'], monsterTypes: ['flip', 'effect'], level: 2,
  };
  const effect = definition([], { konamiId: swordsman.konamiId, timing: { opportunity: 'open', phases: ['battle'] } });
  const start = withEffects(prepare([swordsman, parasite, { ...swords[0], kinds: ['spell'] }, filler]), effect);
  const [source, target, shield] = start.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(start, source, fieldMonster(0)), target,
    { ...fieldMonster(0, 'opponent'), face: 'down', position: 'defense' }),
  shield, { zone: 'spellTrap', slot: 0, player: 'opponent', controller: 'opponent',
    face: 'up', position: 'spellTrap', occurrenceId: 'occurrence:shield' });
  const owned = { ...ready, state: { ...ready.state, cards: ready.state.cards.map(card =>
    card.instanceId === target ? { ...card, owner: 'self' as const } : card) } };
  const direct = directActivation(owned.state, source, effect);
  expectDirectRefusal(owned, direct, 'effect-timing-invalid');
  expectDirectRefusal(owned, { ...direct, phase: 'battle' }, 'history-phase-invalid');
  expect(decodeExecutableNode({ ...direct, lifecycle: { kind: 'attack', attacker: source, target } }).ok).toBe(false);
  expectDraftRefusal(owned, activationDraft(owned, source), 'effect-timing-invalid');
  expect(Object.values(entryMethods).flat()).toEqual([
    'normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link',
  ]);
});

it('[X04.RelatedExtraDeck] cannot enter either Neos End Phase return', () => {
  const fusionMonsters = [
    { konamiId: 7177, name: 'Ｅ・ＨＥＲＯ マグマ・ネオス' },
    { konamiId: 7442, name: 'Ｅ・ＨＥＲＯ ストーム・ネオス' },
  ];
  for (const monster of fusionMonsters) {
    const effect = definition([], { konamiId: monster.konamiId, timing: { opportunity: 'open', phases: ['end'] } });
    const start = withEffects(prepare([], [], [
      { ...monster, kinds: ['monster'], monsterTypes: ['fusion', 'effect'] },
    ]), effect);
    const source = start.opening.remaining.extra[0].instanceId;
    const ready = prepareCard(start, source, fieldMonster(0));
    const node = directActivation(ready.state, source, effect);
    expectDraftRefusal(ready, activationDraft(ready, source), 'effect-timing-invalid');
    expectDirectRefusal(ready, node, 'effect-timing-invalid');
    expectDirectRefusal(ready, { ...node, phase: 'end' }, 'history-phase-invalid');
    expect(decodeExecutableNode({ ...node, lifecycle: { kind: 'enterEndPhase' } }).ok).toBe(false);
  }
});
