import { expect, it } from 'vitest';
import { applyNode, applyOperations, classifyLinkResolution, getExpectedUsageTransitions, introduceHandCard,
  type ChainLink, type EffectDefinition,
  type InstanceId, type Player } from '../../src/core';
import { commitMoveDraft, type DraftQuestion, type RouteSession } from '../../src/moves';
import { activateSpellTrap, catalog, getEffect, reference } from '../core/helpers/artmageScene';
import { inspectAction } from '../moves/chainScene';
import { clause, definition, reference as pin, select } from '../moves/draftScene';
import { play } from '../moves/routeChoices';
import { directActivation, expectDirectRefusal, expectDraftRefusal, fieldMonster, fieldSpellTrap, prepareCard,
  spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const impermanence = 13631;
const ash = 12950;
const ogre = 11708;
const graflare = 21421;
const litera = 21422;
const academy = 21465;

function position(route: RouteSession, id: InstanceId) {
  const card = route.state.cards.find(candidate => candidate.instanceId === id)!;
  return { instanceId: id, location: card.location };
}

function addOpponentHand(route: RouteSession, cid: number) {
  const id = 'instance:prepared-opponent-hand';
  const state = { ...route.state };
  introduceHandCard(state, { instanceId: id, owner: 'opponent',
    identity: { kind: 'known', konamiId: cid }, location: { zone: 'hand', player: 'opponent' } });
  return { route: { ...route, state }, id } as const;
}

function applyDraft(route: RouteSession, id: InstanceId, actor: Player,
  answers: (question: DraftQuestion) => ReturnType<typeof select> | undefined = () => undefined) {
  const { draft } = inspectAction(route, { kind: 'activation', source: id, actor },
    question => answers(question) ?? (question.kind === 'slot' ? select(question.candidates[0].id)
      : question.kind === 'windowTiming' ? select('respond') : undefined));
  return commitMoveDraft(route, draft);
}

function applyHandTrap(route: RouteSession, id: InstanceId, effect: EffectDefinition) {
  const source = position(route, id);
  const node = directActivation(route.state, id, effect, 'opponent', [{
    clauseKey: 'hand-cost', phase: 'activation', status: 'applied', choices: [],
    operations: [{ kind: 'move', card: source, to: { zone: 'graveyard', player: 'opponent' },
      reason: effect.konamiId === ash ? 'discard' : 'send', cause: 'cost' }],
  }]);
  if (node.lifecycle.kind !== 'activate') throw Error('Expected activation');
  const { link } = node.lifecycle;
  node.usageTransitions = effect.usage.flatMap(policy =>
    getExpectedUsageTransitions(route.state, node, effect, policy, true, source, link) ?? []);
  return applyNode(route.state, node, route.catalog);
}

function afterLink(route: RouteSession, id: InstanceId, effect: EffectDefinition,
  isCardActivation = false) {
  const source = position(route, id);
  const placement = source.location.zone === 'fieldSpell' || source.location.zone === 'spellTrap'
    ? source.location : undefined;
  const isTrap = route.catalog.cards.find(card => card.konamiId === effect.konamiId)
    ?.attributes?.kinds?.includes('trap');
  const origin = isCardActivation && placement ? { instanceId: id, location: isTrap
    ? { ...placement, face: 'down' as const } : { zone: 'hand' as const, player: 'self' as const } }
    : source;
  const link: ChainLink = { id: 'link:preceding', chainId: 'chain:preceding', committedAt: 'node:preceding',
    actor: 'self', number: 1, effect: pin(effect), source: origin };
  return { ...route, state: { ...route.state,
    chain: { id: link.chainId, links: [{ link, status: 'pending' as const,
      ...(isCardActivation && { activationPlacement: placement }) }] },
    window: { kind: 'link' as const, id: 'window:preceding' as const, chainId: link.chainId, linkId: link.id },
  } };
}

it('[C86.13631.negate-monster.r4.condition:1] [C86.13631.negate-monster.r4.condition:1.1] [C86.13631.negate-monster.r4.condition:1.1.1] [C86.13631.negate-monster.r4.condition:1.1.2] [C86.13631.negate-monster.r4.condition:1.2] [C86.13631.negate-monster.r4.clause:activation-origin] [C86.13631.negate-monster.r4.clause:activate-from-hand] [C86.13631.negate-monster.r4.clause:activate-from-set] [C86.13631.negate-monster.r4.clause:check-face-up-activation] binds Impermanence to its real hand or Set activation method', () => {
  const base = { ...scene([impermanence, graflare, 21469, 21486, litera]), catalog };
  const [imp, foe, setCard] = base.state.cards;
  const open = prepareCard({ ...base, state: { ...base.state, turn: 2 } },
    foe.instanceId, fieldMonster(0, 'opponent'));
  const occupied = prepareCard(open, setCard.instanceId, fieldSpellTrap(1, 'down'), 1);
  const pinned = reference(impermanence, 'negate-monster');
  for (const [name, ready, slot, legal] of [
    ['hand', open, 0, true],
    ['hand', occupied, 0, false],
    ['set', prepareCard(occupied, imp.instanceId, fieldSpellTrap(0, 'down'), 1), 0, true],
    ['set', prepareCard(occupied, imp.instanceId, fieldSpellTrap(0, 'down'), 2), 0, false],
  ] as const) {
    const before = structuredClone(ready.state);
    const target = position(ready, foe.instanceId);
    const composed = applyDraft(ready, imp.instanceId, 'self', q =>
      q.kind === 'targets' ? select(foe.instanceId) : undefined);
    const direct = applyNode(ready.state, activateSpellTrap(ready.state, position(ready, imp.instanceId),
      pinned, 'impermanence-origin', fieldSpellTrap(slot, 'up'), 'self', target), catalog);
    if (legal) {
      expect(composed).toMatchObject({ kind: 'complete', session: { state: { chain: { links: [
        { activationPlacement: { slot, face: 'up' }, link: { source: { instanceId: imp.instanceId } } },
      ] } } } });
      expect(direct).toMatchObject({ ok: true, executable: { clauses: expect.arrayContaining([
        expect.objectContaining({ clauseKey: 'activation-origin', choices: [
          { kind: 'option', choiceKey: 'origin', optionKey: name },
        ] }),
        expect.objectContaining({ clauseKey: 'activate-from-' + name, status: 'applied' }),
      ]) } });
    } else {
      const code = name === 'hand' ? 'activation-condition-unmet' : 'set-turn-invalid';
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic: { code } });
      expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
    }
    expect(ready.state).toEqual(before);
  }
});

