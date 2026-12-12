import { expect, it } from 'vitest';
import { applyNode, decodeCardDefinition, getSummonFacts, type CardDefinition, type EffectDefinition,
  type ExecutableNode } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, startRouteSession, type RouteSession } from '../../src/moves';
import { catalog } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { faceUpExtra, graveyard, specify } from '../core/helpers/reducerBoards';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, medius }
  from '../fixtures/routes/artmageScenario';
import { maiden, nervedo, resolution } from '../fixtures/trials/trialBook';
import { fieldMonster, prepareCard, spellTrapActivation } from '../rulesLedger/activationAuditScene';
import { confirm, inspectAction } from './chainScene';
import { clause, select, selectorChoice } from './draftScene';
import { instance, play } from './routeChoices';

const procedure = 'C86.22138.discard-and-release.r1';
const recipe = 'C86.22138.fusion-materials.r1';
const subject = { player: 'self', scope: 'cardName', konamiId: maiden, policyKey: 'summon-once' };
const identity = { kind: 'known', konamiId: maiden } as const;

function prepare(hand: number[], extra: CardDefinition[] = []) {
  const deck = { ...fullDeck, mainTotal: hand.length, entries: {
    main: hand.map(konamiId => ({ konamiId, copies: 1 })), side: [],
    extra: [{ konamiId: maiden, copies: 2 }, { konamiId: diactorus, copies: 1 }],
  } };
  const { opening } = start(deck, specify(hand.map(konamiId => ({ kind: 'card', konamiId }))));
  return valueOf(startRouteSession(deck, opening,
    { ...catalog, cards: [...catalog.cards, ...extra] }, () => undefined));
}

function attemptProcedure(route: RouteSession, discard: number, tribute: number,
  copy = 1, position = 'attack', destination?: string) {
  return inspectAction(route, { kind: 'specialProcedure' }, question => {
    switch (question.kind) {
      case 'source': return select(instance(route, maiden, copy));
      case 'operand': return select(instance(route, discard));
      case 'cards': return select(instance(route, tribute));
      case 'slot': return select(destination ?? (copy === 1 ? 'monster/self/3' : 'monster/self/4'));
      case 'position': return select(position);
    }
  });
}

function checkRefusal(route: RouteSession, action: ReturnType<typeof inspectAction>,
  node: ExecutableNode, code?: string, status = '条件を満たさない') {
  const before = structuredClone(route.state);
  const refused = commitMoveDraft(route, action.draft);
  expect(refused).toMatchObject({ kind: 'refusal' });
  if (action.draft.request.kind === 'specialProcedure') {
    expect(refused.preview.operations).toEqual([]);
    expect(refused.preview.state).toEqual(before);
  }
  const direct = applyNode(route.state, node, route.catalog, 'commit');
  expect(direct).toMatchObject({ ok: false, status,
    ...(code && { diagnostic: { code } }) });
  expect(route.state).toEqual(before);
}

