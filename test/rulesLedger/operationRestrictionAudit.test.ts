import { expect, it } from 'vitest';
import { applyNode, applyOperation, getFieldEntryRequirements, introduceHandCard, type ActiveRestriction, type FieldPlacement, type GameState } from '../../src/core';
import { checkRestrictions } from '../../src/core/operations/restrictions';
import { commitMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activation } from '../core/helpers/historyNodes';
import { graveyard, move } from '../core/helpers/reducerBoards';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { monster, scene } from '../moves/scene';
import { activationDraft, directActivation, prepareCard } from './activationAuditScene';
import { operationFrame, preview } from './operationAuditScene';
import { bareDraft, directBareSummon, extra, extraDown, field as placed, id, main, prepare, summon } from './summonAuditScene';

const field: FieldPlacement = { ...monster(0), controller: 'self', position: 'attack', face: 'up',
  occurrenceId: 'occurrence:restriction' };

const limit = { key: 'entry-rule', starts: 'fieldEntry', sourceZones: ['monster'], duration: 'whileFaceUp',
  action: 'move', forbidden: { zones: ['hand'], side: 'actor' } } as const;

it('requires a newly entered card’s continuous restriction at the committed occurrence [V83.fieldEntry.applyWithFieldEntries.failMissingEntry.1] [V83.fieldEntry.applyWithFieldEntries.wrapper.S7bed7b7e537ccb8a] [V83.fieldEntry.checkFieldEntries.failMissingEntry.1] [V83.fieldEntry.checkFieldEntries.wrapper.S29b2bfe9b2d55413]', () => {
  const base = scene();
  const route = withEffects(base, definition([clause('install', { kind: 'restrict', restriction: limit },
    { phase: 'procedure' })], { timing: { opportunity: 'continuous', phases: ['main1'] } }));
  const card = route.state.cards[0];
  const before = structuredClone(route.state);
  const done = confirm(route, inspectAction(route, { kind: 'procedure', procedure: 'normal' },
    question => select(question.kind === 'source' ? card.instanceId : 'monster/self/0')).draft);
  const record = done.nodes[0].executable;
  const operations = record.clauses.flatMap(item => item.operations);
  const summon = operations.find(op => op.kind === 'summon')!;
  const context = { catalog: route.catalog, nodeId: record.id, phase: 'procedure' } as const;
  const complete = valueOf(preview(route.state, operations, context));
  expect(complete.restrictions).toEqual(done.state.restrictions);
  expect(complete.restrictions).toHaveLength(1);
  const deckCard = route.state.cards.find(entry => entry.location.zone === 'deck')!;
  const search = move(deckCard, { zone: 'hand', player: 'self' }, 'addToHand', 'effect');
  const installation = operations.filter(op => op.kind !== 'summon');
  const withSearch = preview(route.state, [summon, search, ...installation], context);
  expect(withSearch).toMatchObject({ ok: true, value: { restrictions: complete.restrictions } });
  expect(preview(route.state, [summon, move(route.state.cards[1], graveyard, 'discard', 'effect'),
    ...operations.filter(op => op.kind !== 'summon')], context)).toMatchObject({ ok: false,
    status: '条件を満たさない', diagnostic: { code: 'restriction-violated', path: ['operations', 1] } });
  expect(preview(route.state, [summon], context)).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'field-entry-missing', clauseKey: 'install', path: ['operations'] } });
  const departure = move({ ...card, location: summon.to }, graveyard, 'send', 'effect');
  expect(preview(route.state, [summon, departure], context)).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'field-entry-missing', clauseKey: 'install', path: ['operations', 1] } });
  expect(valueOf(preview(route.state, [summon, departure], { ...context, catalog: base.catalog })).cards[0].location)
    .toEqual(graveyard);
  for (const mode of ['commit', 'replay'] as const) {
    expect(valueOf(applyNode(route.state, record, route.catalog, mode))).toEqual(done.state);
  }
  const omitted = { ...record, clauses: record.clauses.filter(item => item.clauseKey !== 'install') };
  expect(applyNode(route.state, omitted, route.catalog)).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'clause-missing', clauseKey: 'install' } });
  expect(route.state).toEqual(before);
});

it('keeps a field-entry restriction active across an occurrence’s supported zones', () => {
  const rule = { ...limit, sourceZones: ['monster', 'extraMonster'] } as const;
  const effect = definition([clause('install', { kind: 'restrict', restriction: rule },
    { phase: 'procedure' })], { timing: { opportunity: 'continuous', phases: ['main1'] } });
  const route = withEffects(scene(), effect);
  const card = { ...route.state.cards[0], location: field };
  const intoMain = { ...card, location: { ...field, zone: 'extraMonster' } as const };
  expect(getFieldEntryRequirements(route.catalog, card, [intoMain], 'procedure')).toEqual([]);
  expect(getFieldEntryRequirements(route.catalog, card, [{ ...intoMain,
    location: { ...intoMain.location, face: 'down' } }], 'procedure')).toMatchObject([
    { clause: { key: 'install' }, source: { instanceId: card.instanceId } },
  ]);
});

