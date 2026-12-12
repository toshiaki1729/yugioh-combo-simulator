import { describe, expect, it } from 'vitest';
import { applyNode, checkEffectSummonForm, getExpectedUsageTransitions, queryResponseEligibility, startOpening, type ChainLink,
  type EffectDefinition, type ExecutableNode, type ClauseAction, type EffectClause, type Selector, type GameState, type InstanceId, type Location,
  type Player } from '../../src/core';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { commitMoveDraft, getRouteArchive, startRouteSession, type DraftAnswer, type DraftQuestion, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { ash, impermanence, ogre, query, respond, scene as handTrapScene, section, send }
  from '../core/helpers/handTrapScene';
import { at, clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { inspectAction } from '../moves/chainScene';
import { activationDraft, directActivation, fieldMonster, fieldSpellTrap, prepareCard,
  prepareTriggerEvent } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const catalog = valueOf(loadAuthoredCatalog());
const forest = { zone: 'fieldSpell', player: 'self', controller: 'self', position: 'spellTrap',
  face: 'up', occurrenceId: 'occurrence:academy' } as const;
const ownGraveyard = { zone: 'graveyard', player: 'self' } as const;

function poolRows(cid: number, key: string, revision: string) {
  const row = `C86.${cid}.${key}.r${revision}`;
  return `[${row}.activation] [${row}]`;
}

function authoredScene(hand: number[], deck: number[]): RouteSession {
  const initial = scene(hand, deck);
  return { ...initial, catalog: { ...catalog, cards: [...catalog.cards,
    ...initial.catalog.cards.filter(card => !catalog.cards.some(row => row.konamiId === card.konamiId)),
  ] } };
}

function effect(cid: number, key: string) {
  return catalog.cards.find(row => row.konamiId === cid)!.effects.find(row => row.effectKey === key)!;
}

function attempt(route: RouteSession, source: InstanceId, ability: EffectDefinition,
  choose?: (prompt: DraftQuestion) => DraftAnswer | undefined,
  clauses?: ExecutableNode['clauses']) {
  const before = structuredClone(route.state);
  const draft = activationDraft(route, source, 'self', prompt => prompt.kind === 'effect'
    ? select(prompt.candidates.find(row => row.effect?.effectKey === ability.effectKey)!.id)
    : choose?.(prompt));
  const composed = commitMoveDraft(route, draft);
  const recorded = composed.kind === 'complete' && composed.session.nodes.at(-1)?.executable;
  const node = directActivation(route.state, source, ability, 'self', clauses || (recorded
    ? recorded.clauses : []));
  if (node.lifecycle.kind !== 'activate') throw Error('Expected activation');
  const { link } = node.lifecycle;
  node.usageTransitions = ability.usage.flatMap(policy =>
    getExpectedUsageTransitions(route.state, node, ability, policy, true, link.source, link) ?? []);
  const direct = applyNode(route.state, recorded || node, route.catalog);
  expect(route.state).toEqual(before);
  return { direct, composed, node: recorded || node };
}

function trigger(route: RouteSession, source: InstanceId, ability: EffectDefinition,
  method?: 'normal' | 'special' | 'discard' | 'destroy') {
  const card = route.state.cards.find(row => row.instanceId === source)!;
  const window = { kind: 'afterProcedure', id: 'window:authored-trigger' } as const;
  return { ...route, state: { ...route.state, window,
    windowEvents: method ? [prepareTriggerEvent(window, card, method)] : [],
    pendingTriggers: [{ source: at(card), effect: reference(ability) }] } };
}

function expectPoolRefusal(result: ReturnType<typeof attempt>) {
  const diagnostic = { code: 'activation-applicability-unmet' };
  expect(result.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
  expect(result.composed).toMatchObject({ kind: 'refusal', diagnostic });
}

function cycloneChain(initial: RouteSession, monsters: readonly InstanceId[],
  goblin: InstanceId, cyclone: InstanceId, academy: InstanceId): RouteSession {
  const field = monsters.reduce((route, id, slot) =>
    prepareCard(route, id, fieldMonster(slot)), initial);
  const spells = prepareCard(prepareCard(prepareCard(field, academy, forest),
    goblin, fieldSpellTrap(0, 'up')), cyclone, fieldSpellTrap(0, 'up', 'opponent'), 0);
  const chainId = 'chain:cyclone' as const;
  const links = [goblin, cyclone].map((id, index) => {
    const source = at(spells.state.cards.find(row => row.instanceId === id)!);
    const actor = index === 0 ? 'self' as const : 'opponent' as const;
    return { status: 'pending' as const, link: {
      id: `link:cyclone-${index}` as const, committedAt: `node:cyclone-${index}` as const,
      chainId, number: index + 1, source, actor,
      effect: reference(definition([], { konamiId: index === 0 ? 4895 : 4909, domain: 'spellTrap' })),
    }, ...(index === 1 && { activationChoices: [{ clauseKey: 'target', choices: [
      { kind: 'targets' as const, choiceKey: 'card', cards: [academy] },
    ] }] }) };
  });
  const window = { kind: 'link', id: 'window:cyclone', chainId, linkId: links[1].link.id } as const;
  return { ...spells, state: { ...spells.state, window, chain: { id: chainId, links } } };
}

function graflareTargetBoard() {
  const initial = authoredScene([21421, 21422, 21420, 4895, 4909], [21465, 5914, 5914]);
  const [graflare, litera, finemelt, goblin, cyclone, academy, own, opposing] = initial.state.cards;
  const chain = cycloneChain(initial, [graflare.instanceId, litera.instanceId, finemelt.instanceId],
    goblin.instanceId, cyclone.instanceId, academy.instanceId);
  const compulsory = { konamiId: 5914, name: '強制脱出装置', aliases: [], revision: '1',
    attributes: { kinds: ['trap'] as const }, effects: [], evidenceIds: [] };
  const catalogued = { ...chain, catalog: { ...chain.catalog, cards: [...chain.catalog.cards, compulsory] } };
  const board = prepareCard(prepareCard(catalogued, own.instanceId, fieldSpellTrap(1, 'down')),
    opposing.instanceId, fieldSpellTrap(1, 'down', 'opponent'));
  return { board, graflare, litera, finemelt, own, opposing };
}

function fillField(state: GameState, player: Player): GameState {
  const placements: [number, Location][] = [
    [21419, fieldMonster(0, player)], [21421, fieldMonster(1, player)],
    [21422, fieldMonster(2, player)], [21420, fieldMonster(3, player)],
    [21443, fieldMonster(4, player)], [21469, fieldSpellTrap(0, 'down', player)],
    [21486, fieldSpellTrap(1, 'down', player)], [13631, fieldSpellTrap(2, 'down', player)],
    [21486, fieldSpellTrap(3, 'down', player)], [13631, fieldSpellTrap(4, 'down', player)],
    [21465, { ...forest, player, controller: player, occurrenceId: `occurrence:full-${player}` }],
  ];
  const cards = placements.flatMap(([konamiId, location], index) =>
    state.cards.some(card => card.location.zone === location.zone
      && 'controller' in card.location && card.location.controller === player
      && (!('slot' in location) || ('slot' in card.location && card.location.slot === location.slot)))
      ? [] : [{ instanceId: `instance:full-${player}-${index}` as const, owner: player, location,
        identity: { kind: 'known' as const, konamiId }, knownTo: ['self', 'opponent'] as const }]);
  return { ...state, cards: [...state.cards, ...cards] };
}

describe('artmage.json', () => {
  it('[C86.21419.on-summon.r3.activation] [C86.21419.on-summon.r3] requires a Deck monster for one of the two resolution choices', () => {
    const ability = effect(21419, 'on-summon');
    const check = (candidate: number) => {
      const scene = authoredScene([21419, 21465, 90001, 90002, 90003], [candidate]);
      const source = scene.state.cards[0].instanceId;
      return attempt(trigger(prepareCard(scene, source, fieldMonster(0)), source, ability, 'normal'), source, ability);
    };
    expect(check(21423).direct.ok).toBe(true);
    expect(check(21423).composed.kind).toBe('complete');
    expectPoolRefusal(check(12950));
  });

  it('[C86.21419.return-and-revive.r1.activation] [C86.21419.return-and-revive.r1] checks a returnable monster before reviving', () => {
    const ability = effect(21419, 'return-and-revive');
    const goblin = { konamiId: 4895, name: '成金ゴブリン', aliases: [], revision: '1',
      attributes: { kinds: ['spell'] as const }, effects: [], evidenceIds: [] };
    const check = (candidate: number) => {
      const scene = authoredScene([21419, candidate, 21465, 21469, 21486], [12950]);
      const source = scene.state.cards[0].instanceId;
      const board = prepareCard({ ...scene, catalog: { ...scene.catalog,
        cards: [...scene.catalog.cards, goblin] } }, source, ownGraveyard);
      return attempt(board, source, ability);
    };
    const legal = check(12753);
    expect(legal.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(legal.composed.kind).toBe('complete');
    expectPoolRefusal(check(4895));
  });

  it('[C86.21423.search-spell-trap.r2.activation] [C86.21423.search-spell-trap.r2] excludes the Deck copy whose name is in the Graveyard', () => {
    const ability = effect(21423, 'search-spell-trap');
    const check = (graveyard: number) => {
      const scene = authoredScene([21423, graveyard, 90001, 90002, 90003], [21465]);
      const [source, other] = scene.state.cards;
      const prepared = prepareCard(prepareCard(scene, source.instanceId, ownGraveyard),
        other.instanceId, ownGraveyard);
      return attempt(trigger(prepared, source.instanceId, ability, 'discard'), source.instanceId, ability);
    };
    const legal = check(21469);
    expect(legal.direct.ok).toBe(true);
    expect(legal.composed.kind).toBe('complete');
    expectPoolRefusal(check(21465));
  });

  it('[C86.21423.fusion-summon.r2.activation] refuses the Beast without a Fusion Monster in the Extra Deck', () => {
    const ability = effect(21423, 'fusion-summon');
    const scene = authoredScene([21423, 21419, 90001, 90002, 90003], [12950]);
    const source = scene.state.cards[0].instanceId;
    const result = attempt(prepareCard(scene, source, fieldMonster(0)), source, ability);
    expectPoolRefusal(result);
  });

  it('[C86.21443.change-position.r1.activation] [C86.21443.change-position.r1] [C86.21443.change-position.r1.clause:target] distinguishes a valid monster from a Link target', () => {
    const ability = effect(21443, 'change-position');
    const initial = authoredScene([21443, 21419, 90001, 90002, 90003], [12950]);
    const [source, target] = initial.state.cards;
    const choice = (prompt: DraftQuestion) => prompt.kind === 'targets' ? select(target.instanceId) : undefined;
    const route = prepareCard(prepareCard(initial, source.instanceId, fieldMonster(0)),
      target.instanceId, fieldMonster(0, 'opponent'));
    const accepted = attempt(route, source.instanceId, ability, choice);
    expect(accepted.direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応',
      finding: { code: 'activation-applicability-unsupported' } } });
    const link = { ...route, state: { ...route.state, cards: route.state.cards.map(card =>
      card.instanceId === target.instanceId ? { ...card, identity: { kind: 'known' as const, konamiId: 90101 } } : card) } };
    const refused = attempt(link, source.instanceId, ability, choice, accepted.node.clauses);
    expect(refused.direct).toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(refused.composed).toMatchObject({ kind: 'refusal' });
  });

  it('[C86.21443.negate-and-destroy.r1.clause:negate] [C86.21443.negate-and-destroy.r1] [C86.21443.negate-and-destroy.r1.activation] negates the immediately preceding opposing field link', () => {
    const ability = effect(21443, 'negate-and-destroy');
    const start = authoredScene([21443, 21421, 21422, 21469, 13631], []);
    const [source, firstRace, secondRace, spell, trap] = start.state.cards;
    const populated = [source, firstRace, secondRace].reduce((route, card, slot) =>
      prepareCard(route, card.instanceId, fieldMonster(slot)), start);
    let ready = prepareCard(populated, spell.instanceId, fieldSpellTrap(0, 'up'));
    ready = prepareCard(ready, trap.instanceId, fieldSpellTrap(0, 'up', 'opponent'));
    const chainId = 'chain:diactorus' as const;
    const links = [spell, trap].map((card, index) => {
      const located = at(ready.state.cards.find(row => row.instanceId === card.instanceId)!);
      if (located.location.zone !== 'spellTrap') throw Error('Expected a Spell & Trap Zone');
      const actor = index === 0 ? 'self' as const : 'opponent' as const;
      const link: ChainLink = { id: `link:previous-${index}`, chainId, number: index + 1,
        committedAt: `node:previous-${index}`, actor, source: located,
        effect: reference(index === 0 ? effect(21469, 'place-or-search') : effect(13631, 'negate-monster')) };
      return { link, status: 'pending' as const, activationPlacement: located.location };
    });
    const window = { kind: 'link', id: 'window:previous', chainId, linkId: links[1].link.id } as const;
    const route: RouteSession = { ...ready, state: { ...ready.state, window, chain: { id: chainId, links } } };
    const full = attempt({ ...route, state: fillField(route.state, 'self') }, source.instanceId, ability);
    expect(full.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(full.composed.kind).toBe('complete');
    const response = attempt(route, source.instanceId, ability);
    expect(response.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(response.composed.kind).toBe('complete');
    if (response.composed.kind !== 'complete') throw Error('Expected Diactorus on the chain');
    const active = response.composed.session;
    const resolved = inspectAction(active, { kind: 'resolution' }, question => {
      if (question.kind === 'manualClause') return select('finish');
      if (question.kind === 'manualNotes') return { kind: 'notes',
        notes: { playerChoice: '直前の発動を無効にします。', evidenceNote: '効果の適用を確認しました。' } };
    });
    const committed = commitMoveDraft(active, resolved.draft);
    if (committed.kind !== 'complete') throw Error(JSON.stringify(committed));
    const [pass, resolve] = committed.session.nodes.slice(active.nodes.length);
    const board = valueOf(applyNode(active.state, pass.executable, active.catalog));
    expect(valueOf(applyNode(board, resolve.executable, active.catalog)).chain?.links[1].status)
      .toBe('activationNegated');
    const wrong = { ...resolve.executable, clauses: resolve.executable.clauses.map(row => ({
      ...row, operations: row.operations.map(operation => operation.kind === 'negateActivation'
        ? { ...operation, linkId: links[0].link.id } : operation),
    })) };
    const snapshot = structuredClone(board);
    expect(applyNode(board, wrong, active.catalog)).toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: 'clause-operation-invalid', clauseKey: 'negate' } });
    expect(board).toEqual(snapshot);
  });

  it('[C86.21443.recruit-medius.r2.activation] [C86.21443.recruit-medius.r2] [C86.21443.recruit-medius.r2.clause:recruit-from-other] counts a face-up banished copy while the matching face-down copy is unavailable', () => {
    const ability = effect(21443, 'recruit-medius');
    function check(face: 'down' | 'up') {
      const route = authoredScene([21443, 21419, 90001, 90002, 90003], [12950]);
      const [source, medius] = route.state.cards;
      const prepared = prepareCard(prepareCard(route, source.instanceId, ownGraveyard), medius.instanceId,
        { zone: 'banished', face, player: 'self' });
      return attempt(trigger(prepared, source.instanceId, ability), source.instanceId, ability);
    }
    expect(check('up').direct.ok).toBe(true);
    expect(check('up').composed.kind).toBe('complete');
    expectPoolRefusal(check('down'));
  });

  it('[C86.21443.recruit-medius.r2.activation] [C86.21443.recruit-medius.r2] recruits from the hand and refuses a Graveyard-only pool', () => {
    const ability = effect(21443, 'recruit-medius');
    const scene = authoredScene([21443, 21419, 90001, 90002, 90003], [12950]);
    const [source, medius] = scene.state.cards;
    const route = trigger(prepareCard(scene, source.instanceId, ownGraveyard), source.instanceId, ability);
    expect(attempt(route, source.instanceId, ability).direct.ok).toBe(true);
    expect(attempt(route, source.instanceId, ability).composed.kind).toBe('complete');
    expectPoolRefusal(attempt(prepareCard(route, medius.instanceId, ownGraveyard), source.instanceId,
      ability));
  });

  it('[C86.21443.recruit-medius.r2] [C86.21443.recruit-medius.r2.clause:recruit-from-other] resolves the Torrential Tribute trigger with a hand copy and only recruits a face-up banished copy', () => {
    const ability = effect(21443, 'recruit-medius');
    const initial = authoredScene([21443, 21419, 21419, 9807, 5114], []);
    const [source, hand, banished, sheratan, torrential] = initial.state.cards;
    const prepared = prepareCard(prepareCard(prepareCard(initial, source.instanceId, ownGraveyard),
      sheratan.instanceId, ownGraveyard), torrential.instanceId,
    { zone: 'graveyard', player: 'opponent' });
    const open = trigger(prepareCard(prepared, banished.instanceId,
      { zone: 'banished', face: 'up', player: 'self' }), source.instanceId, ability);
    const board = { ...open, state: { ...open.state, window: { kind: 'afterChain' as const,
      id: 'window:torrential' as const, chainId: 'chain:torrential' as const } } };
    const activate = (route: RouteSession) => {
      const result = attempt(route, source.instanceId, ability);
      expect(result.direct.ok).toBe(true);
      if (result.composed.kind !== 'complete') throw Error(JSON.stringify(result.composed));
      return result.composed.session;
    };
    const resolve = (route: RouteSession, id: InstanceId) => inspectAction(route,
      { kind: 'resolution' }, question => {
        if (question.kind === 'option') return select('other');
        if (question.kind === 'operand') {
          expect(question.candidates.some(candidate => candidate.id === hand.instanceId)).toBe(true);
          return select(id);
        }
        if (question.kind === 'slot' || question.kind === 'position') return select(question.candidates[0].id);
      });
    const up = activate(board);
    const done = commitMoveDraft(up, resolve(up, banished.instanceId).draft);
    if (done.kind !== 'complete') throw Error(JSON.stringify(done));
    expect(replayAction(up, done.session).cards.find(card => card.instanceId === banished.instanceId)
      ?.location).toMatchObject({ zone: 'monster', face: 'up' });
    const down = activate(prepareCard(board, banished.instanceId,
      { zone: 'banished', face: 'down', player: 'self' }));
    const snapshot = structuredClone(down.state);
    expect(commitMoveDraft(down, resolve(down, banished.instanceId).draft)).toMatchObject({
      kind: 'refusal', diagnostic: { code: 'selector-mismatch' },
    });
    const [pass, resolved] = done.session.nodes.slice(up.nodes.length);
    const ready = valueOf(applyNode(down.state, pass.executable, down.catalog));
    const before = structuredClone(ready);
    const changed = { ...resolved.executable, clauses: resolved.executable.clauses.map(row => ({
      ...row, operations: row.operations.map(op => op.kind === 'summon' ? {
        ...op, card: { ...op.card, location: { zone: 'banished', face: 'down', player: 'self' } as const },
      } : op),
    })) };
    expect(applyNode(ready, changed, down.catalog)).toMatchObject({
      ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' },
    });
    expect(ready).toEqual(before);
    expect(down.state).toEqual(snapshot);
  });

  it('[C86.21465.activate-field-spell.r1.activation] activates Academy on empty and occupied fields without a search candidate', () => {
    const ability = effect(21465, 'activate-field-spell');
    const start = authoredScene([21465, 12950, 90001, 90002, 90003], [13631]);
    const [source] = start.state.cards;
    const occupied = { ...start, state: fillField(start.state, 'self') };
    for (const route of [start, occupied]) {
      const result = attempt(route, source.instanceId, ability);
      expect(result.direct.ok).toBe(true);
      expect(result.direct.judgment?.finding.code).not.toMatch(/^activation-(applicability|contract)/);
      expect(result.composed.kind).toBe('complete');
    }
  });

  it('[C86.21465.declare-and-search.r3.activation] [C86.21465.declare-and-search.r3] [C86.21465.declare-and-search.r3.clause:declare] checks the declared Deck copy after binding the discard (C23)', () => {
    const ability = effect(21465, 'declare-and-search');
    function prepare(deck: number) {
      const initial = authoredScene([21465, 21469, 90001, 90002, 90003], [deck]);
      const [source, cost] = initial.state.cards;
      const route = prepareCard(initial, source.instanceId, forest);
      const choose = (question: DraftQuestion): DraftAnswer | undefined => {
        if (question.kind === 'declareName') return { kind: 'name', konamiId: 21421 };
        if (question.kind === 'operand') return select(cost.instanceId);
      };
      return { route, source, choose };
    }
    const good = prepare(21421);
    const accepted = attempt(good.route, good.source.instanceId, ability, good.choose);
    expect(accepted.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(accepted.composed).toMatchObject({ kind: 'complete' });
    const bad = prepare(12753);
    const rejected = attempt(bad.route, bad.source.instanceId, ability, bad.choose, accepted.node.clauses);
    const diagnostic = { code: 'activation-applicability-unmet' };
    expect(rejected.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
    expect(rejected.composed).toMatchObject({ kind: 'refusal', diagnostic });
  });

  it('[C86.21469.place-or-search.r3.activation] [C86.21469.place-or-search.r3] checks placement without Academy on the field and search with it (C24)', () => {
    const ability = effect(21469, 'place-or-search');
    function prepare(deck: number, position: 'hand' | 'field' | 'graveyard') {
      const initial = authoredScene([21469, 21465, 21465, 90002, 90003], [deck]);
      const [source, academy, otherAcademy] = initial.state.cards;
      let route = position === 'hand' ? initial : prepareCard(initial, academy.instanceId, ownGraveyard);
      if (position === 'field') route = prepareCard(route, otherAcademy.instanceId, forest);
      return { route, source };
    }
    for (const [position, candidate] of [['graveyard', 12753], ['field', 21421], ['hand', 21465]] as const) {
      const good = prepare(candidate, position);
      const accepted = attempt(good.route, good.source.instanceId, ability);
      expect(accepted.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(accepted.composed).toMatchObject({ kind: 'complete' });
    }
    const valid = prepare(21421, 'field');
    const legal = attempt(valid.route, valid.source.instanceId, ability);
    for (const position of ['hand', 'field'] as const) {
      const bad = prepare(12753, position);
      const rejected = attempt(bad.route, bad.source.instanceId, ability, undefined, legal.node.clauses);
      const diagnostic = { code: 'activation-applicability-unmet' };
      expect(rejected.direct, rejected.direct.ok ? JSON.stringify(rejected.direct.judgment) : position)
        .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
      expect(rejected.composed).toMatchObject({ kind: 'refusal', diagnostic });
    }
  });

  it.each([
    [null, 'up', 'deck'], [21465, 'down', 'deck'], [90004, 'up', 'deck'],
    [null, 'up', 'graveyard'], [21465, 'down', 'graveyard'], [90004, 'up', 'graveyard'],
  ] as const)('Burnish replaces occupied zones and places Academy face-up for prior CID %s (%s) from %s',
    (cid, oldFace, origin) => {
      const initial = authoredScene([21469, cid ?? 90001, 21465, 90001, 90002], [21465, 12950]);
      const [source, old, inHand] = initial.state.cards;
      const candidate = origin === 'deck'
        ? initial.state.cards.find(card => card.location.zone === 'deck')! : inHand;
      const prepared = cid ? prepareCard(initial, old.instanceId, { ...forest, face: oldFace }) : initial;
      const board = origin === 'deck' ? prepared : prepareCard(prepared, candidate.instanceId, ownGraveyard);
      const activated = attempt(board, source.instanceId, effect(21469, 'place-or-search'));
      expect(activated.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      if (activated.composed.kind !== 'complete') throw Error(JSON.stringify(activated.composed));
      const route = activated.composed.session;
      const resolution = inspectAction(route, { kind: 'resolution' }, question => {
        if (question.kind === 'option') return select(`place-from-${origin}`);
        if (question.kind === 'operand' || question.kind === 'cards') return select(candidate.instanceId);
        if (question.kind === 'slot') return select(question.candidates[0].id);
      });
      expect(resolution.questions.some(question => question.kind === 'face')).toBe(false);
      const finished = commitMoveDraft(route, resolution.draft);
      if (finished.kind !== 'complete') throw Error(JSON.stringify(finished));
      const replayed = replayAction(route, finished.session);
      expect(replayed.cards).toEqual(finished.session.state.cards);
      expect(replayed.cards.find(card => card.instanceId === old.instanceId)?.location.zone)
        .toBe(cid ? 'graveyard' : 'hand');
      expect(replayed.cards.find(card => card.instanceId === candidate.instanceId)?.location)
        .toMatchObject({ zone: 'fieldSpell', face: 'up' });
      const [pass, resolve] = finished.session.nodes.slice(route.nodes.length);
      expect(resolve.historical.judgment.finding.code).toBe('field-entry-unsupported');
      const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
      const malformed = { ...resolve.executable, clauses: resolve.executable.clauses.map(row => ({
        ...row, operations: row.operations.map(op => op.kind === 'move' && !op.placementEffect
          && !op.replacedBy && op.to.zone === 'fieldSpell'
          ? { ...op, to: { ...op.to, face: 'down' as const } } : op),
      })) };
      const snapshot = structuredClone(before);
      expect(applyNode(before, malformed, route.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'clause-operation-invalid' },
      });
      expect(before).toEqual(snapshot);
    });

  it('[C86.21469.stop-attack.r1.activation] keeps attack-negation applicability unverified in a prepared Battle Phase', () => {
    const ability = effect(21469, 'stop-attack');
    const scene = authoredScene([21469, 21419, 90001, 90002, 90003], [12950]);
    const source = scene.state.cards[0].instanceId;
    const graveyard = prepareCard(scene, source, ownGraveyard);
    const board = trigger({ ...graveyard, state: { ...graveyard.state, phase: 'battle' } }, source, ability);
    const result = attempt(board, source, ability,
      question => question.kind === 'face' ? select('up') : undefined, [{
        clauseKey: 'banish', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: { instanceId: source, location: ownGraveyard },
          to: { zone: 'banished', player: 'self', face: 'up' }, cause: 'cost', reason: 'banish' }],
      }]);
    const direct = applyNode(board.state, { ...result.node, phase: 'battle' }, board.catalog);
    expect(direct, direct.ok ? '' : JSON.stringify(direct.diagnostic)).toMatchObject({ ok: true,
      judgment: { status: '自動判定未対応',
      finding: { code: 'activation-applicability-unsupported' } } });
    expect(result.composed.kind).toBe('refusal');
    const down: ExecutableNode = { ...result.node, phase: 'battle', clauses: [{
      clauseKey: 'banish', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: { instanceId: source, location: ownGraveyard },
        to: { zone: 'banished', player: 'self', face: 'down' }, cause: 'cost', reason: 'banish' }],
    }] };
    const before = structuredClone(board.state);
    expect(applyNode(board.state, down, board.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'clause-operation-invalid' },
    });
    expect(board.state).toEqual(before);
  });

  it.each([
    [21422, 'summon-and-return', '1'], [22138, 'opponent-turn-fusion', '1'],
  ] as const)('[C86.%s.%s.r%s.activation] only permits the prepared opponent turn and reports the unread process',
    (cid, key, _revision) => {
      const ability = effect(cid, key);
      const scene = authoredScene([cid, 21421, 90001, 90002, 90003], []);
      const source = scene.state.cards[0].instanceId;
      const ready = prepareCard(scene, source, fieldMonster(0));
      const unsupported = attempt({ ...ready, state: { ...ready.state, turnPlayer: 'opponent' } },
        source, ability);
      expect(unsupported.direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応',
        finding: { code: 'activation-applicability-unsupported' } } });
      expect(unsupported.composed.kind).toBe('complete');
      const early = attempt(ready, source, ability);
      expect(early.direct).toMatchObject({ ok: false, status: '条件を満たさない',
        diagnostic: { code: 'activation-condition-unmet' } });
      expect(early.composed).toMatchObject({ kind: 'refusal' });
    });

  it('[C86.21421.destroy-spell-trap.r1.activation] [C86.21421.destroy-spell-trap.r1] [C86.21421.destroy-spell-trap.r1.condition:2] uses ignition with one Race and a Quick Effect with three Races', () => {
    const ability = effect(21421, 'destroy-spell-trap');
    const { board, graflare: source, litera, finemelt, opposing: trap } = graflareTargetBoard();
    const choose = (prompt: DraftQuestion) => {
      if (prompt.kind === 'windowTiming') return select('respond');
      if (prompt.kind === 'targets') return select(trap.instanceId);
    };
    const oneRace = prepareCard(prepareCard(board, litera.instanceId, ownGraveyard),
      finemelt.instanceId, ownGraveyard);
    const route = { ...oneRace, state: { ...oneRace.state, window: null, chain: null } };
    const ignition = attempt(route, source.instanceId, ability, choose);
    expect(ignition.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(ignition.composed).toMatchObject({ kind: 'complete' });

    const window = board.state.window!;
    const response = attempt(board, source.instanceId, ability, choose);
    expect(response.direct).toMatchObject({ ok: true, judgment: { status: '合法' },
      value: { chain: { links: [{}, {}, { link: { number: 3 } }] } } });
    expect(response.composed).toMatchObject({ kind: 'complete' });
    const sourceCard = board.state.cards.find(card => card.instanceId === source.instanceId)!;
    expect(queryResponseEligibility(board.state, window, ability, board.catalog,
      { player: 'self', source: sourceCard })).toMatchObject({ kind: 'can' });
    const refusal = attempt(oneRace, source.instanceId, ability, choose, response.node.clauses);
    expect(refusal.direct).toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(refusal.composed).toMatchObject({ kind: 'refusal' });
    expect(queryResponseEligibility(oneRace.state, window, ability, board.catalog,
      { player: 'self', source: sourceCard })).toMatchObject({ kind: 'cannot' });

    const wrongSide = prepareCard(route, trap.instanceId, fieldSpellTrap(1, 'down'));
    const noTarget = attempt(wrongSide, source.instanceId, ability, choose, ignition.node.clauses);
    expect(noTarget.direct).toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(noTarget.composed).toMatchObject({ kind: 'refusal' });
  });

  it('[C86.21421.destroy-spell-trap.r1] [C86.21421.destroy-spell-trap.r1.activation] requires the opposing Set trap as Graflare’s target at chain link three after Cyclone', () => {
    const { board, graflare, own, opposing } = graflareTargetBoard();
    const ability = effect(21421, 'destroy-spell-trap');
    function activate(target?: InstanceId, clauses?: ExecutableNode['clauses']) {
      return attempt(board, graflare.instanceId, ability, question => {
        if (question.kind === 'windowTiming') return select('respond');
        if (question.kind === 'targets') return target ? select(target) : select();
      }, clauses);
    }
    const correct = activate(opposing.instanceId);
    expect(correct.direct).toMatchObject({ ok: true, judgment: { status: '合法' },
      value: { chain: { links: [{}, {}, { link: { number: 3 },
        activationChoices: [{ choices: [{ cards: [opposing.instanceId] }] }] }] } } });
    expect(correct.composed).toMatchObject({ kind: 'complete' });
    for (const [id, code] of [[own.instanceId, 'selector-mismatch'],
      [undefined, 'activation-required-target-omitted']] as const) {
      const clauses = correct.node.clauses.map(row => ({ ...row, choices: row.choices.map(choice =>
        choice.kind === 'targets' ? { ...choice, cards: id ? [id] : [] } : choice) }));
      const result = activate(id, clauses);
      expect(result.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code } });
      expect(result.composed).toMatchObject({ kind: 'refusal' });
    }
    const omitted = correct.node.clauses.map(row => ({ ...row, choices: [] }));
    expect(activate(undefined, omitted).direct).toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: 'activation-required-target-omitted' } });
  });

  it.each(([
    [21421, 'summon-and-set', '4'], [21422, 'summon-and-recover', '1'],
    [21420, 'summon-and-draw', '1'],
  ] as const).map(([cid, key, revision]) => [poolRows(cid, key, revision), cid, key] as const))(
    '%s needs a Monster Zone but not a candidate for the optional tail', (_rows, cid, key) => {
    const ability = effect(cid, key);
    const initial = authoredScene([cid, 21465, 21419, 12753, 9807], []);
    const [source, academy, medius, ram, sheratan, extraA, extraB] = initial.state.cards;
    const otherIds = [21420, 21422, 21421].filter(id => id !== cid);
    const cards = initial.state.cards.map(card => {
      if (card === extraA || card === extraB) {
        const konamiId = otherIds[card === extraA ? 0 : 1];
        return { ...card, identity: { kind: 'known' as const, konamiId } };
      }
      return card;
    });
    const full = [medius, ram, extraA, extraB, sheratan].reduce((board, card, slot) =>
      prepareCard(board, card.instanceId, fieldMonster(slot)),
    prepareCard({ ...initial, state: { ...initial.state, cards } }, academy.instanceId, forest));
    const freedCid = cid === 21421 ? 21422 : 21421;
    const freed = cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === freedCid)!;
    const control = prepareCard(full, freed.instanceId, cid === 21421 ? ownGraveyard : source.location);
    const legal = attempt(control, source.instanceId, ability);
    expect(legal.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(legal.composed.kind).toBe('complete');
    expectPoolRefusal(attempt(full, source.instanceId, ability));
  });

  it('[C86.21420.weaken-monsters.r1.activation] [C86.21420.weaken-monsters.r1] [C86.21420.weaken-monsters.r1.condition:2] starts a Quick Effect with three Races and one opposing face-up monster', () => {
    const ability = effect(21420, 'weaken-monsters');
    const scene = authoredScene([21420, 21421, 21422, 12950, 90002], []);
    const [source, second, third, opponent] = scene.state.cards;
    const ready = [source, second, third].reduce((route, card, slot) =>
      prepareCard(route, card.instanceId, fieldMonster(slot)), scene);
    const occupied = prepareCard(ready, opponent.instanceId, fieldMonster(0, 'opponent'));
    expect(attempt(occupied, source.instanceId, ability).direct).toMatchObject({
      ok: true, judgment: { status: '合法' },
    });
    expectPoolRefusal(attempt(ready, source.instanceId, ability));
    const two = prepareCard(occupied, second.instanceId, ownGraveyard);
    expect(attempt(two, source.instanceId, ability).direct).toMatchObject({
      ok: false, status: '条件を満たさない',
    });

    const chain = authoredScene([21420, 21421, 21422, 4895, 4909], [21465, 4028]);
    const [finemelt, graflare, litera, goblin, cyclone, academy, summonedSkull] = chain.state.cards;
    const board = cycloneChain(chain, [finemelt.instanceId, graflare.instanceId, litera.instanceId],
      goblin.instanceId, cyclone.instanceId, academy.instanceId);
    const choose = (question: DraftQuestion) => question.kind === 'windowTiming'
      ? select('respond') : undefined;
    const opposingField = fieldMonster(0, 'opponent');
    const up = prepareCard(board, summonedSkull.instanceId, opposingField);
    const down = prepareCard(board, summonedSkull.instanceId,
      { ...opposingField, face: 'down', position: 'defense' });
    const quick = attempt(up, finemelt.instanceId, ability, choose);
    expect(quick.direct).toMatchObject({ ok: true, judgment: { status: '合法' },
      value: { chain: { links: [{}, {}, { link: { number: 3 } }] } } });
    expect(quick.composed).toMatchObject({ kind: 'complete' });
    for (const rejected of [board, down]) expectPoolRefusal(
      attempt(rejected, finemelt.instanceId, ability, choose, quick.node.clauses));
  });

  it('[C86.21486.recruit-and-protect.r2.activation] [C86.21486.recruit-and-protect.r2] can activate a previously Set Trap in open play with a recruit', () => {
    const ability = effect(21486, 'recruit-and-protect');
    function check(cid: number, sameTurn = false, afterSummon = false) {
      const route = authoredScene([21486, 21422, 90001, 90002, 90003], [cid]);
      const [trap, litera] = route.state.cards;
      const source = trap.instanceId;
      let ready = prepareCard(route, source, fieldSpellTrap(0, 'down'), sameTurn ? 1 : 0);
      if (afterSummon) {
        ready = prepareCard(ready, litera.instanceId, fieldMonster(0));
        const window = { kind: 'afterProcedure', id: 'window:litera-summon' } as const;
        ready = { ...ready, state: { ...ready.state, window } };
      }
      return attempt(ready, source, ability, question =>
        question.kind === 'windowTiming' ? select('respond') : undefined, [{
        clauseKey: 'activate-card', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: at(ready.state.cards[0]),
          to: fieldSpellTrap(0, 'up'), reason: 'place', cause: 'rule' }],
      }, { clauseKey: 'check-face-up-activation', phase: 'activation', status: 'applied',
        choices: [{ kind: 'cards', choiceKey: 'check-face-up-activation-card', cards: [source] }],
        operations: [] }]);
    }
    for (const afterSummon of [false, true]) {
      const legal = check(21419, false, afterSummon);
      expect(legal.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(legal.composed.kind).toBe('complete');
      const denied = check(21419, true, afterSummon);
      expect(denied.direct).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
      expect(denied.composed).toMatchObject({ kind: 'refusal', diagnostic: { code: 'set-turn-invalid' } });
    }
    expectPoolRefusal(check(12950));
  });

  it.each([21419, 21421, 21422, 21420])('finds CID %s as the only recruit for a Set Mesena response', cid => {
    const ability = effect(21486, 'recruit-and-protect');
    const route = authoredScene([21486, 21465, 90001, 90002, 90003], [cid]);
    const [source] = route.state.cards;
    const ready = prepareCard(route, source.instanceId, fieldSpellTrap(0, 'down'), 0);
    const window = { kind: 'afterProcedure', id: 'window:mesena-recruit' } as const;
    const board = { ...ready, state: { ...ready.state, window, turnPlayer: 'opponent' as const } };
    expect(queryResponseEligibility(board.state, window, ability, board.catalog,
      { player: 'self', source: board.state.cards[0] })).toMatchObject({ kind: 'can' });
  });

  it.each([[21465, 'field', 'spell-trap'], [21469, 'spell-trap', 'field']] as const)(
    'binds the Graflare Set choice for CID %s to its matching zone',
    (cid, right, wrong) => {
      const initial = authoredScene([21421, 21465, 90001, 90002, 90003], [cid]);
      const [source, old] = initial.state.cards;
      const board = prepareCard(initial, old.instanceId, forest);
      const active = attempt(board, source.instanceId, effect(21421, 'summon-and-set'));
      expect(active.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      if (active.composed.kind !== 'complete') throw Error(JSON.stringify(active.composed));
      const route = active.composed.session;
      const candidate = route.state.cards.find(card => card.location.zone === 'deck')!;
      const resolve = (option: string) => inspectAction(route, { kind: 'resolution' }, question => {
        if (question.kind === 'option') return select(option);
        if (question.kind === 'cards' || question.kind === 'operand') return select(candidate.instanceId);
        if (question.kind === 'slot' || question.kind === 'position') return select(question.candidates[0].id);
        if (question.kind === 'manualClause') return select('finish');
        if (question.kind === 'manualNotes') return { kind: 'notes',
          notes: { playerChoice: 'セットします。', evidenceNote: 'セット先を確認しました。' } };
      });
      const before = structuredClone(route.state);
      expect(commitMoveDraft(route, resolve(wrong).draft)).toMatchObject({ kind: 'refusal' });
      expect(route.state).toEqual(before);
      const done = commitMoveDraft(route, resolve(right).draft);
      if (done.kind !== 'complete') throw Error(JSON.stringify(done));
      const [pass, resolved] = done.session.nodes.slice(route.nodes.length);
      const ready = valueOf(applyNode(route.state, pass.executable, route.catalog));
      const direct = applyNode(ready, resolved.executable, route.catalog);
      expect(direct).toMatchObject({ ok: true, executable: { fieldEntries: [
        { capability: 'unsupported', clauseKey: 'battle-protection' },
      ] } });
      const replayed = valueOf(direct);
      expect(replayed.cards.find(card => card.instanceId === candidate.instanceId)?.location)
        .toMatchObject({ zone: right === 'field' ? 'fieldSpell' : 'spellTrap', face: 'down' });
      expect(replayed.cards.find(card => card.instanceId === old.instanceId)?.location.zone)
        .toBe(right === 'field' ? 'graveyard' : 'fieldSpell');
      const wrongType = { kind: 'known' as const, konamiId: cid === 21465 ? 21469 : 21465 };
      const invalid = { ...ready, cards: ready.cards.map(card =>
        card.instanceId === candidate.instanceId ? { ...card, identity: wrongType } : card) };
      const snapshot = structuredClone(invalid);
      expect(applyNode(invalid, resolved.executable, route.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'selector-mismatch' },
      });
      expect(invalid).toEqual(snapshot);
    });

  it.each([[21421, 'summon-and-set'], [21486, 'recruit-and-protect']] as const)(
    'only records a face-up Special Summon for CID %s %s', (cid, key) => {
      const initial = authoredScene([cid, 21465, 90001, 90002, 90003], [21419]);
      const [source, academy] = initial.state.cards;
      const placed = prepareCard(initial, academy.instanceId, forest);
      const board = cid === 21486
        ? prepareCard(placed, source.instanceId, fieldSpellTrap(0, 'down'), 0) : placed;
      const activation = attempt(board, source.instanceId, effect(cid, key));
      if (activation.composed.kind !== 'complete') throw Error(JSON.stringify(activation.composed));
      const route = activation.composed.session;
      const resolve = (form: string) => inspectAction(route, { kind: 'resolution' }, question => {
        if (question.kind === 'position') {
          expect(question.candidates.map(candidate => candidate.id)).toEqual(['attack', 'defense']);
          return select(form);
        }
        if (question.kind === 'option') return select('named');
        if (question.kind === 'clauseStatus' && question.clauseKey === 'select-set-zone') return select('skip');
        if (question.kind === 'manualClause') return select('finish');
        if (question.kind === 'manualNotes') return { kind: 'notes',
          notes: { playerChoice: '効果を適用します。', evidenceNote: '処理を確認しました。' } };
        if (question.kind === 'slot' || question.kind === 'operand' || question.kind === 'cards') {
          return select(question.candidates[0].id);
        }
      });
      const accepted = commitMoveDraft(route, resolve('defense').draft);
      if (accepted.kind !== 'complete') throw Error(JSON.stringify(accepted));
      expect(commitMoveDraft(route, resolve('down').draft)).toMatchObject({ kind: 'refusal' });
      const [pass, resolved] = accepted.session.nodes.slice(route.nodes.length);
      const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
      const summon = resolved.executable.clauses.flatMap(row => row.operations).find(op => op.kind === 'summon');
      if (!summon) throw Error('Expected a Special Summon');
      expect(summon.to).toMatchObject({ face: 'up', position: 'defense' });
      expect(applyNode(before, resolved.executable, route.catalog).ok).toBe(true);
      const snapshot = structuredClone(before);
      const down = { ...resolved.executable, clauses: resolved.executable.clauses.map(row => ({
        ...row, operations: row.operations.map(op => op.kind === 'summon'
          ? { ...op, to: { ...op.to, face: 'down' as const } } : op),
      })) };
      expect(applyNode(before, down, route.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'clause-operation-invalid' },
      });
      expect(before).toEqual(snapshot);
    });

  it('[C86.22520.destroy-and-summon-nerva.r1.activation] [C86.22520.destroy-and-summon-nerva.r1] verifies the Fusion destination and the fixed face-down cost', () => {
    const ability = effect(22520, 'destroy-and-summon-nerva');
    const scene = authoredScene([22520, 21419, 21421, 90001, 90002], [21419, 21422, 12753]);
    const source = scene.state.cards[0].instanceId;
    const ready = prepareCard(scene, source, fieldMonster(0));
    const extra = ready.state.cards.find(row => row.location.zone === 'extra')!;
    const withFusion = (konamiId: number) => ({ ...ready, state: { ...ready.state,
      cards: [...ready.state.cards.filter(row => row.location.zone !== 'extra'),
        { ...extra, identity: { kind: 'known' as const, konamiId } }] } });
    const occupied = withFusion(21444);
    const choose = (question: DraftQuestion) => question.kind === 'drawMode' ? select('unknown') : undefined;
    const result = attempt(occupied, source, ability, choose);
    expect(result.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(result.composed.kind).toBe('complete');
    expect(result.node.clauses[0].operations).toMatchObject([
      { kind: 'banishTop', face: 'down', results: [{}, {}, {}] },
    ]);
    expectPoolRefusal(attempt(withFusion(21443), source, ability, choose, result.node.clauses));
    const wrong = { ...result.node, clauses: result.node.clauses.map(row => ({ ...row,
      operations: row.operations.map(operation => operation.kind === 'banishTop'
        ? { ...operation, face: 'up' as const } : operation),
    })) };
    expect(applyNode(occupied.state, wrong, occupied.catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-operation-invalid' } });
  });

  it('[C86.22520.recruit-from-deck-or-extra.r2.activation] [C86.22520.recruit-from-deck-or-extra.r2] requires a candidate of either printed archetype and excludes itself', () => {
    const ability = effect(22520, 'recruit-from-deck-or-extra');
    function check(cid: number) {
      const route = authoredScene([22520, 21465, 90001, 90002, 90003], [cid]);
      const source = route.state.cards[0].instanceId;
      const prepared = prepareCard(route, source, { zone: 'extra', player: 'self', face: 'up' });
      return attempt(trigger(prepared, source, ability, 'destroy'), source, ability);
    }
    for (const candidate of [21421, 21423]) {
      const accepted = check(candidate);
      expect(accepted.direct.ok).toBe(true);
      expect(accepted.composed.kind).toBe('complete');
    }
    expectPoolRefusal(check(22520));
    expectPoolRefusal(check(12950));
  });

  it('[C86.22138.set-spell-trap.r3.activation] [C86.22138.set-spell-trap.r3] checks for a Deck card and the zone matching its Spell or Trap kind', () => {
    const ability = effect(22138, 'set-spell-trap');
    function check(cid: number) {
      const route = authoredScene([22138, 12950, 90001, 90002, 90003], [cid]);
      const source = route.state.cards[0].instanceId;
      const prepared = prepareCard(route, source, fieldMonster(0));
      return attempt(trigger(prepared, source, ability, 'special'), source, ability);
    }
    for (const candidate of [21465, 21486]) {
      const accepted = check(candidate);
      expect(accepted.direct.ok).toBe(true);
      expect(accepted.composed.kind).toBe('complete');
    }
    expectPoolRefusal(check(12950));
  });

  it('sets a Field Spell over an occupied Field Zone and binds Set destinations to card subtype', () => {
    const ability = effect(22138, 'set-spell-trap');
    function prepare(cid: number, full: boolean) {
      const initial = authoredScene([22138, 21465, 90001, 90002, 90003], [cid]);
      const [source, old] = initial.state.cards;
      const prepared = prepareCard(prepareCard(initial, source.instanceId, fieldMonster(0)),
        old.instanceId, forest);
      const filled = { ...prepared, state: fillField(prepared.state, 'self') };
      return { board: trigger(full ? filled : prepared, source.instanceId, ability, 'special'), source, old };
    }
    const blocked = prepare(21469, true);
    expectPoolRefusal(attempt(blocked.board, blocked.source.instanceId, ability));
    for (const [cid, full, option, zone] of [
      [21465, true, 'field', 'fieldSpell'], [21486, false, 'spell-trap', 'spellTrap'],
    ] as const) {
      const { board, source, old } = prepare(cid, full);
      const active = attempt(board, source.instanceId, ability);
      expect(active.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      if (active.composed.kind !== 'complete') throw Error(JSON.stringify(active.composed));
      const route = active.composed.session;
      const candidate = route.state.cards.find(card => card.location.zone === 'deck')!;
      const resolve = (destination: string) => inspectAction(route, { kind: 'resolution' }, question => {
        if (question.kind === 'option') return select(destination);
        if (question.kind === 'cards' || question.kind === 'operand') return select(candidate.instanceId);
        if (question.kind === 'slot' || question.kind === 'position') return select(question.candidates[0].id);
      });
      const correct = commitMoveDraft(route, resolve(option).draft);
      if (correct.kind !== 'complete') throw Error(JSON.stringify(correct));
      const replayed = replayAction(route, correct.session);
      expect(replayed.cards.find(card => card.instanceId === candidate.instanceId)?.location)
        .toMatchObject({ zone, face: 'down' });
      if (full) expect(replayed.cards.find(card => card.instanceId === old.instanceId)?.location)
        .toEqual(ownGraveyard);
      const other = option === 'field' ? 'spell-trap' : 'field';
      expect(commitMoveDraft(route, resolve(other).draft)).toMatchObject({ kind: 'refusal' });
      const [pass, resolved] = correct.session.nodes.slice(route.nodes.length);
      const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
      const malformed = { ...resolved.executable, clauses: resolved.executable.clauses.map(row => ({
        ...row, operations: row.operations.map(op => op.kind === 'move' && !op.placementEffect
          && !op.replacedBy && op.to.zone === zone
          ? { ...op, to: zone === 'fieldSpell' ? fieldSpellTrap(0, 'down') : { ...forest, face: 'down' as const } }
          : op),
      })) };
      const unchanged = structuredClone(before);
      expect(applyNode(before, malformed, route.catalog)).toMatchObject({ ok: false });
      expect(before).toEqual(unchanged);
      const wrongType = { kind: 'known' as const, konamiId: cid === 21465 ? 21486 : 21465 };
      const replaced = { ...before, cards: before.cards.map(card =>
        card.instanceId === candidate.instanceId ? { ...card, identity: wrongType } : card) };
      expect(applyNode(replaced, resolved.executable, route.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'selector-mismatch' },
      });
    }
  });

  it('[C86.12950.quick-response.r4.activation] [C86.11708.quick-response.r4.activation] checks the same response on an empty and a full responding field', () => {
    const prepared = handTrapScene([section('send', send)]);
    const empty = prepared.activate();
    const full = fillField(empty, 'opponent');
    for (const board of [empty, full]) {
      for (const ability of [ash, ogre]) {
        expect(query(board, ability, prepared.catalog)).toMatchObject({ kind: 'can' });
        expect(respond(board, ability, prepared.catalog)).toMatchObject({
          ok: true, judgment: { status: '合法' },
        });
      }
    }
  });

  it('checks Impermanence against a face-up and a face-down target in the same response window', () => {
    const prepared = handTrapScene([section('send', send)]);
    const board = prepared.activate();
    const target = board.cards[0];
    const hidden = { ...target, location: { ...fieldMonster(0), face: 'down', position: 'defense' } as const };
    const noTarget = { ...board, cards: board.cards.map(card => card === target ? hidden : card) };
    const before = structuredClone(noTarget);
    expect(query(board, impermanence, prepared.catalog)).toMatchObject({ kind: 'can' });
    expect(respond(board, impermanence, prepared.catalog, target))
      .toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(query(noTarget, impermanence, prepared.catalog)).toMatchObject({ kind: 'cannot' });
    expect(respond(noTarget, impermanence, prepared.catalog, hidden))
      .toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(noTarget).toEqual(before);
  });
});

describe.each([
  { file: 'constellar.json', cid: 9807, key: 'search-on-normal-summon', candidate: 9807 },
  { file: 'zoodiac.json', cid: 12749, key: 'on-normal-summon', candidate: 12753 },
])('$file', ({ cid, key, candidate }) => {
  it(`${poolRows(cid, key, '1')} requires a matching Deck copy for the Normal Summon trigger`, () => {
    const ability = effect(cid, key);
    const check = (remaining: number) => {
      const scene = authoredScene([cid, 12950, 90001, 90002, 90003], [remaining]);
      const source = scene.state.cards[0].instanceId;
      return attempt(trigger(prepareCard(scene, source, fieldMonster(0)), source, ability, 'normal'), source, ability);
    };
    const legal = check(candidate);
    expect(legal.direct.ok).toBe(true);
    expect(legal.composed.kind).toBe('complete');
    const rejected = check(12950);
    const code = cid === 9807 ? 'activation-condition-unmet' : 'activation-applicability-unmet';
    const diagnostic = { code };
    expect(rejected.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
    expect(rejected.composed).toMatchObject({ kind: 'refusal', diagnostic });
  });
});

describe('zoodiac.json', () => {
  it.each(([
    [12749, 'granted-summon', '2', 12789, 12749, 12749, 12753],
    [12786, 'search-beast-warrior', '1', 12786, 12753, 12749, 7596],
  ] as const).map(([cid, key, revision, host, material, candidate, rejected]) => [
    poolRows(cid, key, revision)
      + (cid === 12786 ? ' [C86.12786.search-beast-warrior.r1.condition:2]' : ''),
    cid, key, host, material, candidate, rejected,
  ] as const))('%s refuses the empty pool without detaching the material',
    (_rows, cid, key, host, material, candidate, rejected) => {
      const ability = effect(cid, key);
      function prepare(remaining: number) {
        const initial = authoredScene([host, material, 90001, 90002, 90003], [remaining]);
        const wulf = { konamiId: 7596, name: 'ライトロード・ビースト ウォルフ', aliases: [],
          attributes: { kinds: ['monster'] as const, race: '獣戦士族',
            monsterTypes: ['effect', 'special'], hasCompleteMonsterTypes: true },
          revision: '1', effects: [], evidenceIds: [] };
        const route = { ...initial, catalog: { ...initial.catalog,
          cards: [...initial.catalog.cards, wulf] } };
        const [source, attached] = route.state.cards;
        const zone = fieldMonster(0);
        const board = prepareCard(prepareCard(route, source.instanceId, zone), attached.instanceId,
          { zone: 'material', host: { instanceId: source.instanceId, occurrenceId: zone.occurrenceId } });
        const answer = (question: DraftQuestion): DraftAnswer | undefined => {
          if (question.kind === 'manualClause') return select('finish');
          if (question.kind === 'manualNotes') return { kind: 'notes',
            notes: { playerChoice: '付与を確認しました。', evidenceNote: '素材を確認しました。' } };
          if (question.kind === 'cards' || question.kind === 'operand') return select(attached.instanceId);
        };
        return { board, source, attached, answer };
      }
      const good = prepare(candidate);
      const activated = attempt(good.board, good.source.instanceId, ability, good.answer);
      expect(activated.direct.ok).toBe(true);
      expect(activated.composed.kind).toBe('complete');
      if (cid === 12786) {
        expect(activated.direct).toMatchObject({ judgment: { status: '合法' } });
        if (!activated.direct.ok) throw Error('Expected the detach to commit');
        expect(activated.direct.value.cards.find(card => card.instanceId === good.attached.instanceId)
          ?.location).toEqual(ownGraveyard);
      }
      const bad = prepare(rejected);
      const draft = activationDraft(bad.board, bad.source.instanceId, 'self', bad.answer);
      const before = structuredClone(bad.board.state);
      const diagnostic = { code: 'activation-applicability-unmet' };
      expect(commitMoveDraft(bad.board, draft)).toMatchObject({ kind: 'refusal', diagnostic });
      expect(applyNode(bad.board.state, activated.node, bad.board.catalog))
        .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
      expect(bad.board.state).toEqual(before);
    });
});

it('[P21.UnreadRequirement] [C86.21419.on-summon.r3.activation] [C86.21419.return-and-revive.r1.activation] [C86.21423.fusion-summon.r2.activation] [C86.21423.search-spell-trap.r2.activation] [C86.21443.change-position.r1.activation] [C86.21443.recruit-medius.r2.activation] [C86.21465.declare-and-search.r3.activation] [C86.21469.place-or-search.r3.activation] [C86.21421.summon-and-set.r4.activation] [C86.21421.destroy-spell-trap.r1.activation] [C86.21422.summon-and-recover.r1.activation] [C86.21422.summon-and-return.r1.activation] [C86.21420.summon-and-draw.r1.activation] [C86.21420.weaken-monsters.r1.activation] [C86.22520.destroy-and-summon-nerva.r1.activation] [C86.22520.recruit-from-deck-or-extra.r2.activation] [C86.22138.set-spell-trap.r3.activation] [C86.22138.opponent-turn-fusion.r1.activation] [C86.12950.quick-response.r4.activation] [C86.13631.negate-monster.r4.activation] [C86.11708.quick-response.r4.activation] [C86.12749.on-normal-summon.r1.activation] [C86.12749.granted-summon.r2.activation] [C86.12786.search-beast-warrior.r1.activation] requires a contract for commit, composer and the response query on evaluator 7', () => {
  const defined = definition([clause('destroy-monster', { kind: 'move',
    selector: { side: 'other', zones: ['monster'] }, to: 'graveyard', reason: 'destroy',
    cause: 'effect' }, { phase: 'resolution' })]);
  const negate = definition([clause('negate', { kind: 'negateEffect', link: 'respondedLink' },
    { phase: 'resolution' })], {
    konamiId: 90007, timing: { phases: ['main1'], opportunity: 'linkResponse' },
  });
  const initial = scene();
  const [source, opposing] = initial.state.cards;
  const board = prepareCard(initial, opposing.instanceId, fieldMonster(0, 'opponent'));
  const check = (withContract: boolean) => {
    const ability = withContract ? defined : { ...defined, activationContract: undefined };
    const reply = withContract ? negate : { ...negate, activationContract: undefined };
    const route = withEffects(board, ability, reply);
    const result = attempt(route, source.instanceId, ability);
    if (result.composed.kind !== 'complete') throw Error(JSON.stringify(result.composed));
    const state = result.composed.session.state;
    return { ...result, query: queryResponseEligibility(state, state.window!, reply,
      route.catalog, { player: 'opponent' }) };
  };
  const unchecked = check(false);
  expect(unchecked.direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応',
    finding: { code: 'activation-contract-missing' } } });
  expect(unchecked.composed).toMatchObject({ kind: 'complete', session: { nodes: [
    { historical: { judgment: { status: '自動判定未対応',
      finding: { code: 'activation-contract-missing' } } } },
  ] } });
  expect(unchecked.query).toMatchObject({ kind: 'undecidable' });
  const checked = check(true);
  expect(checked.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(checked.composed).toMatchObject({ kind: 'complete', session: { nodes: [
    { historical: { judgment: { status: '合法' } } },
  ] } });
  expect(checked.query).toMatchObject({ kind: 'can' });
});


type Requirement = NonNullable<EffectDefinition['activationContract']>['requirement'];
type VerdictKind = 'can' | 'cannot' | 'undecidable';

function trialResponse(prepared: RouteSession, clauses: EffectClause[], requirement: Requirement,
  expected: VerdictKind, missingFact?: string) {
  const [source] = prepared.state.cards;
  const window = { kind: 'afterProcedure', id: 'window:presence-read' } as const;
  const board = { ...prepared, state: { ...prepared.state, window, turnPlayer: 'opponent' as const } };
  const ability = definition(clauses, { timing: { phases: ['main1'], opportunity: 'response' },
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'], requirement } });
  const route = withEffects(board, ability);
  const before = structuredClone(route.state);
  const result = attempt(route, source.instanceId, ability);
  expect(queryResponseEligibility(route.state, window, ability, route.catalog,
    { player: 'self', source })).toMatchObject({ kind: expected });
  expect(route.state).toEqual(before);

  if (expected === 'cannot') {
    expectPoolRefusal(result);
  } else {
    const unknown = { status: '情報不足', code: missingFact };
    const unsupported = { status: '自動判定未対応', code: 'activation-applicability-unsupported' };
    const settled = { status: '合法', code: 'binding-complete' };
    const { status, code } = expected === 'can' ? settled : (missingFact ? unknown : unsupported);
    const finding = { code };
    expect(result.direct).toMatchObject({ ok: true, judgment: { status, finding } });
    expect(result.composed).toMatchObject({ kind: 'complete', session: { nodes: [
      { historical: { judgment: { status, finding } } },
    ] } });
  }
}

const presenceRows = [
  { shape: 'destroy', omitted: 'undecidable', presentAfter: false },
  { shape: 'empty Field Zone', omitted: 'settled', presentAfter: false },
  { shape: 'occupied Field Zone', omitted: 'undecidable', presentAfter: true },
  { shape: 'Set in empty Field Zone', omitted: 'settled', presentAfter: false },
  { shape: 'Set in occupied Field Zone', omitted: 'undecidable', presentAfter: true },
  { shape: 'own Graveyard name exclusion', omitted: 'undecidable', presentAfter: false },
] as const;

describe.each(presenceRows)('checkPresence after $shape', ({ shape, omitted, presentAfter }) => {
  it.each(['present', 'absent'] as const)('checks %s on commit, draft and response query', kind => {
    const initial = authoredScene([90001, 21465, 90004, 90001, 90003], [21465]);
    const [, academy, , opposing] = initial.state.cards;
    let board = initial;
    let step: ClauseAction;
    let selector: Selector;
    if (shape === 'destroy') {
      board = prepareCard(board, opposing.instanceId, fieldMonster(0, 'opponent'));
      selector = { side: 'other', zones: ['monster'] };
      step = { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' };
    } else if (shape === 'own Graveyard name exclusion') {
      selector = { side: 'actor', zones: ['deck'], konamiIds: [21465], excludeNamesInOwnGraveyard: true };
      step = { kind: 'move', selector: { side: 'actor', zones: ['hand'], konamiIds: [21465] },
        to: 'graveyard', reason: 'send', cause: 'effect' };
    } else {
      if (presentAfter) board = prepareCard(board, academy.instanceId, forest);
      selector = { side: 'actor', zones: ['graveyard'], konamiIds: [21465] };
      step = { kind: 'move', selector: { side: 'actor', zones: ['hand'], konamiIds: [90004] },
        to: 'fieldSpell', destinationFace: shape.startsWith('Set') ? 'down' : 'up',
        reason: 'place', cause: 'effect' };
    }
    const clauses = [
      clause('move', step, { phase: 'resolution' }),
      clause('check', { kind: 'checkPresence', subject: 'condition',
        condition: kind === 'present' ? { kind, selector, minimum: 1 } : { kind, selector } },
        { phase: 'resolution' }),
      clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution', requiresApplied: 'check' }),
    ];
    const ordered = (kind === 'present') === presentAfter ? 'can' : 'cannot';
    trialResponse(board, clauses, { kind: 'process', clauseKey: 'draw' },
      omitted === 'settled' ? ordered : omitted);
    trialResponse(board, clauses, { kind: 'processGroup', order: 'ordered', clauseKeys: ['move', 'draw'] },
      ordered);
  });
});

const placementPairs = [
  ['actor', 'actor', 'up'], ['actor', 'actor', 'down'],
  ['other', 'other', 'up'], ['other', 'other', 'down'],
  ['actor', 'other', 'up'], ['other', 'actor', 'up'],
] as const;

describe.each(placementPairs)('consecutive Field Zone placements on %s then %s, face %s',
  (firstSide, secondSide, face) => {
    it.each(['present', 'absent'] as const)('checks the displaced Academy with %s', kind => {
      const initial = authoredScene([90001, 21465, 90004, 90002, 90003], [90001]);
      const place = (key: string, cid: number, destinationSide: 'actor' | 'other') =>
        clause(key, { kind: 'move', selector: { side: 'actor', zones: ['hand'], konamiIds: [cid] },
          to: 'fieldSpell', destinationFace: face, destinationSide, reason: 'place', cause: 'effect' },
        { phase: 'resolution' });
      const selector = { side: 'actor', zones: ['graveyard'], konamiIds: [21465] } as const;
      const clauses = [
        place('academy', 21465, firstSide), place('next-field-spell', 90004, secondSide),
        clause('check', { kind: 'checkPresence', subject: 'condition',
          condition: kind === 'present' ? { kind, selector, minimum: 1 } : { kind, selector } },
        { phase: 'resolution' }),
        clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution', requiresApplied: 'check' }),
      ];
      const displacesAcademy = firstSide === secondSide;
      const ordered = (kind === 'present') === displacesAcademy ? 'can' : 'cannot';
      trialResponse(initial, clauses, { kind: 'process', clauseKey: 'draw' },
        displacesAcademy ? 'undecidable' : ordered);
      trialResponse(initial, clauses, { kind: 'processGroup', order: 'ordered',
        clauseKeys: ['academy', 'next-field-spell', 'draw'] }, ordered);
    });
  });

it.each([[true, true, 'can'], [false, true, 'cannot'], [true, false, 'cannot']] as const)(
  'checks a checkPresence option with source present %s and a Deck candidate %s',
  (sourcePresent, candidatePresent, verdict) => {
    const initial = authoredScene([90001, 21465, 90002, 90003, 90004], [candidatePresent ? 21465 : 12950]);
    const board = sourcePresent ? prepareCard(initial, initial.state.cards[1].instanceId, forest) : initial;
    const field: Selector = { side: 'actor', zones: ['fieldSpell'], konamiIds: [21465], face: 'up' };
    const deck: Selector = { side: 'actor', zones: ['deck'], konamiIds: [21465] };
    const clauses = [
      clause('check', { kind: 'checkPresence', subject: 'condition',
        condition: { kind: 'present', selector: field, minimum: 1 } }, {
        phase: 'resolution', choices: [{ kind: 'option', key: 'mode', optionKeys: ['search', 'skip'] }],
      }),
      clause('search', { kind: 'move', selector: deck, to: 'hand', reason: 'addToHand', cause: 'effect' },
        { phase: 'resolution', requiresApplied: 'check',
          whenOption: { choiceKey: 'mode', optionKey: 'search' } }),
    ];
    trialResponse(board, clauses, { kind: 'process', clauseKey: 'search' }, verdict);
  });

const summonRows = [
  [21419, 'on-summon', 'summon', 21423, 'deck'],
  [21419, 'return-and-revive', 'revive', 21419, 'graveyard'],
  [21423, 'fusion-summon', 'artmage-pair', 21443, 'extraDown'],
  [21423, 'fusion-summon', 'nerva-trio', 21444, 'extraDown'],
  [21443, 'recruit-medius', 'recruit-from-deck', 21419, 'deck'],
  [21443, 'recruit-medius', 'recruit-from-other', 21419, 'hand'],
  [21443, 'recruit-medius', 'recruit-from-other', 21419, 'banished'],
  [21469, 'stop-attack', 'summon', 21419, 'hand'],
  [21421, 'summon-and-set', 'summon', 21421, 'hand'],
  [21422, 'summon-and-recover', 'summon', 21422, 'hand'],
  [21420, 'summon-and-draw', 'summon', 21420, 'hand'],
  [21486, 'recruit-and-protect', 'recruit-artmage', 21421, 'deck'],
  [21486, 'recruit-and-protect', 'recruit-named', 21419, 'deck'],
  [22520, 'destroy-and-summon-nerva', 'summon-nerva', 21444, 'extraDown'],
  [22520, 'recruit-from-deck-or-extra', 'recruit-from-deck', 21421, 'deck'],
  [22520, 'recruit-from-deck-or-extra', 'recruit-from-other', 21443, 'extraUp'],
  [12749, 'granted-summon', 'summon-from-deck', 12749, 'deck'],
  [12749, 'granted-summon', 'summon-from-hand', 12749, 'hand'],
] as const;

const activationPlacements = [
  [21465, 'activate-field-spell', 'activate-card', 'hand', 'fieldSpell'],
  [21469, 'place-or-search', 'activate-from-hand', 'hand', 'spellTrap'],
  [21469, 'place-or-search', 'activate-from-set', 'set', 'spellTrap'],
  [21486, 'recruit-and-protect', 'activate-card', 'set', 'spellTrap'],
  [13631, 'negate-monster', 'activate-from-hand', 'hand', 'spellTrap'],
  [13631, 'negate-monster', 'activate-from-set', 'set', 'spellTrap'],
] as const;
const resolutionPlacements = [
  [21469, 'place-or-search', 'place-from-deck'],
  [21469, 'place-or-search', 'place-from-graveyard'],
  [21421, 'summon-and-set', 'set-field'],
  [21421, 'summon-and-set', 'set-spell-trap'],
  [22138, 'set-spell-trap', 'set-field'],
  [22138, 'set-spell-trap', 'set-spell-trap'],
] as const;

it('covers every authored placement clause in the activation and resolution cases', () => {
  const clauses = catalog.cards.flatMap(card => card.effects.flatMap(ability =>
    ability.clauses.flatMap(entry => entry.capability === 'supported'
      && entry.action.kind === 'move' && entry.action.reason === 'place'
      ? [`${card.konamiId}/${ability.effectKey}/${entry.key}`] : [])));
  expect(new Set([...activationPlacements, ...resolutionPlacements].map(([cid, effect, clause]) =>
    `${cid}/${effect}/${clause}`))).toEqual(new Set(clauses));
});

it.each(activationPlacements)('checks the face-up activation placement for %s %s %s from %s in %s',
  (cid, key, clauseKey, origin, zone) => {
    const initial = authoredScene([cid, 21421, 90001, 90002, 90003], [21465, 21419]);
    const [source, target] = initial.state.cards;
    let board = origin === 'set' ? prepareCard(initial, source.instanceId, fieldSpellTrap(0, 'down'), 0)
      : initial;
    if (cid === 13631) board = prepareCard(board, target.instanceId, fieldMonster(0, 'opponent'));
    const result = attempt(board, source.instanceId, effect(cid, key), question =>
      question.kind === 'targets' ? select(target.instanceId) : undefined);
    expect(result.composed).toMatchObject({ kind: 'complete' });
    expect(result.direct).toMatchObject({ ok: true, value: { cards: expect.arrayContaining([
      expect.objectContaining({ instanceId: source.instanceId, location: expect.objectContaining({ zone, face: 'up' }) }),
    ]) } });
    const row = result.node.clauses.find(row => row.clauseKey === clauseKey)!;
    expect(row.operations).toContainEqual(expect.objectContaining({ kind: 'move',
      card: expect.objectContaining({ instanceId: source.instanceId }), to: expect.objectContaining({ zone, face: 'up' }) }));
    const before = structuredClone(board.state);
    const down = { ...result.node, clauses: result.node.clauses.map(recorded => ({
      ...recorded, operations: recorded.operations.map(op => op.kind === 'move' && !op.placementEffect
        && !op.replacedBy && op.to.zone === zone && op.card.instanceId === source.instanceId
        ? { ...op, to: { ...op.to, face: 'down' as const } } : op),
    })) };
    expect(applyNode(board.state, down, board.catalog)).toMatchObject({ ok: false });
    expect(board.state).toEqual(before);
  });

function resolveSummonClause(entry: EffectClause, cid: number, origin: typeof summonRows[number][4],
  prepare?: (route: RouteSession, subject: GameState['cards'][number]) => RouteSession) {
  if (entry.capability !== 'supported' || entry.action.kind !== 'summon') {
    throw Error('Expected a summon clause');
  }
  // 発動元を素材に含める融合召喚では、その登場と融合先の素材指定も必要になる。
  const needsSource = entry.action.materials?.requiresSource;
  const isolated = { ...entry, whenOption: undefined, requiresApplied: undefined, subjectChoice: undefined };
  const isSource = entry.action.selector.relation === 'effectSource';
  const deck = origin === 'deck';
  const scene = needsSource ? authoredScene([21423, cid, 21419, 21421, 21422], [])
    : authoredScene([isSource ? cid : 90001, deck || isSource ? 90001 : cid,
      90001, 90006, 90007], deck ? [cid] : []);
  const source = scene.state.cards[0];
  const subject = isSource ? source : deck
    ? scene.state.cards.find(card => card.location.zone === 'deck')! : scene.state.cards[1];
  const locations = { graveyard: ownGraveyard,
    banished: { zone: 'banished', player: 'self', face: 'up' },
    extraUp: { zone: 'extra', player: 'self', face: 'up' },
    extraDown: { zone: 'extra', player: 'self', face: 'down' } } as const satisfies Record<string, Location>;
  const board = origin === 'deck' || origin === 'hand' ? scene
    : prepareCard(scene, subject.instanceId, locations[origin]);
  const ability = definition([isolated], { konamiId: isSource ? cid : 90001 });
  const located = board.state.cards.find(card => card.instanceId === subject.instanceId)!;
  const prepared = prepare?.(board, located) ?? board;
  const activation = needsSource
    ? attempt(prepareCard(prepared, source.instanceId, fieldMonster(0)), source.instanceId,
      effect(21423, 'fusion-summon'))
    : attempt(withEffects(prepared, ability), source.instanceId, ability);
  if (activation.composed.kind !== 'complete') throw Error(JSON.stringify(activation.composed));
  const route = activation.composed.session;
  const resolve = (position: 'attack' | 'defense' | 'down') => {
    const inspected = inspectAction(route, { kind: 'resolution' }, question => {
      if (needsSource && question.kind === 'option') return select(entry.whenOption!.optionKey);
      if (question.kind === 'operand') return select(subject.instanceId);
      if (question.kind === 'slot') return select(question.candidates[0].id);
      if (question.kind === 'cards') {
        if (needsSource) {
          const materials = question.minimum === 2 ? [0, 2] : [0, 3, 4];
          return select(...materials.map(index => scene.state.cards[index].instanceId));
        }
        return select(...question.candidates.filter(candidate => !candidate.diagnostic)
          .slice(0, question.minimum).map(candidate => candidate.id));
      }
      if (question.kind === 'position') return select(position);
    });
    return { ...inspected, result: commitMoveDraft(route, inspected.draft) };
  };
  return { route, subject: subject.instanceId, resolve };
}

it('covers every authored effect summon clause in the position table', () => {
  const clauses = catalog.cards.flatMap(card => card.effects.flatMap(ability =>
    ability.clauses.flatMap(entry => entry.capability === 'supported'
      && entry.phase === 'resolution' && entry.action.kind === 'summon'
      ? [`${card.konamiId}/${ability.effectKey}/${entry.key}`] : [])));
  expect(new Set(summonRows.map(([cid, effect, clause]) => `${cid}/${effect}/${clause}`)))
    .toEqual(new Set(clauses));
});

it.each(summonRows)('checks summon face and position for %s %s %s from CID %s in %s',
  (cid, effectKey, clauseKey, target, origin) => {
    const entry = effect(cid, effectKey).clauses.find(row => row.key === clauseKey)!;
    const { route, subject, resolve } = resolveSummonClause(entry, target, origin);
    for (const position of ['attack', 'defense'] as const) {
      const { questions, result } = resolve(position);
      expect(questions.find(question => question.kind === 'position')?.candidates.map(row => row.id))
        .toEqual(['attack', 'defense']);
      if (result.kind !== 'complete') throw Error(JSON.stringify(result));
      expect(replayAction(route, result.session).cards.find(card => card.instanceId === subject)?.location)
        .toMatchObject({ zone: 'monster', face: 'up', position });
    }
    expect(resolve('down').result).toMatchObject({ kind: 'refusal' });
    const { result } = resolve('defense');
    if (result.kind !== 'complete') throw Error('Expected a face-up Defense Position summon');
    const [pass, resolved] = result.session.nodes.slice(route.nodes.length);
    const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
    const snapshot = structuredClone(before);
    for (const position of ['attack', 'defense'] as const) {
      const modified = { ...resolved.executable, clauses: resolved.executable.clauses.map(row => ({
        ...row, operations: row.operations.map(op => op.kind === 'summon'
          && (op.to.zone === 'monster' || op.to.zone === 'extraMonster')
          ? { ...op, to: { ...op.to, face: 'down' as const, position } } : op),
      })) };
      expect(applyNode(before, modified, route.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'clause-operation-invalid' },
      });
      expect(before).toEqual(snapshot);
    }
  });

it('keeps a defined face-down Special Summon and allows an older record without an explicit face', () => {
  const action = { kind: 'summon', method: 'special', selector: { side: 'actor', zones: ['hand'],
    konamiIds: [21419] } } as const;
  const declared = resolveSummonClause(clause('summon', { ...action, destinationFace: 'down' },
    { phase: 'resolution' }), 21419, 'hand');
  const { result: down } = declared.resolve('down');
  if (down.kind !== 'complete') throw Error(JSON.stringify(down));
  expect(replayAction(declared.route, down.session).cards.find(card => card.instanceId === declared.subject)
    ?.location).toMatchObject({ face: 'down', position: 'defense' });

  const old = resolveSummonClause(clause('summon', action, { phase: 'resolution' }), 21419, 'hand');
  const result = old.resolve('defense').result;
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const [pass, resolve] = result.session.nodes.slice(old.route.nodes.length);
  const board = valueOf(applyNode(old.route.state, pass.executable, old.route.catalog));
  const node: ExecutableNode = { ...resolve.executable,
    versions: { ...resolve.executable.versions, evaluator: '6' },
    fieldEntryOccurrences: undefined,
    clauses: resolve.executable.clauses.map(row => ({ ...row,
      operations: row.operations.map(op => op.kind === 'summon'
        ? { ...op, to: { ...op.to, face: 'down' as const } } : op) })),
  };
  const replayed = applyNode(board, node, old.route.catalog, 'replay');
  expect(replayed, replayed.ok ? '' : JSON.stringify(replayed.diagnostic)).toMatchObject({ ok: true });
});

it.each([
  { name: 'an explicitly face-down summon', target: 21419, origin: 'hand',
    declaredFace: 'down', legalPosition: 'defense', badPosition: 'attack' },
  { name: 'a Link Monster summoned by an effect', target: 90101, origin: 'extraDown',
    declaredFace: 'up', legalPosition: 'attack', badPosition: 'defense' },
] as const)('checks the face and position together for $name', expected => {
  const { target, origin, declaredFace, legalPosition, badPosition } = expected;
  const selector: Selector = { side: 'actor', zones: [origin === 'hand' ? 'hand' : 'extra'],
    konamiIds: [target] };
  const entry = clause('summon', { kind: 'summon', method: 'special', selector,
    destinationFace: declaredFace }, { phase: 'resolution' });
  const { route, subject, resolve } = resolveSummonClause(entry, target, origin);
  const { result, questions } = resolve(badPosition);
  expect(questions.some(question => question.kind === 'position')).toBe(false);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  expect(result.session.state.cards.find(card => card.instanceId === subject)?.location)
    .toMatchObject({ face: declaredFace, position: legalPosition });
  const [pass, resolution] = result.session.nodes.slice(route.nodes.length);
  const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
  const legal = applyNode(before, resolution.executable, route.catalog);
  expect(valueOf(legal).cards.find(card => card.instanceId === subject)?.location)
    .toMatchObject({ face: declaredFace, position: legalPosition });
  const invalid: ExecutableNode = {
    ...resolution.executable, clauses: resolution.executable.clauses.map(row => ({
      ...row, operations: row.operations.map(op => {
        if (op.kind !== 'summon' || (op.to.zone !== 'monster' && op.to.zone !== 'extraMonster')) {
          return op;
        }
        return { ...op, to: { ...op.to, position: badPosition } };
      }),
    })),
  };
  const snapshot = structuredClone(before);
  expect(applyNode(before, invalid, route.catalog)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'summon-position-invalid' },
  });
  expect(before).toEqual(snapshot);
});

const incompleteLinkRows = [
  { identity: 'unnamed monster', kind: 'anonymous', status: '情報不足',
    code: 'summon-link-type-unknown', canSummonDown: 'undecidable' },
  { identity: 'Link Arrows without monsterTypes', kind: 'known', status: 'ルール上不可能',
    code: 'summon-position-invalid', canSummonDown: 'cannot' },
] as const;

describe.each(incompleteLinkRows)('a Special Summon of $identity', row => {
  const cid = 90102;
  const selector: Selector = { side: 'actor', zones: ['extra'], face: 'down',
    attributes: { kinds: ['monster'] } };
  const summon = (destinationFace: 'up' | 'down') => clause('summon', { kind: 'summon',
    method: 'special', selector, destinationFace }, { phase: 'resolution' });
  function prepare(route: RouteSession, subject: GameState['cards'][number]) {
    const identity = row.kind === 'anonymous'
      ? { kind: 'anonymous' as const, attributes: { kinds: ['monster'] as const } }
      : subject.identity;
    const source = route.state.cards[0];
    return { ...route, state: { ...route.state, cards: [source, { ...subject, identity }] },
      catalog: { ...route.catalog, cards: route.catalog.cards.map(card => card.konamiId !== cid
        ? card : { ...card, attributes: { kinds: ['monster'] as const, linkArrows: ['up'] } }) } };
  }

  it.each(['up', 'down'] as const)('checks activation applicability for a %s summon on all three paths', face => {
    const initial = authoredScene([90001, 90002, 90002, 90002, 90002], []);
    const candidate = initial.state.cards.find(card => card.location.zone === 'extra'
      && card.identity.kind === 'known' && card.identity.konamiId === cid)!;
    const board = prepare(initial, candidate);
    trialResponse(board, [summon(face)], { kind: 'process', clauseKey: 'summon' },
      face === 'up' ? 'can' : row.canSummonDown, row.kind === 'anonymous' ? row.code : undefined);
  });

  it.each(['up', 'down'] as const)('checks resolution in %s Defense Position on both paths', face => {
    const entry = summon(face);
    const baseline = resolveSummonClause(entry, cid, 'extraDown');
    const { result: permitted } = baseline.resolve(face === 'up' ? 'defense' : 'down');
    if (permitted.kind !== 'complete') throw Error(JSON.stringify(permitted));
    const [pass, resolution] = permitted.session.nodes.slice(baseline.route.nodes.length);

    const { route, subject, resolve } = resolveSummonClause(entry, cid, 'extraDown', prepare);
    const snapshot = structuredClone(route.state);
    const attempted = resolve(face === 'up' ? 'defense' : 'down');
    expect(route.state).toEqual(snapshot);
    if (row.kind === 'anonymous') {
      expect(attempted.result).toMatchObject({ kind: 'refusal', diagnostic: { code: row.code } });
    } else if (face === 'down') {
      expect(attempted.result.kind).toBe('refusal');
    } else {
      expect(attempted.result).toMatchObject({ kind: 'complete' });
      if (attempted.result.kind !== 'complete') throw Error(JSON.stringify(attempted.result));
      expect(attempted.result.session.state.cards.find(card => card.instanceId === subject)?.location)
        .toMatchObject({ zone: 'monster', face: 'up', position: 'attack' });
    }
    applyDefenseRecord(route, pass.executable, resolution.executable, row);

    if (row.kind !== 'anonymous' || face !== 'up') return;
    const { result } = resolve('attack');
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    expect(result.session.state.cards.find(card => card.instanceId === subject)?.location)
      .toMatchObject({ zone: 'monster', face: 'up', position: 'attack' });
    expect(replayAction(route, result.session)).toEqual(result.session.state);
  });
});

function applyDefenseRecord(route: RouteSession, pass: ExecutableNode, resolution: ExecutableNode,
  { status, code }: { status: '情報不足' | 'ルール上不可能'; code: string }) {
  const before = valueOf(applyNode(route.state, pass, route.catalog));
  const snapshot = structuredClone(before);
  expect(applyNode(before, resolution, route.catalog)).toMatchObject({ ok: false, status,
    diagnostic: { code } });
  expect(before).toEqual(snapshot);
}

describe.each(['hand', 'deck'] as const)('Special Summon from %s with no recorded monster types', origin => {
  const cid = 21419;
  const selector: Selector = { side: 'actor', zones: [origin], konamiIds: [cid] };
  const summon = (destinationFace: 'up' | 'down') => clause('summon', { kind: 'summon',
    method: 'special', selector, destinationFace }, { phase: 'resolution' });
  function omitMonsterTypes(route: RouteSession): RouteSession {
    return { ...route, catalog: { ...route.catalog, cards: route.catalog.cards.map(card =>
      card.konamiId === cid ? { ...card, attributes: { kinds: ['monster'] } } : card) } };
  }

  it.each(['up', 'down'] as const)('accepts %s Defense Position through draft and direct commit', face => {
    const { route, subject, resolve } = resolveSummonClause(summon(face), cid, origin, omitMonsterTypes);
    const { result, questions } = resolve(face === 'up' ? 'defense' : 'down');
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    expect(result.session.state.cards.find(card => card.instanceId === subject)?.location)
      .toMatchObject({ zone: 'monster', face, position: 'defense' });
    const [pass, resolution, close] = result.session.nodes.slice(route.nodes.length);
    const before = valueOf(applyNode(route.state, pass.executable, route.catalog));
    const direct = applyNode(before, resolution.executable, route.catalog);
    expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    const after = valueOf(applyNode(valueOf(direct), close.executable, route.catalog));
    expect(after).toEqual(result.session.state);
    if (face === 'down') {
      expect(questions.some(question => question.kind === 'position')).toBe(false);
      const snapshot = structuredClone(before);
      const invalid: ExecutableNode = { ...resolution.executable,
        clauses: resolution.executable.clauses.map(row => ({ ...row,
          operations: row.operations.map(op => op.kind === 'summon' && op.to.zone === 'monster'
            ? { ...op, to: { ...op.to, position: 'attack' } } : op),
        })) };
      expect(applyNode(before, invalid, route.catalog)).toMatchObject({ ok: false,
        status: 'ルール上不可能', diagnostic: { code: 'summon-position-invalid' } });
      expect(before).toEqual(snapshot);
    }
  });

  it('can activate a response that requires face-down Defense Position', () => {
    const initial = authoredScene([90001, origin === 'hand' ? cid : 90002, 90002, 90002, 90002],
      origin === 'deck' ? [cid] : []);
    trialResponse(omitMonsterTypes(initial), [summon('down')],
      { kind: 'process', clauseKey: 'summon' }, 'can');
  });
});

describe.each([
  { origin: 'graveyard', cid: 21419, arrows: false, status: '情報不足' },
  { origin: 'banished', cid: 21419, arrows: false, status: '情報不足' },
  { origin: 'hand', cid: 21419, arrows: true, status: 'ルール上不可能' },
  { origin: 'hand', cid: 90101, arrows: false, status: 'ルール上不可能' },
] as const)('incomplete summon facts from $origin (CID $cid, arrows $arrows)', row => {
  const { origin, cid, arrows, status } = row;
  const code = status === '情報不足' ? 'summon-link-type-unknown' : 'extra-deck-main-zone-invalid';
  const selector: Selector = { side: 'actor', zones: [origin], konamiIds: [cid] };
  function prepare(route: RouteSession, control = false): RouteSession {
    const { state, catalog } = route;
    const registration = state.players.self.registeredDeck;
    if (registration?.registration !== 'full') throw Error('Expected a full deck registration');
    return { ...route, state: control ? { ...state, players: { ...state.players,
      self: { ...state.players.self, registeredDeck: { ...registration,
        entries: { ...registration.entries, extra: [] } } } } } : state,
    catalog: { ...catalog, cards: catalog.cards.map(card => card.konamiId !== cid ? card : {
      ...card, attributes: { kinds: ['monster'], ...(control && { level: 4 }),
        ...(!control && arrows && { linkArrows: ['up'] }) },
    }) } };
  }

  it.each(['up', 'down'] as const)('checks %s Defense through the draft, direct commit and query', face => {
    const entry = clause('summon', { kind: 'summon', method: 'special', selector,
      destinationFace: face }, { phase: 'resolution' });
    const baseline = resolveSummonClause(entry, cid, origin, route => prepare(route, true));
    const form = face === 'up' ? 'defense' : 'down';
    const result = baseline.resolve(form).result;
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    const [pass, resolution] = result.session.nodes.slice(baseline.route.nodes.length);
    const prepared = resolveSummonClause(entry, cid, origin, route => prepare(route));
    const snapshot = structuredClone(prepared.route.state);
    expect(prepared.resolve(form).result).toMatchObject({ kind: 'refusal', diagnostic: { code } });
    applyDefenseRecord(prepared.route, pass.executable, resolution.executable, { status, code });
    expect(prepared.route.state).toEqual(snapshot);

    const subject = prepared.route.state.cards.find(card => card.instanceId === prepared.subject)!;
    if (arrows) {
      expect(checkEffectSummonForm({ face: 'down', position: 'defense' }, subject, true))
        .toMatchObject({ status: 'ルール上不可能', diagnostic: { code: 'summon-position-invalid' } });
    }
    const initial = authoredScene([90001, 90002, 90002, 90002, 90002], []);
    const board = { ...initial, state: { ...initial.state, cards: [...initial.state.cards, subject] } };
    const expected = status === '情報不足' ? (face === 'up' ? 'can' : 'undecidable') : 'cannot';
    trialResponse(prepare(board), [entry], { kind: 'process', clauseKey: 'summon' }, expected, code);
  });
});

it.each(['registered', 'rank'] as const)('refuses a %s Extra Deck CID as a hypothetical response from search, direct introduction and query', proof => {
  const cid = proof === 'registered' ? 90101 : 21419;
  const ability = definition([clause('summon', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' }, destinationFace: 'down' },
  { phase: 'resolution' })], { konamiId: cid, timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: { obligation: 'optional', requirement: { kind: 'process', clauseKey: 'summon' },
      evidenceIds: ['evidence'] } });
  const initial = authoredScene([90001, 90002, 90002, 90002, 90002], []);
  const catalog = { ...initial.catalog, cards: initial.catalog.cards.map(card => card.konamiId === cid
    ? { ...card, attributes: { kinds: ['monster'] as const, ...(proof === 'rank' && { rank: 4 }) } } : card) };
  const ref = { id: 'branch:hypothetical', revision: '1' } as const;
  const window = { kind: 'afterProcedure', id: 'window:hypothetical' } as const;
  const route = withEffects({ ...initial, catalog, bookContext: { ref, archiveFor: getRouteArchive },
    state: { ...initial.state, window } }, ability);
  const snapshot = structuredClone(route.state);
  const diagnostic = { code: 'extra-deck-main-zone-invalid' };
  expect(queryResponseEligibility(route.state, window, ability, route.catalog, { player: 'opponent' }))
    .toMatchObject({ kind: 'cannot', ...diagnostic });
  expect(commitMoveDraft(route, { request: { kind: 'windowResponse', branch: ref, windowId: window.id,
    warned: [] }, answers: [{ kind: 'name', konamiId: cid }] }))
    .toMatchObject({ kind: 'refusal', diagnostic });

  const card = { instanceId: 'instance:opponent-extra', owner: 'opponent', knownTo: ['opponent'],
    identity: { kind: 'known', konamiId: cid }, location: { zone: 'hand', player: 'opponent' } } as const;
  const node = directActivation({ ...route.state, cards: [...route.state.cards, card] },
    card.instanceId, ability, 'opponent');
  const executable: ExecutableNode = { ...node, premises: [{ kind: 'introduce', cards: [card],
    assumptions: [], evidenceIds: [] }] };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, executable, route.catalog, intent)).toMatchObject({ ok: false, diagnostic });
  }
  expect(applyNode(route.state, { ...executable, versions: { ...executable.versions, evaluator: '6' } },
    route.catalog, 'replay')).toMatchObject({ ok: true });
  expect(route.state).toEqual(snapshot);
});

