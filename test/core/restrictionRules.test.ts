import { expect, it } from 'vitest';
import {
  applyNode, applyOperations, decodeCatalog, decodeGameState, projectLanding, type ActiveRestriction, type ClauseOutcome,
  type RestrictionDefinition,
} from '../../src/core';
import { cost, data, recruit, scene, selector, checked } from './helpers/bindingScene';
import { enterRoute, valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, close, effect, pass, step } from './helpers/historyNodes';
import { context, graveyard, hand, monster, move, summon } from './helpers/reducerBoards';
import { endTurn, negate, negations, withResponses } from './helpers/ruleScenes';

const origins = ['hand', 'deck', 'graveyard', 'extra', 'banished', 'spellTrap'] as const;
const definition: RestrictionDefinition = { key: 'summon-lock', action: 'summon', methods: ['special'],
  starts: 'application', duration: 'endOfTurn', forbidden: { side: 'either', zones: origins },
  exceptAny: [{ side: 'either', zones: ['extra'] }, { side: 'either', zones: origins, konamiIds: [90002] },
    { side: 'either', zones: origins, attributes: { archetypes: ['family'] } }] };
const name = { ...cost, key: 'name', choices: [{ kind: 'declareName', key: 'name', distinctWithin: 'names' }],
  action: { kind: 'declareName' } };
const search = { ...cost, key: 'search', phase: 'resolution', action: { kind: 'move', selector: { side: 'actor', zones: ['deck'] },
  to: 'hand', reason: 'addToHand', cause: 'effect' } };
const lock = { ...cost, key: 'lock', phase: 'resolution', action: { kind: 'restrict', restriction: definition } };
const discard = { ...cost, key: 'discard', action: { kind: 'move', selector, to: 'graveyard', reason: 'discard', cause: 'cost' } };

function declare(konamiId: number) {
  return { ...clause('name', 'activation', { kind: 'declareName', player: 'self', konamiId, historyKey: 'names' }),
    choices: [{ kind: 'declareName' as const, konamiId, choiceKey: 'name' }] };
}

function openRules() {
  const { state, node, catalog: initial } = scene([discard, name, search, lock], {
    timing: { phases: ['main1', 'draw'], opportunity: 'open' }, conditions: [{ kind: 'present', selector, minimum: 1 }] });
  const catalog = withResponses(valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card => ({
    ...card, attributes: { ...card.attributes, archetypes: [] } })) })));
  const paid = clause('discard', 'activation', move(state.cards[4], graveyard, 'discard', 'cost'));
  const pending = valueOf(applyNode(state, { ...node, clauses: [paid, declare(90001)] }, catalog));
  const rule: ActiveRestriction = { id: 'lock', definition, source: node.lifecycle.link.source,
    startsAt: 'node:settle', player: 'self' };
  const failed: ClauseOutcome = { ...clause('search', 'resolution'), status: 'failed', code: 'search-failed', reason: '手札に加えられませんでした。' };
  const applied = clause('lock', 'resolution', { kind: 'applyRestriction', restriction: rule });
  return { state, node, pending, rule, catalog, failed, applied };
}