it('[C86.13631.negate-monster.r4.activation] [C86.13631.negate-monster.r4.condition:2] [C86.13631.negate-monster.r4.clause:target] [C86.13631.negate-monster.r4.clause:negate] negates the chosen opponent occurrence and rejects a different one at resolution', () => {
  const bookOfMoon = 5432;
  const placement = spellTrapActivation(bookOfMoon, 'hand', 'open');
  const flip = { ...placement, clauses: [...placement.clauses, clause('flip',
    { kind: 'move', cause: 'effect', reason: 'place', to: 'monster', destinationSide: 'other',
      destinationFace: 'down', selector: { side: 'other', zones: ['monster'], face: 'up' } },
    { phase: 'resolution' })] };
  const opening = scene([impermanence, graflare, litera, bookOfMoon, 21486]);
  const base = { ...opening, catalog: { ...catalog, cards: [...catalog.cards, {
    konamiId: bookOfMoon, name: '月の書', aliases: [], revision: '1', evidenceIds: [],
    effects: [flip], attributes: { kinds: ['spell' as const] },
  }] }, getCard: (id: number) => id === bookOfMoon
    ? { konamiId: id, name: '月の書', kinds: ['spell'] as const, property: 'quickPlay' as const }
    : opening.getCard(id) };
  const [imp, target, other, book] = base.state.cards;
  const ready = prepareCard(prepareCard(base, target.instanceId, fieldMonster(0, 'opponent')),
    other.instanceId, fieldMonster(1, 'opponent'));
  const alreadyNegated = { ...ready, state: { ...ready.state, negatedEffects: [
    { occurrence: { instanceId: target.instanceId, occurrenceId: fieldMonster(0, 'opponent').occurrenceId },
      duration: 'endOfTurn' as const },
  ] } };
  expect(applyDraft(alreadyNegated, imp.instanceId, 'self', q =>
    q.kind === 'targets' ? select(target.instanceId) : undefined)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'selector-mismatch' },
  });
  const pinned = reference(impermanence, 'negate-monster');
  const denied = activateSpellTrap(alreadyNegated.state, position(ready, imp.instanceId),
    pinned, 'impermanence-denied', fieldSpellTrap(0, 'up'), 'self', position(ready, target.instanceId));
  expect(applyNode(alreadyNegated.state, denied, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'selector-mismatch' } });
  for (const [cid, name, monsterTypes, allowed] of [
    [4007, '青眼の白龍', ['normal'], false],
    [7195, 'Ｅ・ＨＥＲＯ アナザー・ネオス', ['normal', 'gemini'], true],
    [99001, '羊トークン', ['normal', 'token'], false],
  ] as const) {
    const setup = { ...scene([impermanence, cid, litera, 21469, 21486]), catalog: { ...catalog,
      cards: [...catalog.cards, { konamiId: cid, name, aliases: [], revision: '1', evidenceIds: [],
        effects: [], attributes: { kinds: ['monster'], monsterTypes } }],
    } } satisfies RouteSession;
    const [trap, monster] = setup.state.cards;
    const route = prepareCard(setup, monster.instanceId, fieldMonster(0, 'opponent'));
    const actual = applyDraft(route, trap.instanceId, 'self', question =>
      question.kind === 'targets' ? select(monster.instanceId) : undefined);
    const direct = applyNode(route.state, activateSpellTrap(route.state, position(route, trap.instanceId),
      pinned, 'impermanence-printed-target', fieldSpellTrap(0, 'up'), 'self',
      position(route, monster.instanceId)), route.catalog);
    if (allowed) {
      expect(actual).toMatchObject({ kind: 'complete' });
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      expect(actual).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'activation-condition-unmet' } });
      expect(direct).toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
    }
  }
  const active = applyDraft(ready, imp.instanceId, 'self', q =>
    q.kind === 'targets' ? select(target.instanceId) : undefined);
  if (active.kind !== 'complete') throw Error('Expected Impermanence activation');
  const { session } = active;
  const { draft } = inspectAction(session, { kind: 'resolution' });
  const composed = commitMoveDraft(session, draft);
  if (composed.kind !== 'complete') throw Error('Expected Impermanence resolution');
  const [pass, resolve] = composed.session.nodes.slice(session.nodes.length).map(row => row.executable);
  const passed = applyNode(session.state, pass, base.catalog);
  if (!passed.ok) throw Error(passed.diagnostic.code);
  const expected = { occurrence: { instanceId: target.instanceId,
    occurrenceId: fieldMonster(0, 'opponent').occurrenceId }, duration: 'endOfTurn' };
  expect(composed.session.state.negatedEffects).toMatchObject([expected]);
  expect(applyNode(passed.value, resolve, base.catalog)).toMatchObject({ ok: true, value: {
    negatedEffects: [expected],
  } });
  const wrong = { ...resolve, clauses: resolve.clauses.map(clause => ({
    ...clause, operations: clause.operations.map(operation => operation.kind === 'negateInstance'
      ? { ...operation, occurrence: { instanceId: other.instanceId,
        occurrenceId: fieldMonster(1, 'opponent').occurrenceId } } : operation),
  })) };
  expect(applyNode(passed.value, wrong, base.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-choice-invalid', clauseKey: 'negate' } });

  const departed = prepareCard(session, target.instanceId, { zone: 'graveyard', player: 'opponent' });
  const lostTarget = inspectAction(departed, { kind: 'resolution' }, question =>
    question.kind === 'clauseStatus' ? select('fail') : undefined);
  const settled = commitMoveDraft(departed, lostTarget.draft);
  if (settled.kind !== 'complete') throw Error(JSON.stringify(settled));
  expect(settled.session.state.negatedEffects).toEqual([]);
  expect(replayAction(departed, settled.session).negatedEffects).toEqual([]);

  const activatedBook = applyDraft(composed.session, book.instanceId, 'self', question =>
    question.kind === 'windowTiming' ? select('pass') : undefined);
  if (activatedBook.kind !== 'complete') throw Error(JSON.stringify(activatedBook));
  for (const chosen of [target, other]) {
    const turnDown = inspectAction(activatedBook.session, { kind: 'resolution' }, question => {
      if (question.kind === 'operand') return select(chosen.instanceId);
      if (question.kind === 'slot') return select(question.candidates.find(candidate =>
        candidate.slot?.zone === 'monster'
        && candidate.slot.slot === (chosen === target ? 0 : 1))!.id);
      if (question.kind === 'position') return select('down');
    });
    const result = commitMoveDraft(activatedBook.session, turnDown.draft);
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    for (const state of [result.session.state, replayAction(activatedBook.session, result.session)]) {
      expect(state.cards.find(card => card.instanceId === chosen.instanceId))
        .toMatchObject({ location: { zone: 'monster', face: 'down' } });
      if (chosen === target) expect(state.negatedEffects).toEqual([]);
      else expect(state.negatedEffects).toMatchObject([expected]);
    }
  }
});