function checkSuccess(route: RouteSession, next: RouteSession) {
  let state = route.state;
  for (const { executable } of next.nodes.slice(route.nodes.length)) {
    expect(executable.processing.mode).toBe('automatic');
    const result = applyNode(state, executable, route.catalog, 'commit');
    if (executable.lifecycle.kind !== 'pass' && executable.lifecycle.kind !== 'closeChain') {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
    state = valueOf(result);
  }
  expect(state).toEqual(next.state);
  return next;
}

it('refuses to queue the optional Set when the Deck is empty, through the draft and commit', () => {
  const route = prepare([burnish, nervedo, medius, litera, beast]);
  const before = structuredClone(route.state);
  const action = attemptProcedure(route, burnish, nervedo);
  if (action.read.kind !== 'complete') throw Error('Expected the optional trigger');
  const candidate = action.read.optionalQuestion!.candidates.find(row => row.effect?.konamiId === maiden)!;
  const node = confirm(route, action.draft).nodes[0].executable;
  if (node.lifecycle.kind !== 'procedure') throw Error('Expected the summon');
  const triggerOrder = [{ source: candidate.card!, effect: candidate.effect! }];
  const diagnostic = { code: 'activation-applicability-unmet' };
  expect(commitMoveDraft(route, answerMoveDraft(action.draft, select(candidate.id))))
    .toMatchObject({ kind: 'refusal', diagnostic });
  expect(applyNode(route.state, { ...node, lifecycle: { ...node.lifecycle, triggerOrder } },
    route.catalog, 'commit')).toMatchObject({ ok: false, diagnostic });
  expect(route.state).toEqual(before);
});

const procedureRows = [procedure, procedure + '.condition:1', ...['verify-tribute',
  'release-to-graveyard', 'release-to-extra', 'special-summon'].map(key => procedure + '.clause:' + key),
  'C87.22138.HandRelease', 'C87.22138.FaceDownRelease'];

it(procedureRows.map(row => '[' + row + ']').join(' ') + ' checks the discard and release procedure', () => {
  for (const [zone, tribute, destination] of [
    ['up', nervedo, faceUpExtra], ['down', nervedo, faceUpExtra],
    ['down', fineMelt, graveyard], ['hand', fineMelt, graveyard], ['hand', nervedo, graveyard],
  ] as const) {
    let ready = prepare([burnish, tribute, medius, litera, beast]);
    const released = instance(ready, tribute);
    if (zone !== 'hand') {
      const location = zone === 'up' ? fieldMonster(3)
        : { ...fieldMonster(3), position: 'defense', face: 'down' } as const;
      ready = prepareCard(ready, released, location, zone === 'down' ? 0 : undefined);
    }
    const action = attemptProcedure(ready, burnish, tribute);
    expect(action.questions[0]).toMatchObject({ kind: 'source', legendText: expect.any(String) });
    const next = checkSuccess(ready, confirm(ready, action.draft));
    expect(next.state.chain).toBeNull();
    expect(next.nodes).toHaveLength(1);
    const node = next.nodes[0].executable;
    expect(node.lifecycle.kind).toBe('procedure');
    expect(node.fieldEntryDefinitions).toContainEqual(expect.objectContaining({
      konamiId: maiden, effectKey: 'fusion-materials', revision: '2',
    }));
    const [discard, summon] = node.clauses.flatMap(row => row.operations);
    expect(discard).toMatchObject({ kind: 'move', reason: 'discard',
      card: { instanceId: instance(ready, burnish) }, to: graveyard });
    if (summon.kind !== 'summon') throw Error('Missing procedure summon');
    expect(summon).toMatchObject({ method: 'special', materials: [
      { card: { instanceId: released }, to: destination }], to: { face: 'up', slot: 3 } });
    const window = { nodeId: node.id, actor: 'self', windowId: next.state.window!.id };
    expect(next.state.windowEvents).toMatchObject([
      { ...window, kind: 'move', method: 'discard', instanceId: instance(ready, burnish),
        from: { zone: 'hand' }, to: graveyard },
      { ...window, kind: 'move', method: 'release', instanceId: released,
        from: summon.materials[0].card.location, to: destination },
      { ...window, kind: 'summon', method: 'special', instanceId: summon.card.instanceId,
        from: { zone: 'extra', face: 'down' }, to: summon.to },
    ]);
    const [, release, arrival] = next.state.windowEvents!;
    expect(release.group).not.toBe(arrival.group);
    const facts = getSummonFacts(summon, ready.catalog, identity);
    expect(facts.isProperSummon).toBe(true);
    expect(facts.isFusionSummon).toBe(false);
    expect(facts.fusionMaterials).toEqual([summon.materials[0].card]);
    expect(next.state.cards.find(card => card.instanceId === released)?.location).toEqual(destination);
    expect(next.state.usages).toMatchObject([{ subject, consumed: 1, reservations: [] }]);

    let lower = prepare([burnish, graflare, medius, litera, beast]);
    const other = instance(lower, graflare);
    if (zone !== 'hand') lower = prepareCard(lower, other,
      summon.materials[0].card.location, zone === 'down' ? 0 : undefined);
    const lowNode = { ...node, clauses: node.clauses.map(row => ({ ...row,
      choices: row.choices.map(choice => choice.kind !== 'cards' ? choice : { ...choice, cards: [other] }),
      operations: row.operations.map(operation => operation !== summon ? operation
        : { ...summon, materials: [{ card: { ...summon.materials[0].card, instanceId: other },
          to: graveyard }] }) })) };
    checkRefusal(lower, attemptProcedure(lower, burnish, graflare), lowNode);
    // 台帳の ProcedureData にあるレベル 4 の対照も、現行データのレベル 5 と別に試す。
    if (zone === 'up') {
      const variants = lower.catalog.cards.map(card => card.konamiId === graflare
        ? { ...card, attributes: { ...card.attributes, level: 4 } } : card);
      const four = { ...lower, catalog: { ...lower.catalog, cards: variants } };
      checkRefusal(four, attemptProcedure(four, burnish, graflare), lowNode);
    }
    const cards = ready.catalog.cards.map(card => card.konamiId !== tribute ? card
      : { ...card, attributes: { ...card.attributes, archetypes: [] } });
    const unrelated = { ...ready, catalog: { ...ready.catalog, cards } };
    checkRefusal(unrelated, attemptProcedure(unrelated, burnish, tribute), node);
    const down = attemptProcedure(ready, burnish, tribute, 1, 'down');
    expect(down.questions.find(row => row.kind === 'position')?.candidates.map(row => row.id))
      .toEqual(['attack', 'defense']);
    const placement = summon.to;
    if (placement.zone !== 'monster') throw Error('Missing Main Monster Zone');
    const invalid = { ...node, clauses: node.clauses.map(row => ({ ...row,
      operations: row.operations.map(operation => operation !== summon ? operation
        : { ...summon, to: { ...placement, face: 'down', position: 'defense' } } as const) })) };
    checkRefusal(ready, down, invalid, 'clause-operation-invalid', 'ルール上不可能');
    const noSpell = prepareCard(ready, instance(ready, burnish), graveyard);
    checkRefusal(noSpell, attemptProcedure(noSpell, medius, tribute), { ...node,
      clauses: node.clauses.map(row => ({ ...row, operations: row.operations.map(operation =>
        operation.kind !== 'move' ? operation : { ...operation,
          card: { ...operation.card, instanceId: instance(noSpell, medius) } }) })) });
    const reserved = { ...ready, state: { ...ready.state, reserved: [instance(ready, burnish)] } };
    checkRefusal(reserved, attemptProcedure(reserved, burnish, tribute), node);
  }
});

function normalSpell(name: string, effect: EffectDefinition): CardDefinition {
  return { konamiId: effect.konamiId, name, revision: '1', aliases: [], effects: [effect],
    attributes: { kinds: ['spell'] }, evidenceIds: [] };
}

it('rejects a missing procedure payment or a bare summon claiming the same method', () => {
  const ready = prepare([burnish, nervedo, medius, litera, beast]);
  const { draft } = attemptProcedure(ready, burnish, nervedo);
  const node = confirm(ready, draft).nodes[0].executable;
  const [, step] = node.clauses;
  const [summon] = step.operations;
  if (summon.kind !== 'summon') throw Error('Missing procedure summon');
  const before = structuredClone(ready.state);
  const unpaid = applyNode(ready.state, { ...node, clauses: [step] }, ready.catalog, 'commit');
  expect(unpaid).toMatchObject({ ok: false, diagnostic: { code: 'clause-missing' } });
  const bare = { ...node, versions: { ...node.versions, definitions: [] },
    clauses: [{ ...step, choices: [], operations: [{ ...summon, materials: [] }] }] };
  expect(applyNode(ready.state, bare, ready.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'summon-policy-violated' } });
  expect(ready.state).toEqual(before);
});