it.each(negations)('preserves the discard and declaration after %s and rejects a second declaration', kind => {
  const { catalog, node, pending, state } = openRules();
  const ready = negate(pending, catalog, kind);
  const skipped: ClauseOutcome[] = ['search', 'lock'].map(key => ({
    ...clause(key, 'resolution'), status: 'skipped', reason: '無効になりました。',
    code: kind === 'negateEffect' ? 'link-effect-negated' : 'link-activation-negated' }));
  const settled = valueOf(applyNode(ready, step(ready, 'node:settle', { kind: 'resolve', chainId,
    linkId: node.lifecycle.link.id }, { clauses: skipped }), catalog));
  const after = close(settled);
  expect(after.restrictions).toEqual([]);
  expect(after.cards[4].location).toEqual(graveyard);
  expect(after.declarations).toEqual([{ player: 'self', turn: 1, historyKey: 'names', konamiId: 90001 }]);
  const before = structuredClone(after);
  for (const board of [pass(after), endTurn(after, catalog)]) {
    const second = activation(board, 'second', state.cards[0], 'self', 'chain:second');
    const paid = clause('discard', 'activation', move(board.cards[1], graveyard, 'discard', 'cost'));
    const result = applyNode(board, { ...second, clauses: [paid, declare(90001)] }, catalog);
    if (board.turn === 1) expect(result).toMatchObject({ ok: false, judgment: { status: '条件を満たさない',
      finding: { code: 'declaration-repeated', clauseKey: 'name' } } });
    else expect(valueOf(result).declarations).toHaveLength(2);
    expect(applyNode(board, { ...second, clauses: [paid, declare(90002)] }, catalog).ok).toBe(true);
    const corrupt = { ...declare(90001), operations: declare(90002).operations };
    expect(applyNode(board, { ...second, clauses: [paid, corrupt] }, catalog).ok).toBe(false);
  }
  expect(after).toStrictEqual(before);
});

it('starts the independent restriction after a failed search, applies all three exceptions and expires at turn end', () => {
  const { catalog, node, pending, rule, failed, applied } = openRules();
  expect(pending.restrictions).toEqual([]);
  const ready = pass(pending);
  const finish = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const record = { ...finish, clauses: [failed, applied] };
  const resolved = valueOf(decodeGameState(JSON.parse(JSON.stringify(valueOf(applyNode(ready, record, catalog))))));
  const blocked = resolved.cards[1], allowedName = resolved.cards[2], extra = resolved.cards.find(card => card.location.zone === 'extra')!;
  const summonCard = (board: typeof resolved, card: typeof blocked, data = catalog) =>
    applyOperations(board, [summon(card, monster(card), 'special')], { ...context, catalog: data });
  expect(resolved.restrictions).toEqual([rule]);
  expect(summonCard(ready, blocked).ok).toBe(true);
  expect(summonCard(resolved, blocked)).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } });
  expect(summonCard(resolved, extra).ok).toBe(true);
  expect(summonCard(resolved, allowedName).ok).toBe(true);
  const family = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => card.konamiId === effect.konamiId
    ? { ...card, attributes: { ...card.attributes, archetypes: ['family'] } } : card) }));
  expect(summonCard(resolved, blocked, family).ok).toBe(true);
  expect(applyOperations(resolved, [summon(blocked, monster(blocked), 'normal')], context).ok).toBe(true);
  expect(applyNode(resolved, step(resolved, 'node:early', { kind: 'endTurn' }), catalog).ok).toBe(false);
  const next = endTurn(close(resolved), catalog);
  expect(next).toMatchObject({ turn: 2, turnPlayer: 'opponent', phase: 'draw', restrictions: [] });
  expect(summonCard(next, blocked).ok).toBe(true);
  for (const forged of [{ ...rule, player: 'opponent' as const }, { ...rule, startsAt: 'node:other' as const },
    { ...rule, source: blocked }]) {
    expect(applyNode(ready, { ...finish, clauses: [failed,
      clause('lock', 'resolution', { kind: 'applyRestriction', restriction: forged })] }, catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'restriction-record-invalid' } });
  }
  expect(applyNode(ready, { ...finish, clauses: [failed] }, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'clause-missing' } });
  expect(applyNode(ready, { ...finish, clauses: [failed, { ...failed, clauseKey: 'lock' }] }, catalog).ok).toBe(false);
});