it('checks the restriction issuer, prior occurrence, activation link and duration [V83.applyOperations.reduceOperation.failOperation.2] [V83.restrictions.startRestriction.invalid.1] [V83.restrictions.startRestriction.invalid.2] [V83.restrictions.startRestriction.invalid.3] [V83.restrictions.startRestriction.invalid.4] [V83.restrictions.startRestriction.wrapper.S3469eac769c5f44e]', () => {
  const effect = definition([]);
  const route = withEffects(scene(), effect);
  const card = route.state.cards[0];
  const source = { instanceId: card.instanceId, location: field };
  const board = { ...route.state, cards: route.state.cards.map(row => row === card ? { ...row, ...source } : row) };
  const { lifecycle } = activation(board, 'restrict', source);
  const link = { ...lifecycle.link, effect: reference(effect) };
  const state: GameState = { ...board, chain: { id: link.chainId, links: [{ status: 'pending', link }] } };
  const rule: ActiveRestriction = { id: 'restriction', source, startsAt: operationFrame.nodeId,
    player: 'self', definition: { ...limit, starts: 'application' } };
  const start = { kind: 'applyRestriction', restriction: rule } as const;
  expect(valueOf(preview(state, [start], { catalog: route.catalog })).restrictions).toEqual([rule]);
  expect(preview(state, [start], { phase: undefined })).toMatchObject({ ok: false,
    status: '自動判定未対応', diagnostic: { code: 'operation-unsupported' } });
  const invalid = { ok: false, status: 'ルール上不可能', diagnostic: { code: 'restriction-record-invalid',
    path: ['operations', 0, 'restriction'] } };
  expect(preview(state, [{ ...start, restriction: { ...rule, player: 'opponent' } }])).toMatchObject(invalid);
  expect(preview(state, [start], { phase: 'activation' })).toMatchObject(invalid);
  expect(preview(state, [{ ...start, restriction: { ...rule, definition: limit } }])).toMatchObject(invalid);
  const faceDown = { ...source, location: { ...field, face: 'down', position: 'defense' } } as const;
  const changed = { ...state, cards: state.cards.map(row => row.instanceId === source.instanceId
    ? { ...row, ...faceDown } : row) };
  expect(preview(changed, [start])).toMatchObject(invalid);
  const stays = { ...rule, definition: { ...rule.definition, duration: 'whileOnField' } } as const;
  expect(valueOf(preview(changed, [{ ...start, restriction: stays }])).restrictions).toEqual([stays]);
});

it('applies an active restriction only to the affected actor and reports a missing operand [V83.restrictions.checkRestrictions.failOperation.1] [V83.restrictions.checkRestrictions.failOperation.2]', () => {
  const route = scene();
  const source = at(route.state.cards[0]);
  const rule: ActiveRestriction = { id: 'restriction', source, startsAt: operationFrame.nodeId,
    player: 'self', definition: { ...limit, starts: 'application', duration: 'endOfTurn' } };
  const state = { ...route.state, restrictions: [rule] };
  const movement = move(source, graveyard, 'discard', 'effect');
  expect(preview(state, [movement])).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'restriction-violated' } });
  expect(valueOf(preview(state, [movement], { actor: 'opponent' })).cards[0].location).toEqual(graveyard);
  expect(checkRestrictions(state, route.catalog, 'self', { ...source, instanceId: 'instance:missing' }, 'move', '7'))
    .toMatchObject({ status: 'ルール上不可能', diagnostic: { code: 'instance-not-in-origin' } });
});