it('[C86.12950.quick-response.r4.condition:1] [C86.12950.quick-response.r4.clause:identify-response-link] [C86.12950.quick-response.r4.clause:response] checks the prior Deck effect and negates only that link', () => {
  const medius = 21419;
  const base = { ...scene([ash, medius, litera, 21469, 21486], [21423]), catalog };
  const [, qualifier, other] = base.state.cards;
  const { route: hand, id } = addOpponentHand(base, ash);
  const ready = prepareCard(hand, qualifier.instanceId, fieldMonster(0));
  for (const [source, prior, legal] of [
    [qualifier.instanceId, getEffect(medius, 'on-summon'), true],
    [other.instanceId, getEffect(litera, 'summon-and-recover'), false],
  ] as const) {
    const route = afterLink(ready, source, prior);
    const composed = applyDraft(route, id, 'opponent');
    const direct = applyHandTrap(route, id, getEffect(ash, 'quick-response'));
    if (legal) {
      if (composed.kind !== 'complete') throw Error('Expected Ash activation');
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      const active = composed.session;
      const resolved = commitMoveDraft(active, inspectAction(active, { kind: 'resolution' }).draft);
      if (resolved.kind !== 'complete') throw Error('Expected Ash resolution');
      const [pass, resolution] = resolved.session.nodes.slice(active.nodes.length).map(row => row.executable);
      const passed = applyNode(active.state, pass, catalog);
      if (!passed.ok) throw Error(passed.diagnostic.code);
      const previous = { id: 'link:preceding' };
      const expected = { chain: { links: [
        { link: previous, status: 'effectNegated' }, { status: 'resolved' },
      ] } };
      expect(resolved.session.state).toMatchObject(expected);
      expect(applyNode(passed.value, resolution, catalog)).toMatchObject({ ok: true, value: expected });
      const altered = { ...resolution, clauses: resolution.clauses.map(clause => ({
        ...clause, operations: clause.operations.map(operation => operation.kind === 'negateEffect'
          ? { ...operation, linkId: 'link:other' as const } : operation),
      })) };
      expect(applyNode(passed.value, altered, catalog)).toMatchObject({ ok: false,
        diagnostic: { code: 'clause-operation-invalid', clauseKey: 'response' } });
    } else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
      expect(direct).toMatchObject({ ok: false, diagnostic });
    }
  }
});