it('binds an activation restriction to its affected player and removes it at chain close', () => {
  const def = { ...definition, starts: 'activation', duration: 'endOfChain', affectedSide: 'other' } as const;
  const { state, node, catalog } = scene([{ ...lock, phase: 'activation', action: { kind: 'restrict', restriction: def } }]);
  const rule: ActiveRestriction = { id: 'opponent-lock', source: node.lifecycle.link.source,
    definition: def, player: 'opponent', startsAt: node.id };
  const pending = valueOf(applyNode(state, { ...node, clauses: [clause('lock', 'activation',
    { kind: 'applyRestriction', restriction: rule })] }, catalog));
  expect(pending.restrictions).toEqual([rule]);
  expect(applyOperations(pending, [summon(state.cards[1], monster(state.cards[1]), 'special')], context).ok).toBe(true);
  const ready = pass(pending);
  const resolved = valueOf(applyNode(ready, step(ready, 'node:settle', { kind: 'resolve',
    chainId, linkId: node.lifecycle.link.id }), catalog));
  expect(close(resolved).restrictions).toEqual([]);
});

it('checks the searched name against the declaration on this link', () => {
  const chosen = { ...search, action: { ...search.action, selector: { ...search.action.selector, relation: 'declaredName' } } };
  const { state, node, catalog } = scene([name, chosen]);
  const waiting = pass(valueOf(applyNode(state, { ...node, clauses: [declare(90001)] }, catalog)));
  const finish = step(waiting, 'node:find', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const deck = state.cards.filter(card => card.location.zone === 'deck');
  for (const konamiId of [90001, 90003]) {
    const card = deck.find(card => card.identity.kind === 'known' && card.identity.konamiId === konamiId)!;
    const take = move(card, { zone: 'hand', player: 'self' }, 'addToHand', 'effect');
    const result = applyNode(waiting, { ...finish, clauses: [clause('search', 'resolution', take)] }, catalog);
    if (konamiId === 90001) expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    else expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  }
});

it('keeps a duel-period declaration after the turn and binds its history key and card attributes', () => {
  const declaration = { ...name, choices: [{ ...name.choices[0], period: 'duel',
    selector: { attributes: { kinds: ['monster'] } } }] };
  const { state, node, catalog } = scene([declaration], { timing: { phases: ['main1', 'draw'], opportunity: 'open' } });
  const record = { ...node, clauses: [declare(90001)] };
  const waiting = pass(valueOf(applyNode(state, record, catalog)));
  const finish = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const next = endTurn(close(valueOf(applyNode(waiting, finish, catalog))), catalog);
  const second = activation(next, 'next', state.cards[0], 'self', 'chain:next');
  expect(applyNode(next, { ...second, clauses: record.clauses }, catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'declaration-repeated' } });
  expect(applyNode(state, { ...node, clauses: [declare(90003)] }, catalog).ok).toBe(false);
  const renamed = { ...declare(90001), operations: [{ kind: 'declareName' as const, player: 'self' as const, konamiId: 90001, historyKey: 'other' }] };
  expect(applyNode(state, { ...node, clauses: [renamed] }, catalog).ok).toBe(false);
});

it('checks activate and move restrictions against the acting player', () => {
  const { node, state, catalog } = scene([], { conditions: [{ kind: 'present', selector, minimum: 1 }] });
  for (const action of ['activate', 'move'] as const) {
    const rule: ActiveRestriction = { id: 'rule', source: node.lifecycle.link.source, startsAt: 'node:earlier', player: 'self',
      definition: { key: 'lock', action, starts: 'application', duration: 'endOfTurn', forbidden: { zones: ['hand'], side: 'actor' } } };
    for (const player of ['self', 'opponent'] as const) {
      const board = { ...state, restrictions: [{ ...rule, player }] };
      const result = action === 'activate' ? applyNode(board, node, catalog)
        : applyOperations(board, [move(board.cards[0], graveyard, 'send', 'effect')], { ...context, catalog, actor: 'self' });
      if (player === 'self') expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } });
      else expect(result.ok).toBe(true);
    }
  }
});