it('checks a Special Summon restriction against a Link Summon and Fusion treatment [V83.restrictions.checkRestrictions.failOperation.2]', () => {
  const restrictionSource = '制約の試験用モンスター';
  const werewolf = 'ジェネティック・ワーウルフ';
  const spider = 'リンク・スパイダー';
  const swordsman = '炎の剣士';
  const route = prepare(
    { name: restrictionSource, location: placed(restrictionSource, main(0)), types: ['effect'], level: 1 },
    { name: werewolf, location: placed(werewolf, main(1)), types: ['normal'], level: 4 },
    { name: spider, location: extraDown, types: ['link', 'effect'], linkArrows: ['bottom'] },
    { name: swordsman, location: extraDown, types: ['fusion'], level: 5 },
  );
  const rule: ActiveRestriction = { id: 'extra-deck-restriction', source: at(route.state.cards[0]),
    startsAt: operationFrame.nodeId, player: 'self', definition: {
      key: 'fusion-only', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon', methods: ['special'],
      forbidden: { zones: ['extra'], side: 'actor' },
      exceptAny: [{ zones: ['extra'], side: 'actor', attributes: { monsterTypes: ['fusion'] } }],
    } };
  const link = summon(route, 'link', extra(0), [werewolf], spider);
  const refused = { status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } };
  const restricted = { ...route, state: { ...route.state, restrictions: [rule] } };
  const before = structuredClone(restricted.state);
  expect(preview(restricted.state, [link], { catalog: route.catalog })).toMatchObject({ ok: false, ...refused });
  expect(directBareSummon(restricted, link)).toMatchObject({ ok: false, ...refused });
  expect(bareDraft(restricted, link)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated' } });

  const fusionOnly = { ...rule, definition: { ...rule.definition, methods: ['fusion'], exceptAny: [] } } as const;
  const narrowed = { ...route, state: { ...route.state, restrictions: [fusionOnly] } };
  expect(preview(narrowed.state, [link], { catalog: route.catalog })).toMatchObject({ ok: true });
  expect(valueOf(directBareSummon(narrowed, link)).cards.find(card => card.instanceId === id(spider))?.location)
    .toEqual(link.to);
  expect(bareDraft(narrowed, link)).toMatchObject({ kind: 'complete' });

  // 幻想召喚師と簡素融合の解決で行う召喚操作だけを試算し、効果の発動やコストは検査しない。
  const special = summon(route, 'special', main(2), [], swordsman);
  const treatedAsFusion = { kind: 'summon', card: special.card, to: special.to, materials: special.materials,
    method: 'special', treatedAs: 'fusion' } as const;
  expect(preview(restricted.state, [treatedAsFusion], { catalog: route.catalog })).toMatchObject({ ok: true });
  expect(preview(narrowed.state, [treatedAsFusion], { catalog: route.catalog })).toMatchObject({ ok: false, ...refused });
  expect(valueOf(preview(narrowed.state, [special], { catalog: route.catalog })).cards
    .find(card => card.instanceId === id(swordsman))?.location).toEqual(special.to);
  expect(restricted.state).toEqual(before);
});

it('applies an activation restriction through the draft and direct commit [V83.restrictions.checkRestrictions.failOperation.2]', () => {
  const effect = definition([]);
  const start = withEffects(scene(), effect);
  const target = start.state.cards[0].instanceId;
  const route = prepareCard(start, target, field);
  const source = at(route.state.cards[1]);
  const restriction: ActiveRestriction = { id: 'activation-restriction', source, startsAt: operationFrame.nodeId,
    player: 'self', definition: { key: 'no-field-activation', starts: 'application', duration: 'endOfTurn',
      action: 'activate', forbidden: { side: 'actor', zones: ['monster'] } } };
  const node = directActivation(route.state, target, effect);
  const attempt = (rules: ActiveRestriction[]) => ({ ...route, state: { ...route.state, restrictions: rules } });
  const allowed = attempt([{ ...restriction, player: 'opponent' }]);
  expect(applyNode(allowed.state, node, route.catalog)).toMatchObject({ ok: true });
  expect(commitMoveDraft(allowed, activationDraft(allowed, target))).toMatchObject({ kind: 'complete' });
  const blocked = attempt([restriction]);
  const before = structuredClone(blocked.state);
  const diagnostic = { code: 'restriction-violated', detail: target };
  expect(applyNode(blocked.state, node, route.catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic });
  expect(commitMoveDraft(blocked, activationDraft(blocked, target))).toMatchObject({ kind: 'refusal', diagnostic });
  expect(blocked.state).toEqual(before);
});