it('[C86.12950.quick-response.r4.condition:1] [C86.12950.quick-response.r4.activation] distinguishes each qualifying Deck process from a hand or graveyard process', () => {
  const monk = 6400;
  const foolish = 5236;
  const medius = 21419;
  const beast = 21423;
  const ganesha = 13245;
  const deckMonster = { zones: ['deck'] as const, side: 'actor' as const,
    attributes: { kinds: ['monster'] as const } };
  const draw = definition([clause('draw', { kind: 'draw', count: 1 },
    { phase: 'resolution' })], { konamiId: 5210, domain: 'spellTrap' });
  const summon = definition([
    clause('discard-spell', { kind: 'move', cause: 'cost', reason: 'discard',
      selector: { zones: ['hand'], side: 'actor', attributes: { kinds: ['spell'] } }, to: 'graveyard' }),
    clause('summon', { kind: 'summon', method: 'special', selector: {
      ...deckMonster, attributes: { ...deckMonster.attributes, level: 4 },
    } }, { phase: 'resolution' }),
  ], { konamiId: monk });
  const send = definition([clause('send', { kind: 'move', cause: 'effect', reason: 'send',
    selector: deckMonster, to: 'graveyard' }, { phase: 'resolution' })],
  { konamiId: foolish, domain: 'spellTrap' });
  const cases = [
    [medius, '無垢なる者 メディウス', getEffect(medius, 'on-summon'), 'monster', true],
    [5210, '強欲な瓶', draw, 'trap', true],
    [monk, '召喚僧サモンプリースト', summon, 'monster', true],
    [foolish, 'おろかな埋葬', send, 'spell', true],
    [litera, '神芸学徒 リテラ', getEffect(litera, 'summon-and-recover'), 'monster', false],
  ] as const;
  for (const [cid, name, previous, kind, legal] of cases) {
    const base = scene([cid, graflare, 21469, 21486, academy], [beast, ganesha, graflare]);
    const start = { ...base, catalog: { ...catalog, cards: [...catalog.cards, {
      konamiId: ganesha, name: '炎王獣 ガネーシャ', revision: '1', aliases: [], evidenceIds: [], effects: [],
      attributes: { kinds: ['monster'], level: 4 },
    }, ...(!catalog.cards.some(card => card.konamiId === cid) ? [{
        konamiId: cid, name, revision: '1', aliases: [], evidenceIds: [], effects: [previous],
        attributes: { kinds: [kind] }, ...(kind === 'trap' && { isCounterTrap: false }),
      }] : [])],
    } } satisfies RouteSession;
    const [source] = start.state.cards;
    const fromHand = cid === litera;
    const location = kind === 'monster' ? fieldMonster(0) : fieldSpellTrap(0, 'up');
    const placed = fromHand
      ? prepareCard(start, base.state.cards[1].instanceId, fieldMonster(0))
      : prepareCard(start, source.instanceId, location, kind === 'trap' ? 1 : undefined);
    const { route, id } = addOpponentHand(kind === 'trap'
      ? { ...placed, state: { ...placed.state, turn: 2 } } : placed, ash);
    const paid = cid === monk ? applyOperations(route.state, [{
      kind: 'move', card: position(route, base.state.cards[2].instanceId),
      to: { zone: 'graveyard', player: 'self' }, cause: 'cost', reason: 'discard',
    }], { catalog: route.catalog, nodeId: 'node:monk-payment', actor: 'self', evaluator: '7' }) : null;
    if (paid && !paid.ok) throw Error(paid.diagnostic.code);
    const ready = afterLink(paid ? { ...route, state: paid.value } : route,
      source.instanceId, previous, kind !== 'monster');
    const composer = applyDraft(ready, id, 'opponent');
    const direct = applyHandTrap(ready, id, getEffect(ash, 'quick-response'));
    if (legal) {
      expect(composer).toMatchObject({ kind: 'complete' });
      expect(direct, name).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(composer).toMatchObject({ kind: 'refusal', diagnostic });
      expect(direct).toMatchObject({ ok: false, diagnostic });
    }
  }
});