it('compares explicit expiry records with the lifecycle milestone', () => {
  const { catalog, node, pending, failed, applied } = openRules();
  const ready = pass(pending);
  const finish = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id }, { clauses: [failed, applied] });
  const settled = valueOf(applyNode(ready, finish, catalog));
  const expiry = { kind: 'expireRestriction', restrictionId: 'lock' } as const;
  const closeNode = step(settled, 'node:close', { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId, id: 'window:after' } },
    { clauses: [clause('expire', 'chainClose', expiry)] });
  expect(applyNode(settled, closeNode, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'restriction-record-invalid' } });
  const after = pass(close(settled));
  const end = step(after, 'node:end', { kind: 'endTurn' }, { clauses: [clause('expire', 'turnEnd', expiry)] });
  expect(valueOf(applyNode(after, end, catalog)).restrictions).toEqual([]);
  expect(applyNode(after, { ...end, clauses: [clause('expire', 'turnEnd', expiry, expiry)] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'restriction-record-invalid' } });
  expect(after.restrictions).toHaveLength(1);
});

it('suspends a continuous restriction during negation and follows the live controller', () => {
  const { state, catalog } = scene([]);
  const card = state.cards[0], to = monster(card);
  const def: RestrictionDefinition = { key: 'controller-lock', starts: 'fieldEntry', duration: 'whileFaceUp',
    action: 'summon', methods: ['special'], forbidden: { zones: ['hand'], side: 'either' } };
  const source = { instanceId: card.instanceId, location: to };
  const occurrence = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
  const rule = { id: 'lock', definition: def, player: 'self', source, startsAt: context.nodeId } as const;
  const active = valueOf(applyOperations(state, [summon(card, to, 'special'), { kind: 'applyRestriction', restriction: rule }],
    { ...context, catalog, actor: 'self', phase: 'procedure' }));
  const transferred = { ...to, controller: 'opponent', player: 'opponent' } as const;
  const changed = valueOf(applyOperations(active, [move(source, transferred, 'place', 'effect')], context));
  const negated = valueOf(applyOperations(active, [{ kind: 'negateInstance', occurrence, duration: 'endOfTurn' }], context));
  const after = endTurn(negated, catalog);
  const { route } = enterRoute();
  for (const [board, affected] of [[active, 'self'], [negated, null], [after, 'self'], [changed, 'opponent']] as const) {
    for (const actor of ['self', 'opponent'] as const) {
      const card = board.cards[1];
      const result = applyOperations(board, [summon(card, monster(card, 1), 'special')], { ...context, catalog, actor });
      if (actor === affected) expect(result).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
      else expect(result.ok).toBe(true);
    }
    const landing = projectLanding({ ...route, state: board }, route.branch, catalog);
    expect(landing.restrictions.map(rule => rule.player)).toEqual(affected ? [affected] : []);
  }
});

it('checks material and deck movements with the actor across equivalent operations', () => {
  const { state } = scene([]);
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  const placed = valueOf(applyOperations(state, [summon(extra, monster(extra), 'special')], context));
  const host = { instanceId: extra.instanceId, occurrenceId: monster(extra).occurrenceId };
  const handCard = placed.cards[0];
  const rule: ActiveRestriction = { id: 'lock', source: handCard, player: 'self', startsAt: context.nodeId,
    definition: { key: 'lock', starts: 'application', duration: 'endOfTurn', action: 'move',
      forbidden: { zones: ['hand', 'deck'], side: 'actor' } } };
  const deckCard = placed.cards.find(card => card.location.zone === 'deck')!;
  for (const owner of ['self', 'opponent'] as const) {
    const board = { ...placed, restrictions: [rule], cards: placed.cards.map(card => card === deckCard ? { ...card, owner } : card) };
    const results = [{ kind: 'specified' as const, instanceId: deckCard.instanceId }];
    for (const op of [move(handCard, { zone: 'material', host }, 'material', 'effect'),
      { kind: 'attach', host, card: handCard }, { kind: 'draw', player: 'self', results },
      { kind: 'banishTop', player: 'self', face: 'up', results }] as const) {
      expect(applyOperations(board, [op], { ...context, actor: 'self' })).toMatchObject({ ok: false,
        diagnostic: { code: 'restriction-violated' } });
      expect(applyOperations(board, [op], { ...context, actor: 'opponent' }).ok).toBe(true);
    }
  }
});

