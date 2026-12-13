import { expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { applyNode, getExpectedUsageTransitions, type GameState } from '../../src/core';
import { commitMoveDraft, startRouteSession, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { specify } from '../core/helpers/reducerBoards';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius }
  from '../fixtures/routes/artmageScenario';
import { ram } from '../fixtures/routes/zoodiacScenario';
import { inspectAction } from '../moves/chainScene';
import { at, select } from '../moves/draftScene';
import { activationDraft, directActivation, fieldMonster, prepareCard } from './activationAuditScene';

const catalog = valueOf(loadAuthoredCatalog());
const fusion = catalog.cards.find(card => card.konamiId === beast)!.effects
  .find(effect => effect.effectKey === 'fusion-summon')!;
const nerva = 21444;
const maiden = 22138;
type Card = GameState['cards'][number];

function announce(target: number, hand: number[], isLegal = true, graveyardMaterial?: number) {
  const cards = [beast, ...hand, academy, burnish, maecenas].slice(0, 5);
  const deck = { ...fullDeck, context: { format: 'OCG' as const }, mainTotal: cards.length,
    entries: { main: cards.map(konamiId => ({ konamiId, copies: 1 })),
      extra: [{ konamiId: target, copies: 1 }], side: [] } };
  const { opening } = start(deck, specify(cards.map(konamiId => ({ kind: 'card', konamiId }))));
  const base = valueOf(startRouteSession(deck, opening, catalog, () => undefined));
  const [source] = base.state.cards;
  let route = prepareCard(base, source.instanceId, fieldMonster(0));
  if (graveyardMaterial !== undefined) {
    const material = route.state.cards.find(card =>
      card.identity.kind === 'known' && card.identity.konamiId === graveyardMaterial)!;
    route = prepareCard(route, material.instanceId, { zone: 'graveyard', player: 'self' });
  }
  const snapshot = structuredClone(route.state);
  const draft = activationDraft(route, source.instanceId, 'self', question =>
    question.kind === 'effect'
      ? select(question.candidates.find(row => row.effect?.effectKey === fusion.effectKey)!.id)
      : undefined);
  const composed = commitMoveDraft(route, draft);
  const node = directActivation(route.state, source.instanceId, fusion);
  if (node.lifecycle.kind !== 'activate') throw Error('Expected activation');
  const { link } = node.lifecycle;
  node.usageTransitions = fusion.usage.flatMap(policy =>
    getExpectedUsageTransitions(route.state, node, fusion, policy, true, link.source, link) ?? []);
  const direct = applyNode(route.state, node, catalog);
  expect(route.state).toEqual(snapshot);
  if (!isLegal) {
    const diagnostic = { code: 'activation-applicability-unmet' };
    expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
    expect(direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
    return;
  }
  expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  if (composed.kind !== 'complete') throw Error(JSON.stringify(composed));
  return composed.session;
}

function checkMaterials(route: RouteSession, valid: Card[], ...invalid: Card[][]) {
  const target = route.state.cards.find(card => card.location.zone === 'extra')!;
  const recipe = valid.length === 3 ? 'nerva-trio' : 'artmage-pair';
  const initial = structuredClone(route.state);
  const resolve = (materials: Card[]) => {
    const { draft } = inspectAction(route, { kind: 'resolution' }, question => {
      if (question.kind === 'option') return select(recipe);
      if (question.kind === 'operand') return select(target.instanceId);
      if (question.kind === 'cards') return select(...materials.map(card => card.instanceId));
      if (question.kind === 'slot') return select('monster/self/1');
      if (question.kind === 'position') return select('attack');
    });
    return commitMoveDraft(route, draft);
  };
  const result = resolve(valid);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const [pass, resolution] = result.session.nodes.slice(route.nodes.length);
  const before = valueOf(applyNode(route.state, pass.executable, catalog));
  const snapshot = structuredClone(before);
  const node = resolution.executable;
  expect(node.processing.mode).toBe('automatic');
  expect(node.fieldEntryDefinitions).toContainEqual(expect.objectContaining({
    effectKey: 'fusion-materials',
  }));
  const allowed = applyNode(before, node, catalog);
  expect(allowed).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  for (const state of [result.session.state, valueOf(allowed)]) {
    for (const material of valid) {
      expect(state.cards.find(card => card.instanceId === material.instanceId)?.location)
        .toEqual(graveyard);
    }
    expect(state.cards.find(card => card.instanceId === target.instanceId)?.location)
      .toMatchObject({ zone: 'monster', slot: 1, face: 'up' });
  }
  for (const materials of invalid) {
    const attempt = resolve(materials);
    expect(attempt.kind).toBe('refusal');
    const forged = { ...node, clauses: node.clauses.map(row => ({
      ...row,
      choices: row.choices.map(choice => choice.kind !== 'cards' ? choice : { ...choice,
        cards: materials.map(card => card.instanceId),
        fromHand: materials.map(card => card.location.zone === 'hand' ? card.location.player : null),
      }),
      operations: row.operations.map(operation => operation.kind !== 'summon' ? operation : {
        ...operation, materials: materials.map(card => ({ card: at(card), to: graveyard })),
      }),
    })) };
    const denied = applyNode(before, forged, catalog);
    if (materials.length === valid.length) {
      const fromGraveyard = materials.some(card => card.location.zone === 'graveyard');
      const diagnostic = { code: fromGraveyard ? 'selector-mismatch' : 'fusion-materials-mismatch' };
      expect(denied).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
      expect(attempt).toMatchObject({ kind: 'refusal', diagnostic });
    } else {
      expect(denied).toMatchObject({ ok: false, diagnostic: { code: 'clause-quantity-invalid' } });
    }
    expect(before).toEqual(snapshot);
    expect(route.state).toEqual(initial);
  }
}

it('[C86.21423.fusion-summon.r2] [C86.21423.fusion-summon.r2.clause:verify-materials] [C86.21423.fusion-summon.r2.clause:artmage-pair] [C86.21423.fusion-summon.r2.clause:nerva-trio] [C86.21423.fusion-summon.r2.clause:other-materials] [C86.21423.fusion-summon.r2.activation] [C87.21444.FusionMaterials] checks all three Beast recipes at announcement and resolution', () => {
  announce(diactorus, [medius]);
  announce(diactorus, [ram], false);
  announce(nerva, [graflare, litera]);
  announce(nerva, [graflare, ram], false);
  const pair = announce(diactorus, [medius, ram, litera])!;
  const [source, named, wrong, other] = pair.state.cards;
  checkMaterials(pair, [source, named], [source, wrong], [other, named],
    [source], [source, named, other]);
  const trio = announce(nerva, [graflare, litera, ram])!;
  const [caster, first, second, substitute] = trio.state.cards;
  checkMaterials(trio, [caster, first, second], [caster, first, substitute]);
  const alternative = announce(maiden, [graflare, litera])!;
  checkMaterials(alternative, alternative.state.cards.slice(0, 2));
  const secondPair = announce(maiden, [medius, litera])!;
  const [summoner, nonArtmage, eligible] = secondPair.state.cards;
  checkMaterials(secondPair, [summoner, eligible], [summoner, nonArtmage]);
});

it('[C86.21443.fusion-materials.r1] [C86.21443.fusion-materials.r1.clause:verify-fusion-materials] requires Medius for Diactorus', () => {
  const pair = announce(diactorus, [medius])!;
  checkMaterials(pair, pair.state.cards.slice(0, 2));
  announce(diactorus, [ram], false);
});

it('[C86.22138.fusion-materials.r1] [C86.22138.fusion-materials.r1.clause:verify-fusion-materials] requires two Artmage monsters for Maiden', () => {
  const pair = announce(maiden, [litera])!;
  checkMaterials(pair, pair.state.cards.slice(0, 2));
  announce(maiden, [medius], false);
});

it('refuses Graveyard materials for both Beast choices even when the recipe matches', () => {
  announce(maiden, [fineMelt], false, fineMelt);
  announce(nerva, [graflare, fineMelt], false, fineMelt);
  for (const target of [maiden, nerva]) {
    const route = announce(target, [graflare, litera, fineMelt], true, fineMelt)!;
    const [source, first, second, graveyard] = route.state.cards;
    const required = target === maiden ? [source] : [source, first];
    checkMaterials(route, [...required, second], [...required, graveyard]);
  }
});

it('checks the destination after vacating the source and the other material', () => {
  const active = announce(diactorus, [medius, litera])!;
  const [source, named, other] = active.state.cards;
  const target = active.state.cards.find(card => card.location.zone === 'extra')!;
  function resolve(route: RouteSession) {
    const { draft } = inspectAction(route, { kind: 'resolution' }, question => {
      if (question.kind === 'option') return select('artmage-pair');
      if (question.kind === 'operand') return select(target.instanceId);
      if (question.kind === 'cards') return select(named.instanceId, source.instanceId);
      if (question.kind === 'slot') return select('extraMonster/false/1');
      if (question.kind === 'position') return select('defense');
    });
    return commitMoveDraft(route, draft);
  }
  const result = resolve(active);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const [pass, fusion] = result.session.nodes.slice(active.nodes.length);
  const allowed = valueOf(applyNode(active.state, pass.executable, catalog));
  expect(applyNode(allowed, fusion.executable, catalog)).toMatchObject({ ok: true,
    judgment: { status: '合法', evidenceIds: expect.arrayContaining(['card-21443']) } });
  const blocked = prepareCard(active, other.instanceId, { zone: 'extraMonster', slot: 0,
    controller: 'self', face: 'up', position: 'attack', occurrenceId: 'occurrence:occupied' });
  const before = structuredClone(blocked.state);
  expect(resolve(blocked)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'summon-location-invalid' } });
  expect(blocked.state).toEqual(before);
  const passed = valueOf(applyNode(blocked.state, pass.executable, catalog));
  const snapshot = structuredClone(passed);
  expect(applyNode(passed, fusion.executable, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'summon-location-invalid' } });
  expect(passed).toEqual(snapshot);
});