it('[C86.12950.quick-response.r4.activation] [C86.12950.quick-response.r4.condition:1] follows the timing of option choices and excludes Deck destruction and a Deck payment', () => {
  const talents = 15296, throne = 19902, garunix = 19397, cannon = 18918;
  const lotus = 19458, ganesha = 13245, accelerator = 7086;
  const selectMode = { kind: 'option', key: 'mode', optionKeys: ['first', 'second'] } as const;
  const first = { whenOption: { choiceKey: 'mode', optionKey: 'first' } } as const;
  const second = { whenOption: { choiceKey: 'mode', optionKey: 'second' } } as const;
  const deck = { side: 'actor', zones: ['deck'] } as const;
  const destroyFromDeck = { kind: 'move', cause: 'effect', reason: 'destroy',
    selector: deck, to: 'graveyard' } as const;
  const talentsPlacement = spellTrapActivation(talents, 'hand', 'open');
  const byAnnouncement = { ...talentsPlacement, clauses: [...talentsPlacement.clauses,
    clause('declare', { kind: 'choose' }, { choices: [selectMode] }),
    clause('draw', { kind: 'draw', count: 2 }, { ...first, phase: 'resolution' }),
    clause('look-at-hand', { kind: 'choose' }, { ...second, phase: 'resolution' }),
  ] };
  const atResolution = definition([
    clause('select', { kind: 'choose' }, { phase: 'resolution', choices: [selectMode] }),
    clause('add', { ...destroyFromDeck, reason: 'addToHand', to: 'hand' }, { ...first, phase: 'resolution' }),
    clause('destroy', destroyFromDeck, { ...second, phase: 'resolution' }),
  ], { konamiId: throne, domain: 'spellTrap' });
  const destruction = definition([clause('destroy', destroyFromDeck, { phase: 'resolution' })],
    { konamiId: garunix });
  const cannonPlacement = spellTrapActivation(cannon, 'hand', 'open');
  const costOnly = { ...cannonPlacement, clauses: [
    clause('pay', { ...destroyFromDeck, reason: 'send', cause: 'cost',
      selector: { ...deck, konamiIds: [accelerator] } }),
    { ...cannonPlacement.clauses[0], requiresApplied: 'pay' },
  ] };
  const cases = [
    [talents, '三戦の才', byAnnouncement, 'spell', lotus, 'first', true],
    [talents, '三戦の才', byAnnouncement, 'spell', lotus, 'second', false],
    [throne, 'ナイトメア・スローン', atResolution, 'spell', lotus, null, true],
    [garunix, '聖炎王 ガルドニクス', destruction, 'monster', ganesha, null, false],
    [cannon, 'ヴォルカニック・ブレイズ・キャノン', costOnly, 'spell', accelerator, null, false],
  ] as const;
  for (const [cid, name, previous, kind, candidate, choice, legal] of cases) {
    const base = scene([cid, graflare, 21469, 21486, academy], [candidate, litera, 21423]);
    const types = kind === 'monster' ? { monsterTypes: ['effect' as const] } : {};
    const ready = { ...base, catalog: { ...catalog, cards: [...catalog.cards,
      { konamiId: cid, name, revision: '1', aliases: [], evidenceIds: [], effects: [previous],
        attributes: { kinds: [kind], ...types } },
      { konamiId: accelerator, name: 'ブレイズ・キャノン', revision: '1', aliases: [], evidenceIds: [],
        effects: [], attributes: { kinds: ['spell' as const] } },
    ] }, getCard: (konamiId: number) => konamiId === cid && (cid === talents || cid === cannon)
      ? { konamiId, name, kinds: ['spell'] as const, property: cid === cannon ? 'continuous' as const : 'normal' as const }
      : base.getCard(konamiId) } satisfies RouteSession;
    const [source] = ready.state.cards;
    const { route, id } = addOpponentHand(ready, ash);
    const location = cid === throne ? { zone: 'fieldSpell', face: 'up', position: 'spellTrap',
      player: 'self', controller: 'self', occurrenceId: 'occurrence:throne' } as const
      : kind === 'monster' ? fieldMonster(0) : fieldSpellTrap(0, 'up');
    // 才の発動前に、相手はこのメインフェイズに増殖するＧを発動済み。
    const prior = { ...route, state: { ...route.state } };
    if (choice) {
      const usedHandTrap = 'instance:resolved-maxx-c';
      introduceHandCard(prior.state, { instanceId: usedHandTrap, owner: 'opponent', identity: { kind: 'known', konamiId: 9455 },
        location: { zone: 'hand', player: 'opponent' } });
      prior.state.cards = prepareCard(prior, usedHandTrap,
        { zone: 'graveyard', player: 'opponent' }).state.cards;
    }
    const payment = prior.state.cards.find(card => card.identity.kind === 'known'
      && card.identity.konamiId === accelerator);
    const board: RouteSession = choice || payment ? play(prior, { kind: 'activation', source: source.instanceId }, {
      effect: previous.effectKey, slot: 0,
      ...(choice && { options: { mode: choice } }),
      ...(payment && { cards: { pay: payment.instanceId } }),
    }) : afterLink(prepareCard(prior, source.instanceId, location), source.instanceId, previous, kind === 'spell');
    if (choice) {
      const [link] = board.state.chain!.links;
      expect(link.appliedActivationClauses).toBeUndefined();
      expect(link.activationChoices).toEqual([{ clauseKey: 'declare', choices: [
        { kind: 'option', choiceKey: 'mode', optionKey: choice },
      ] }]);
    }
    if (payment) {
      expect(board.state.chain?.links[0].appliedActivationClauses).toContain('pay');
      expect(position(board, payment.instanceId).location).toEqual({ zone: 'graveyard', player: 'self' });
    }
    const composed = applyDraft(board, id, 'opponent');
    const direct = applyHandTrap(board, id, getEffect(ash, 'quick-response'));
    if (legal) {
      expect(composed, name).toMatchObject({ kind: 'complete' });
      expect(direct, name).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(composed, name).toMatchObject({ kind: 'refusal', diagnostic });
      expect(direct, name).toMatchObject({ ok: false, diagnostic });
    }
  }
});