it.each(['result', 'original'])('resumes the summon restriction after flipping face-up via the %s ID and retires it on departure', reference => {
  const ref = { ...effect, domain: 'procedure' as const };
  const { state, catalog } = scene([{ ...recruit, phase: 'procedure' }], { ...ref, timing: { phases: ['main1'], opportunity: 'procedure' } });
  const original = state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === effect.konamiId)!.instanceId;
  const card = { instanceId: 'instance:drawn', location: hand } as const;
  const up = monster(card);
  const down = { ...up, face: 'down', position: 'defense' } as const;
  const source = { instanceId: card.instanceId, location: up };
  const rule: ActiveRestriction = { id: 'lock', player: 'self', source, startsAt: context.nodeId,
    definition: { key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
      methods: ['special'], forbidden: { zones: ['hand'], side: 'actor' } } };
  const frame = { ...context, catalog, actor: 'self', phase: 'procedure' } as const;
  const drawn = valueOf(applyOperations(state, [{ kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: card.instanceId, candidates: [original] },
  ] }], frame));
  const active = valueOf(applyOperations(drawn, [summon(card, up, 'special'), { kind: 'applyRestriction', restriction: rule }], frame));
  const flipped = valueOf(applyOperations(active, [move(source, down, 'place', 'effect')], frame));
  const saved = valueOf(decodeGameState(JSON.parse(JSON.stringify(flipped))));
  const hidden = { instanceId: reference === 'result' ? card.instanceId : original, location: down };
  const flip = move(hidden, up, 'place', 'effect');
  const restored = valueOf(applyOperations(saved, [flip], frame));
  const duplicate = { ...rule, id: 'duplicate', source: { ...hidden, location: up } };
  expect(applyOperations(saved, [flip, { kind: 'applyRestriction', restriction: duplicate }], frame))
    .toMatchObject({ ok: false, diagnostic: { code: 'restriction-record-invalid' } });
  const departed = valueOf(applyOperations(saved, [move({ ...source, location: down }, graveyard, 'destroy', 'effect')], frame));
  const returned = valueOf(applyOperations(departed, [summon({ ...source, location: graveyard }, monster(card, 0, 1), 'special')], frame));
  const candidate = state.cards[1];
  const attempt = summon(candidate, monster(candidate, 1), 'special');
  const { route } = enterRoute();
  for (const [board, isRestricted] of [[active, true], [saved, false], [restored, true], [returned, false]] as const) {
    const node = step(board, 'node:attempt', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:summon' } },
      { clauses: [{ ...clause('recruit', 'procedure', attempt), effect: ref }] });
    const check = applyNode(board, { ...node, versions: { ...node.versions, definitions: [ref] } }, catalog);
    if (isRestricted) expect(check).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } });
    else expect(check).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(projectLanding({ ...route, state: board }, route.branch, catalog).restrictions.map(rule => rule.id))
      .toEqual(isRestricted ? [rule.id] : []);
  }
  expect(saved.restrictions).toHaveLength(1);
  expect(departed.restrictions).toEqual([]);
});