it('refuses an unrelated effect that Special Summons from the Extra Deck', () => {
  const activate = spellTrapActivation(90093, 'hand', 'open');
  const summon = clause('summon', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: ['extra'], face: 'down' } }, { phase: 'resolution' });
  const spell = normalSpell('Special Summon', { ...activate, clauses: [...activate.clauses, summon],
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'process', clauseKey: summon.key } } });
  const ready = prepare([spell.konamiId, nervedo, medius, litera, beast], [spell]);
  const active = checkSuccess(ready, confirm(ready, tryFusion(ready, spell.konamiId).draft));
  const legal = play(active, resolution, { slot: 0, cards: { summon: instance(ready, diactorus) } });
  checkSuccess(active, legal);
  const before = structuredClone(active.state);
  const rejected = inspectAction(active, resolution, question => {
    if (question.kind === 'operand') return select(instance(ready, maiden));
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
  });
  expect(commitMoveDraft(active, rejected.draft)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'summon-policy-violated' } });
  const [pass, resolve] = legal.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, pass, active.catalog));
  const original = structuredClone(state);
  const forged = { ...resolve, clauses: resolve.clauses.map(row => ({ ...row,
    operations: row.operations.map(operation => operation.kind === 'summon' ? { ...operation,
      card: { ...operation.card, instanceId: instance(ready, maiden) } } : operation) })) };
  expect(applyNode(state, forged, active.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'summon-policy-violated' } });
  expect(active.state).toEqual(before);
  expect(state).toEqual(original);
});