it('[C86.11708.quick-response.r4.activation] [C86.11708.quick-response.r4.condition:1] [C86.11708.quick-response.r4.condition:1.1] [C86.11708.quick-response.r4.condition:1.2] distinguishes a field effect that stays and a face-up Spell effect from their nearest ineligible responses', () => {
  const medius = 21419, rabbit = 9755, alexandrite = 9863, beast = 21423;
  const rabbitEffect = definition([], { konamiId: rabbit });
  const localCatalog = { ...catalog, cards: [...catalog.cards, {
    konamiId: rabbit, name: 'レスキューラビット', aliases: [], revision: '1', evidenceIds: [],
    effects: [rabbitEffect], attributes: { kinds: ['monster' as const], level: 4 },
  }, {
    konamiId: alexandrite, name: 'アレキサンドライドラゴン', aliases: [], revision: '1',
    evidenceIds: [], effects: [], attributes: { kinds: ['monster' as const],
      monsterTypes: ['normal' as const], level: 4 },
  }] };
  const start = { ...scene([rabbit, medius, academy, 21469, 21486], [beast, alexandrite, alexandrite]),
    catalog: localCatalog };
  const [rabbitCard, monster, spell, discard] = start.state.cards;
  const { route, id } = addOpponentHand(start, ogre);
  const field = prepareCard(prepareCard(route, monster.instanceId, fieldMonster(0)),
    spell.instanceId, { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up',
      position: 'spellTrap', occurrenceId: 'occurrence:ogre-academy' });
  const monsterLink = afterLink(field, monster.instanceId, getEffect(medius, 'on-summon'));
  const rabbitLink = afterLink(prepareCard(field, rabbitCard.instanceId, fieldMonster(1)),
    rabbitCard.instanceId, rabbitEffect);
  const departed = prepareCard(rabbitLink, rabbitCard.instanceId, { zone: 'banished', player: 'self', face: 'up' });
  const spellLink = play(field, { kind: 'activation', source: spell.instanceId }, {
    effect: 'declare-and-search', name: beast, cards: { discard: discard.instanceId },
  });
  const cardLink = afterLink(field, spell.instanceId, getEffect(academy, 'activate-field-spell'), true);
  for (const [session, code] of [
    [monsterLink, null], [departed, 'response-source-invalid'],
    [spellLink, null], [cardLink, 'response-source-invalid'],
  ] as const) {
    const composed = applyDraft(session, id, 'opponent');
    const direct = applyHandTrap(session, id, getEffect(ogre, 'quick-response'));
    if (code) {
      expect(composed).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'activation-condition-unmet' } });
      expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
    } else {
      expect(composed).toMatchObject({ kind: 'complete' });
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
  }
  const wisdomEye = 11784, eternalSoul = 11672;
  for (const [cid, name, domain] of [
    [wisdomEye, '慧眼の魔術師', 'pendulum'], [eternalSoul, '永遠の魂', 'spellTrap'],
  ] as const) {
    const isPendulum = domain === 'pendulum';
    const effect = definition([], { konamiId: cid, domain });
    const base = scene([cid, 12908, 4041, academy, 21486], [12911]);
    const local = { ...base, catalog: { ...catalog, cards: [...catalog.cards, {
      konamiId: cid, name, revision: '1', aliases: [], evidenceIds: [], effects: [effect],
      attributes: isPendulum ? { kinds: ['monster' as const], monsterTypes: ['pendulum' as const] }
        : { kinds: ['trap' as const] },
      ...(isPendulum ? {} : { isCounterTrap: false }),
    }] } };
    const [source, otherScale] = local.state.cards;
    const { route: board, id: handOgre } = addOpponentHand(local, ogre);
    const faceUp = fieldSpellTrap(0, 'up');
    const prepared = isPendulum
      ? prepareCard(prepareCard(board, source.instanceId, { ...faceUp, position: 'pendulum' }),
        otherScale.instanceId, { ...fieldSpellTrap(4, 'up'), position: 'pendulum' })
      : prepareCard(board, source.instanceId, faceUp, 1);
    const responding = afterLink(prepared, source.instanceId, effect);
    expect(applyDraft(responding, handOgre, 'opponent')).toMatchObject({ kind: 'complete' });
    expect(applyHandTrap(responding, handOgre, getEffect(ogre, 'quick-response')))
      .toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
});