it('binds a declared effect-source name and rejects unsupported name-selector fields when decoding', () => {
  const withSelector = (selector: object) => ({ ...name, choices: [{ ...name.choices[0], selector }] });
  const { state, node, catalog } = scene([withSelector({ relation: 'effectSource' })]);
  for (const konamiId of [90001, 90002]) {
    const result = applyNode(state, { ...node, clauses: [declare(konamiId)] }, catalog);
    expect(result.ok).toBe(konamiId === effect.konamiId);
    if (!result.ok) expect(result.status).toBe('条件を満たさない');
  }
  for (const [field, value] of [['zones', ['hand']], ['side', 'actor'], ['face', 'up'], ['relation', 'itsMaterial'],
    ['relation', 'declaredName'], ['relation', 'triggerSource']] as const) {
    const result = decodeCatalog(data([withSelector({ [field]: value })]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.path.at(-1)).toBe(field);
  }
});

it('reports a known activation prohibition before an unknown declaration attribute', () => {
  const chosen = { ...name, choices: [{ ...name.choices[0], selector: { attributes: { race: 'test' } } }] };
  const { state, node, catalog } = scene([chosen]);
  const rule: ActiveRestriction = { id: 'lock', source: node.lifecycle.link.source, startsAt: 'node:earlier', player: 'self',
    definition: { key: 'lock', action: 'activate', starts: 'application', duration: 'endOfTurn', forbidden: { zones: ['hand'], side: 'actor' } } };
  const record = { ...node, clauses: [declare(90001)] };
  expect(applyNode(state, record, catalog)).toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'selector-fact-unknown' } });
  expect(applyNode({ ...state, restrictions: [rule] }, record, catalog)).toMatchObject({ ok: false,
    status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } });
  const withCost = scene([chosen, discard]);
  const paid = clause('discard', 'activation', move(state.cards[1], graveyard, 'discard', 'cost'));
  const moveLock = { ...rule, definition: { ...rule.definition, action: 'move' as const } };
  const restricted = { ...state, restrictions: [moveLock] };
  const before = structuredClone(restricted);
  expect(applyNode(restricted, { ...record, clauses: [declare(90001), paid] }, withCost.catalog))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated', clauseKey: 'discard' } });
  expect(restricted).toEqual(before);
});

it('keeps a resolved Field Spell restriction after destruction until turn end', () => {
  const { state, catalog: initial } = scene([]);
  const ref = { ...effect, konamiId: 90003, domain: 'spellTrap' as const };
  const def: RestrictionDefinition = { ...definition, exceptAny: [] };
  const catalog = valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card => card.konamiId === ref.konamiId
    ? { ...card, effects: [{ ...checked, ...ref, clauses: [{ ...lock, action: { kind: 'restrict', restriction: def } }] }] } : card) }));
  const location = { zone: 'fieldSpell', player: 'self', controller: 'self', occurrenceId: 'occurrence:spell', face: 'up', position: 'spellTrap' } as const;
  const field = valueOf(applyOperations(state, [move(state.cards[4], location, 'place', 'effect')], { ...context, catalog }));
  const first = activation(field, 'spell', field.cards[4]);
  const link = { ...first.lifecycle.link, effect: ref };
  const waiting = pass(valueOf(applyNode(field, { ...first, lifecycle: { ...first.lifecycle, link } }, catalog)));
  const finish = step(waiting, 'node:lock', { kind: 'resolve', chainId, linkId: link.id });
  const rule: ActiveRestriction = { id: 'lock', definition: def, source: link.source, player: 'self', startsAt: finish.id };
  const settled = close(valueOf(applyNode(waiting, { ...finish, clauses: [clause('lock', 'resolution', { kind: 'applyRestriction', restriction: rule })] }, catalog)));
  const departed = valueOf(applyOperations(settled, [move(link.source, graveyard, 'destroy', 'effect')], { ...context, catalog }));
  expect(departed.cards[4].location).toEqual(graveyard);
  expect(departed.restrictions).toEqual([rule]);
  const summonCard = summon(departed.cards[0], monster(departed.cards[0]), 'special');
  expect(applyOperations(departed, [summonCard], { ...context, catalog })).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
  expect(applyOperations(endTurn(departed, catalog), [summonCard], { ...context, catalog }).ok).toBe(true);
});