const limitRows = [recipe, recipe + '.condition:2', recipe + '.clause:verify-summon-limit',
  procedure + '.clause:verify-summon-limit'];

function tryFusion(route: RouteSession, source: number) {
  return inspectAction(route, { kind: 'activation', source: instance(route, source) }, question => {
    if (question.kind === 'effect' && source === beast) {
      return select(question.candidates.find(row => row.effect?.effectKey === 'fusion-summon')!.id);
    }
    if (question.kind === 'windowTiming') return select('pass');
    if (question.kind === 'slot') return select(question.candidates[0].id);
  });
}

function summonByFusion(ready: RouteSession, source: number, copy: number) {
  const active = checkSuccess(ready, confirm(ready, tryFusion(ready, source).draft));
  const pair = source === beast ? [beast, litera] : [graflare, fineMelt];
  const action = inspectAction(active, resolution, question => {
    if (question.kind === 'option') return select('artmage-pair');
    if (question.kind === 'cards') return select(...pair.map(cid => instance(active, cid)));
    if (question.kind === 'operand') return select(instance(active, maiden, copy));
    if (question.kind === 'slot') return select(copy === 1 ? 'monster/self/0' : 'monster/self/4');
    if (question.kind === 'position') return select('attack');
  });
  const next = checkSuccess(active, confirm(active, action.draft));
  const summon = next.nodes.at(-2)!.executable.clauses.flatMap(row => row.operations)
    .find(operation => operation.kind === 'summon')!;
  expect(summon.card.instanceId).toBe(instance(ready, maiden, copy));
  const events = next.state.windowEvents!.filter(event => event.nodeId === next.nodes.at(-2)!.executable.id);
  expect(events).toMatchObject([
    ...summon.materials.map(({ card, to }) => ({ kind: 'move', method: 'material',
      instanceId: card.instanceId, from: card.location, to })),
    { kind: 'summon', instanceId: summon.card.instanceId, from: summon.card.location,
      method: 'fusion', to: summon.to },
  ]);
  expect(events[0].group).toBe(events[1].group);
  expect(events[2].group).not.toBe(events[1].group);
  expect(getSummonFacts(summon, next.catalog, identity)).toMatchObject({
    isProperSummon: true, isFusionSummon: true, fusionMaterials: summon.materials.map(row => row.card),
  });
  return next;
}