it('[C86.11708.quick-response.r4.activation] responds to a field monster effect under Skill Drain', () => {
  const medius = 21419, skillDrain = 5740;
  const start = { ...scene([medius, skillDrain, litera, academy, 21486], [21423]), catalog };
  const [source, trap] = start.state.cards;
  const { route, id } = addOpponentHand(start, ogre);
  const location = fieldMonster(0);
  const field = prepareCard(route, source.instanceId, location);
  for (const { drained, fromField } of [
    { drained: false, fromField: false }, { drained: true, fromField: false },
    { drained: true, fromField: true },
  ]) {
    const ogreReady = fromField ? prepareCard(field, id, fieldMonster(0, 'opponent')) : field;
    const board = drained ? prepareCard(ogreReady, trap.instanceId, fieldSpellTrap(0, 'up'), 1) : ogreReady;
    const active = drained ? { ...board, state: { ...board.state, turn: 2,
      players: { ...board.state.players, self: { ...board.state.players.self,
        lifePoints: board.state.players.self.lifePoints - 1000 } },
      negatedEffects: [{ occurrence: { instanceId: source.instanceId, occurrenceId: location.occurrenceId },
        duration: 'whileFaceUp' as const }, ...(fromField ? [{ occurrence: {
          instanceId: id, occurrenceId: fieldMonster(0, 'opponent').occurrenceId,
        }, duration: 'whileFaceUp' as const }] : [])],
    } } : board;
    const pending = afterLink(active, source.instanceId, getEffect(medius, 'on-summon'));
    expect(classifyLinkResolution(pending.state, pending.state.chain.links[0]))
      .toBe(drained ? 'instanceNegated' : 'normal');
    const composed = applyDraft(pending, id, 'opponent');
    const direct = applyHandTrap(pending, id, getEffect(ogre, 'quick-response'));
    expect(composed).toMatchObject({ kind: 'complete' });
    expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
});

it('[C86.11708.quick-response.r4.clause:identify-source] [C86.11708.quick-response.r4.clause:response] [C86.11708.quick-response.r4.clause:destroy-to-extra] destroys the same Ogre source with the destination required by its card type', () => {
  const medius = 21419, pendulum = 22520;
  for (const cid of [medius, pendulum]) {
    const opening = scene([ogre, cid, academy, 21469, 21486], [21423, litera, graflare]);
    const extra = opening.state.cards.find(card => card.location.zone === 'extra')!;
    const base = { ...opening, catalog, state: { ...opening.state,
      cards: opening.state.cards.map(card => card === extra && cid === pendulum
        ? { ...card, identity: { kind: 'known' as const, konamiId: 21444 } } : card),
    } };
    const source = opening.state.cards[1].instanceId;
    const { route, id } = addOpponentHand(base, ogre);
    const field = prepareCard(route, source, fieldMonster(0));
    const deck = field.state.cards.filter(card => card.location.zone === 'deck')
      .map(card => card.instanceId);
    const paid = cid === pendulum ? applyOperations(field.state, [{
      kind: 'banishTop', face: 'down', player: 'self',
      results: deck.map((_, index) => ({ kind: 'unknown', resultId: `instance:nerved-cost-${index}`,
        candidates: deck })),
    }], { actor: 'self', catalog, nodeId: 'node:nerved-cost', evaluator: '7' }) : null;
    if (paid && !paid.ok) throw Error(paid.diagnostic.code);
    const ready = paid ? { ...field, state: paid.value } : field;
    const opener = afterLink(ready, source, getEffect(cid,
      cid === medius ? 'on-summon' : 'destroy-and-summon-nerva'));
    const activation = applyDraft(opener, id, 'opponent');
    if (activation.kind !== 'complete') throw Error('Expected Ogre activation');
    const session = activation.session;
    const destination = cid === medius ? 'graveyard' : 'extra';
    const opposite = cid === medius ? 'extra' : 'graveyard';
    const refused = opposite === 'extra' ? 'extra-deck-destination-invalid' : 'pendulum-must-enter-extra';
    for (const choice of [destination, opposite]) {
      const { draft } = inspectAction(session, { kind: 'resolution' }, q => {
        if (q.kind === 'cards' || q.kind === 'operand') return select(source);
        if (q.kind === 'option') return select(choice);
        if (q.kind === 'face') return select('up');
      });
      if (choice === opposite) {
        expectDraftRefusal(session, draft, refused);
        continue;
      }
      const composed = commitMoveDraft(session, draft);
      if (composed.kind !== 'complete') throw Error('Expected Ogre resolution');
      const [pass, resolve] = composed.session.nodes.slice(session.nodes.length).map(row => row.executable);
      expect(resolve.processing.mode).toBe('automatic');
      const passed = applyNode(session.state, pass, catalog);
      if (!passed.ok) throw Error(passed.diagnostic.code);
      const applied = applyNode(passed.value, resolve, catalog);
      expect(applied).toMatchObject({ ok: true, judgment: { status: '合法' } });
      const expected = { instanceId: source, location: { zone: destination,
        ...(destination === 'extra' && { face: 'up' }) } };
      expect(composed.session.state.cards.find(card => card.instanceId === source)).toMatchObject(expected);
      if (!applied.ok) throw Error(applied.diagnostic.code);
      expect(applied.value.cards.find(card => card.instanceId === source)).toMatchObject(expected);
      const wrong = { ...resolve, clauses: resolve.clauses.map(clause => ({
        ...clause, operations: clause.operations.map(operation => operation.kind === 'move'
          && operation.reason === 'destroy'
          ? { ...operation, to: { player: 'self' as const, ...(opposite === 'extra'
            ? { zone: 'extra' as const, face: 'up' as const }
            : { zone: 'graveyard' as const }) } } : operation),
      })) };
      const pending = { ...session, state: passed.value };
      expectDirectRefusal(pending, wrong, 'clause-operation-invalid');
      // T1-S31: 移動先だけでなく、選択肢と適用する節も入れ替えた場合を確かめる。
      const [identify, graveyard, extra] = wrong.clauses;
      const choices = identify.choices.map(item => item.kind === 'option'
        ? { ...item, optionKey: opposite } : item);
      expectDirectRefusal(pending, { ...wrong, clauses: [
        { ...identify, choices }, { ...extra, clauseKey: graveyard.clauseKey },
        { ...graveyard, clauseKey: extra.clauseKey },
      ] }, refused);
    }
    for (const [location, shouldDestroy] of [
      [{ ...fieldMonster(0), face: 'down', position: 'defense' }, true],
      [{ zone: 'banished', player: 'self', face: 'up' }, false],
      [{ ...fieldMonster(0), occurrenceId: 'occurrence:return-after-ogre' }, false],
    ] as const) {
      const changed = prepareCard(session, source, location);
      const { draft } = inspectAction(changed, { kind: 'resolution' }, question => {
        if (question.kind === 'cards' || question.kind === 'operand') return select(source);
        if (question.kind === 'option') return select(destination);
        if (question.kind === 'face') return select('up');
      });
      const settled = commitMoveDraft(changed, draft);
      if (settled.kind !== 'complete') throw Error(settled.kind === 'refusal'
        ? settled.diagnostic.code : settled.question.kind);
      const expected = shouldDestroy ? { zone: destination } : location;
      for (const state of [settled.session.state, replayAction(changed, settled.session)]) {
        expect(state.cards.find(card => card.instanceId === source)?.location).toMatchObject(expected);
      }
    }
  }
});

it('[C86.12950.quick-response.r4.condition:3] [C86.13631.negate-monster.r4.condition:4] rejects Ash and Impermanence after a Counter Trap even with an otherwise qualifying draw or target', () => {
  const jar = 5210;
  const uncompensatedTrade = 13117;
  const veiler = 8933;
  for (const prior of [jar, uncompensatedTrade]) {
    const counter = prior === uncompensatedTrade;
    const preceding = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
      { konamiId: prior, domain: 'spellTrap', timing: { phases: ['main1'], opportunity: 'response' } });
    const start = { ...scene([prior, 21419, 21469, 21486, veiler], [21423]), catalog: { ...catalog,
      cards: [...catalog.cards, { konamiId: prior, name: counter ? '無償交換' : '強欲な瓶',
        revision: '1', aliases: [], evidenceIds: [], attributes: { kinds: ['trap' as const] },
        isCounterTrap: counter, effects: [preceding] }],
    } };
    const [trap, monster, , , previousMonster] = start.state.cards;
    const field = prepareCard(prepareCard(prepareCard(start, trap.instanceId,
      fieldSpellTrap(0, 'up'), 1), monster.instanceId, fieldMonster(0)),
    previousMonster.instanceId, { zone: 'graveyard', player: 'opponent' });
    for (const cid of [ash, impermanence]) {
      const { route, id } = addOpponentHand(field, cid);
      const placed = afterLink(route, trap.instanceId, preceding, true);
      const chain = placed.state.chain;
      const [next] = chain.links;
      const initial: ChainLink = { ...next.link, id: 'link:medius-trigger',
        source: position(route, monster.instanceId), effect: reference(21419, 'on-summon') };
      const earlier: ChainLink = { ...next.link, actor: 'opponent', id: 'link:prior-monster', number: 2,
        source: { instanceId: previousMonster.instanceId, location: { zone: 'hand', player: 'opponent' } },
        effect: { kind: 'playerDescribed', konamiId: veiler, domain: 'monster',
          effectKey: previousMonster.instanceId, revision: 'node:prior-monster', printedLabel: null } };
      const ready = counter ? { ...placed, state: { ...placed.state, chain: { ...chain,
        links: [{ link: initial, status: 'pending' as const }, { link: earlier, status: 'pending' as const }, {
          ...next, respondsTo: { kind: 'link' as const, chainId: chain.id,
            linkId: earlier.id, id: 'window:prior-monster' as const },
          link: { ...next.link, number: 3 },
        }],
      } } } : placed;
      const target = position(ready, monster.instanceId);
      const base = getEffect(cid, cid === ash ? 'quick-response' : 'negate-monster');
      const composed = applyDraft(ready, id, 'opponent', q =>
        q.kind === 'targets' ? select(monster.instanceId) : undefined);
      const direct = cid === ash ? applyHandTrap(ready, id, base) : applyNode(ready.state,
        activateSpellTrap(ready.state, position(ready, id), pin(base), 'counter-test',
          fieldSpellTrap(0, 'up', 'opponent'), 'opponent', target), ready.catalog);
      if (counter) {
        const diagnostic = { code: 'activation-condition-unmet' };
        expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
        expect(direct).toMatchObject({ ok: false, diagnostic });
      } else {
        expect(composed).toMatchObject({ kind: 'complete' });
        expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      }
    }
  }
});