const bindingFacts = [
  { label: 'Level only', attributes: { level: 4 }, expected: 'can' },
  { label: 'no subtype', attributes: {}, expected: 'can' },
  { label: 'Link', attributes: { monsterTypes: ['link'] }, expected: 'cannot' },
  { label: 'Fusion', attributes: { monsterTypes: ['fusion'] }, expected: 'cannot' },
  { label: 'Synchro', attributes: { monsterTypes: ['synchro'] }, expected: 'cannot' },
  { label: 'Xyz', attributes: { monsterTypes: ['xyz'] }, expected: 'cannot' },
  { label: 'Rank only', attributes: { rank: 4 }, expected: 'cannot' },
  { label: 'Link Arrows only', attributes: { linkArrows: ['up'] }, expected: 'cannot' },
  { label: 'Main Deck Pendulum', attributes: { monsterTypes: ['pendulum'] }, expected: 'can' },
  { label: 'anonymous starting Extra Deck original', attributes: {}, expected: 'cannot' },
] as const;

describe.each(['hand', 'deck'] as const)('recorded anonymous monster in the %s', zone => {
  it.each(bindingFacts)('checks $label through the composer, direct activation and response query', row => {
    const initial = authoredScene([90001, 90002, 90002, 90002, 90003], []);
    const entry = { certainty: 'exact', copies: 1 } as const;
    const monster = { kinds: ['monster'] } as const;
    const deck = { ...initial.deck, registration: 'partial', mainTotal: 6, entries: {
      main: [{ ...entry, konamiId: 90001 }, { ...entry, konamiId: 90002, copies: 3 },
        { ...entry, copies: 2, attributes: { ...monster, archetypes: ['main-subject'] } }],
      extra: [{ ...entry, attributes: { ...monster, archetypes: ['extra-subject'] } }], side: [],
    } } as const;
    const hand = [90001, 90002, 90002, 90002].map(konamiId => ({
      card: { kind: 'card', konamiId }, use: 'available',
    } as const));
    const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'binding-facts',
      hand: [...hand, { card: { kind: 'entry', entryIndex: 2 }, use: 'available' }] }));
    const route = valueOf(startRouteSession(deck, opening, initial.catalog, initial.getCard));
    const extra = row.label === 'anonymous starting Extra Deck original';
    const subject = extra ? opening.remaining.extra[0] : zone === 'hand'
      ? opening.hand[4].card : opening.remaining.main[0];
    const archetypes = [extra ? 'extra-subject' : 'main-subject'];
    const location = { zone, player: 'self' } as const;
    const identity = { kind: 'anonymous', attributes: { ...monster, archetypes, ...row.attributes } } as const;
    const cards = route.state.cards.map((card, index) => card.instanceId === subject.instanceId
      ? { ...card, location, identity }
      : { ...card, location: index === 0 ? fieldMonster(0) : ownGraveyard });
    const selector: Selector = { side: 'actor', zones: [zone], attributes: monster };
    const summon = clause('summon', { kind: 'summon', method: 'special', selector,
      destinationFace: 'down' }, { phase: 'resolution' });
    trialResponse({ ...route, state: { ...route.state, cards } }, [summon],
      { kind: 'process', clauseKey: 'summon' }, row.expected);
  });
});