it('applies a provisional field-entry restriction to the other player before the next operation [V83.restrictions.checkRestrictions.failOperation.2] [V83.fieldEntry.applyWithFieldEntries.wrapper.S7bed7b7e537ccb8a]', () => {
  const rule = { ...limit, duration: 'endOfTurn', affectedSide: 'other' } as const;
  const effect = definition([clause('install', { kind: 'restrict', restriction: rule }, { phase: 'procedure' })],
    { timing: { opportunity: 'continuous', phases: ['main1'] } });
  const route = withEffects(scene(), effect);
  const [source, selfCard] = route.state.cards;
  const opponentHand = { zone: 'hand', player: 'opponent' } as const;
  const opponentCard = { identity: selfCard.identity, instanceId: 'instance:opposing-hand', owner: 'opponent',
    location: opponentHand } as const;
  const board = structuredClone(route.state);
  introduceHandCard(board, opponentCard);
  const entry = { kind: 'summon', method: 'normal', card: at(source), to: field, materials: [] } as const;
  const context = { ...operationFrame, phase: 'procedure' } as const;
  const entered = structuredClone(board);
  expect(applyOperation(entered, entry, route.catalog, undefined, context, board.cards)).toBeUndefined();
  expect(entered.cards[0].location).toEqual(field);
  expect(entered.restrictions).toEqual([]);
  const selfDiscard = move(selfCard, graveyard, 'discard', 'effect');
  const opponentDiscard = move(opponentCard, { zone: 'graveyard', player: 'opponent' }, 'discard', 'effect');
  const allowed = structuredClone(entered);
  expect(applyOperation(allowed, selfDiscard, route.catalog, undefined, context, board.cards)).toBeUndefined();
  expect(allowed.cards.find(card => card.instanceId === selfCard.instanceId)?.location).toEqual(graveyard);
  expect(allowed.restrictions).toEqual([]);
  const before = structuredClone(entered);
  expect(applyOperation(entered, opponentDiscard, route.catalog, undefined, { ...context, actor: 'opponent' }, board.cards))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated',
      detail: opponentCard.instanceId } });
  expect(entered).toEqual(before);
});

it('preserves an unresolved restriction only when no definite ban decides the move [V83.restrictions.checkRestrictions.wrapper.S6c38b981e464c1d2]', () => {
  const route = scene();
  const source = at(route.state.cards[0]);
  const rule: ActiveRestriction = { id: 'restriction', source, startsAt: operationFrame.nodeId,
    player: 'self', definition: { ...limit, starts: 'application', duration: 'endOfTurn' } };
  const conditional = { ...rule, definition: { ...rule.definition,
    forbidden: { ...rule.definition.forbidden, konamiIds: [90002] } } };
  const movement = move(source, graveyard, 'discard', 'effect');
  const state = { ...route.state, restrictions: [conditional] };
  expect(preview(state, [movement])).toMatchObject({ ok: true });
  const anonymous = { ...state, cards: state.cards.map(card => card.instanceId !== source.instanceId
    ? card : { ...card, identity: { kind: 'anonymous', attributes: {} } as const }) };
  expect(preview(anonymous, [movement])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'selector-fact-unknown', path: ['operations', 0, 'konamiIds'] } });
  expect(preview({ ...anonymous, restrictions: [conditional, { ...rule, id: 'definite' }] }, [movement]))
    .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated' } });
  const exempt = { ...conditional, definition: { ...conditional.definition,
    exceptAny: [{ zones: ['hand'], side: 'actor' }] as const } };
  expect(valueOf(preview({ ...anonymous, restrictions: [exempt] }, [movement])).cards[0].location)
    .toEqual(graveyard);
});

it('expires a recorded restriction only at its prescribed milestone [V83.restrictions.expireRestriction.failOperation.1] [V83.restrictions.expireRestriction.failOperation.2] [V83.restrictions.expireRestriction.wrapper.Sfc151b694979484a]', () => {
  const { state } = scene();
  const rule: ActiveRestriction = { id: 'restriction', source: at(state.cards[0]), startsAt: operationFrame.nodeId,
    player: 'self', definition: { ...limit, starts: 'application', duration: 'endOfTurn' } };
  const board = { ...state, restrictions: [rule] };
  const operation = { kind: 'expireRestriction', restrictionId: rule.id } as const;
  expect(preview(board, [operation], { phase: undefined })).toMatchObject({ ok: false,
    status: '自動判定未対応', diagnostic: { code: 'operation-unsupported' } });
  for (const context of [{ phase: 'chainClose' }, { phase: 'turnEnd', actor: 'opponent' }] as const) {
    expect(preview(board, [operation], context)).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'restriction-record-invalid' } });
  }
  expect(valueOf(preview(board, [operation], { phase: 'turnEnd' })).restrictions).toEqual([]);
  const shortened = { ...rule, definition: { ...rule.definition, duration: 'endOfChain' } } as const;
  const { lifecycle } = activation(state, 'chain-close', state.cards[0]);
  const chain = { id: lifecycle.link.chainId, links: [{ status: 'resolved', resolution: 'normal',
    link: lifecycle.link }] } as const;
  const closed = { ...board, restrictions: [shortened], chain };
  expect(valueOf(preview(closed, [operation], { phase: 'chainClose' })).restrictions).toEqual([]);
  expect(preview({ ...closed, window: lifecycle.opens }, [operation], { phase: 'chainClose' }))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'restriction-record-invalid' } });
});