function checkSecondAttempt(used: RouteSession, source: number | 'procedure',
  discard = academy, tribute = diactorus) {
  const usage = used.state.usages.find(row => row.subject.scope === 'cardName'
    && row.subject.konamiId === maiden);
  expect(usage).toMatchObject({ subject, consumed: 1, reservations: [] });
  // 同じ盤面・別個体で、特殊召喚の回数だけを未使用に戻した対照を置く。
  const state = { ...used.state, usages: used.state.usages.filter(row => row !== usage) };
  const control = { ...used, state };
  const attempt = (route: RouteSession) => source === 'procedure'
    ? attemptProcedure(route, discard, tribute, 2) : tryFusion(route, source);
  const success = source === 'procedure' ? checkSuccess(control, confirm(control, attempt(control).draft))
    : summonByFusion(control, source, 2);
  const first = success.nodes.slice(used.nodes.length).map(row => row.executable);
  const rejected = attempt(used);
  expect(commitMoveDraft(used, rejected.draft)).toMatchObject({ kind: 'refusal' });
  const before = structuredClone(used.state);
  const passed = first[0].lifecycle.kind === 'pass'
    ? valueOf(applyNode(used.state, first.shift()!, used.catalog)) : used.state;
  const snapshot = structuredClone(passed);
  expect(applyNode(passed, first[0], used.catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: {
      code: source === 'procedure' ? 'summon-limit-reached' : 'activation-applicability-unmet',
    },
  });
  expect(used.state).toEqual(before);
  expect(passed).toEqual(snapshot);
}

it(limitRows.map(row => '[' + row + ']').join(' ') + ' shares the successful summon limit across both methods', () => {
  let ready = prepare([beast, litera, academy, burnish, nervedo]);
  for (const [slot, cid] of [beast, litera, diactorus].entries()) {
    ready = prepareCard(ready, instance(ready, cid), fieldMonster(slot));
  }
  const first = checkSuccess(ready, confirm(ready, attemptProcedure(ready, academy, diactorus).draft));
  checkSecondAttempt(first, beast);
  checkSecondAttempt(first, 'procedure', burnish, nervedo);
  checkSecondAttempt(summonByFusion(ready, beast, 1), 'procedure');

  const polymerization = spellTrapActivation(90091, 'hand', 'open');
  const pair = { ...selectorChoice('pair', { side: 'actor', zones: ['hand', 'monster'],
    attributes: { kinds: ['monster'] } }, 2), minimum: 2 };
  const fuse = clause('fusion', { kind: 'summon', method: 'fusion',
    selector: { side: 'actor', zones: ['extra'], face: 'down', konamiIds: [maiden] },
    materials: { choiceKey: pair.key, to: 'graveyard' } }, { choices: [pair], phase: 'resolution' });
  const spell = normalSpell('融合', { ...polymerization, clauses: [...polymerization.clauses, fuse],
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'process', clauseKey: fuse.key } } });
  let other = prepare([beast, litera, spell.konamiId, graflare, fineMelt], [spell]);
  other = prepareCard(other, instance(other, beast), fieldMonster(0));
  other = prepareCard(other, instance(other, litera), fieldMonster(1));
  checkSecondAttempt(summonByFusion(other, beast, 1), spell.konamiId);
});

function prepareUnusedRevival() {
  const reborn = spellTrapActivation(90092, 'hand', 'open');
  const monsters = { side: 'actor', zones: ['graveyard'], attributes: { kinds: ['monster'] } } as const;
  const target = clause('pick', { kind: 'choose' }, {
    choices: [{ ...selectorChoice('target', monsters), kind: 'targets' }] });
  const revive = clause('revive', { kind: 'summon', method: 'special', selector: monsters },
    { phase: 'resolution', subjectChoice: 'target' });
  const spell = normalSpell('死者蘇生', { ...reborn, clauses: [...reborn.clauses, target, revive],
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'process', clauseKey: revive.key, at: 'afterCosts',
        binding: { kind: 'target', clauseKey: target.key, choiceKey: 'target' } } } });
  // 前のターンに正規に融合召喚され、激流葬で破壊された２体。
  let route = prepare([spell.konamiId, graflare, litera, fineMelt, nervedo], [spell]);
  for (const cid of [maiden, diactorus]) route = prepareCard(route, instance(route, cid), graveyard);
  return { route, source: instance(route, spell.konamiId) };
}

it(`[${recipe}] [${recipe}.condition:1] [${procedure}.condition:1] refuses revival even with an unused limit`, () => {
  const { route, source } = prepareUnusedRevival();
  expect(route.state.usages).toEqual([]);
  const target = (cid: number) => inspectAction(route, { kind: 'activation', source }, question => {
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'targets') return select(instance(route, cid));
  });
  const active = checkSuccess(route, confirm(route, target(diactorus).draft));
  const revived = checkSuccess(active, play(active, resolution, { slot: 0 }));
  expect(revived.state.cards.find(card => card.instanceId === instance(route, diactorus))
    ?.location.zone).toBe('monster');
  const node = active.nodes[0].executable;
  const invalid = { ...node, clauses: node.clauses.map(row => ({ ...row,
    choices: row.choices.map(choice => choice.kind !== 'targets' ? choice
      : { ...choice, cards: [instance(route, maiden)] }) })) };
  checkRefusal(route, target(maiden), invalid, 'activation-applicability-unmet');
});

it('uses a vacated Extra Monster Zone and rejects occupying both after the release', () => {
  const opening = prepare([burnish, nervedo, medius, litera, beast]);
  const zone = { zone: 'extraMonster', slot: 0, controller: 'self', face: 'up', position: 'attack',
    occurrenceId: 'occurrence:extra' } as const;
  const ready = prepareCard(opening, instance(opening, diactorus), zone);
  const released = attemptProcedure(ready, burnish, diactorus, 1, 'attack', 'extraMonster/false/0');
  const next = checkSuccess(ready, confirm(ready, released.draft));
  expect(next.state.cards.find(card => card.instanceId === instance(ready, maiden))?.location)
    .toMatchObject({ zone: 'extraMonster', slot: 0 });
  const legal = attemptProcedure(opening, burnish, nervedo, 1, 'attack', 'extraMonster/false/1');
  const node = checkSuccess(opening, confirm(opening, legal.draft)).nodes[0].executable;
  const blocked = attemptProcedure(ready, burnish, nervedo, 1, 'attack', 'extraMonster/false/1');
  checkRefusal(ready, blocked, node, 'summon-location-invalid', 'ルール上不可能');
});

it('binds the procedure and shared limit after the card and keys are reassigned', () => {
  const original = catalog.cards.find(card => card.konamiId === maiden)!;
  const renamed = new Map<string | number, string | number>([
    [maiden, 90094], ['fusion-materials', 'recipe'], ['discard-and-release', 'summon-self'],
    ['discard', 'payment'], ['special-summon', 'placement'], ['tribute', 'material'],
    ['summon-once', 'shared'],
  ]);
  const copy = JSON.parse(JSON.stringify(original), (key, value) =>
    key === 'reason' ? value : renamed.get(value) ?? value);
  const changed = valueOf(decodeCardDefinition(copy));
  const base = prepare([burnish, nervedo, medius, litera, beast]);
  const cards = base.state.cards.map(card => card.identity.kind === 'known'
    && card.identity.konamiId === maiden
    ? { ...card, identity: { kind: 'known' as const, konamiId: changed.konamiId } } : card);
  const ready = { ...base, state: { ...base.state, cards },
    catalog: { ...base.catalog, cards: base.catalog.cards.map(card => card === original ? changed : card) } };
  const action = attemptProcedure(ready, burnish, nervedo);
  const next = checkSuccess(ready, confirm(ready, action.draft));
  const node = next.nodes[0].executable;
  expect(node.clauses.map(row => row.clauseKey)).toEqual(['payment', 'placement']);
  expect(next.state.usages).toMatchObject([{ subject: { konamiId: 90094, policyKey: 'shared' },
    consumed: 1 }]);
  const recipe = copy.effects.find((effect: EffectDefinition) => effect.summonPolicy);
  recipe.summonPolicy.procedureKey = 'absent';
  expect(decodeCardDefinition(copy)).toMatchObject({ ok: false, diagnostic: { code: 'invalid-choice' } });
});
