import { expect, it } from 'vitest';
import { applyNode, decodeRecordedOperation, type FieldPlacement, type GameState, type RecordedOperation } from '../../src/core';
import { checkDirectedSelector } from '../../src/core/operations/effectPlacement';
import { checkMaterialHost } from '../../src/core/operations/relocateCard';
import { commitBareProcedure } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activation } from '../core/helpers/historyNodes';
import { graveyard } from '../core/helpers/reducerBoards';
import { at, clause, definition, reference, withEffects } from '../moves/draftScene';
import { monster, scene } from '../moves/scene';
import { preview } from './operationAuditScene';
import { extra, extraDown, extraUp, prepare, summon } from './summonAuditScene';

const field: FieldPlacement = { ...monster(0), controller: 'self', face: 'up', position: 'attack',
  occurrenceId: 'occurrence:operations-summon' };
const anonymous = { kind: 'anonymous', attributes: {} } as const;
type Summon = Extract<RecordedOperation, { kind: 'summon' }>;

it('preserves the source, tribute location and Normal Summon allowance [V83.applySummon.applySummon.wrapper.Sadba8d7b3e95718f] [V83.applySummon.checkSummon.wrapper.Sc57cc7ecb201be15] [V83.applySummon.applySummon.failOperation.2] [V83.applySummon.applySummon.failOperation.3] [V83.applySummon.checkSummon.failOperation.1] [V83.applySummon.checkSummon.failOperation.2] [V83.applySummon.checkSummon.failOperation.8]', () => {
  const route = scene([90006, 90001, 90002, 90003, 90004]);
  const [source, tribute] = route.state.cards;
  const prepared = { ...route, state: { ...route.state, cards: route.state.cards.map(card => card === tribute
    ? { ...card, location: { ...field, slot: 1, occurrenceId: 'occurrence:tribute' } as const } : card) } };
  const request = { kind: 'normal', card: source.instanceId, destination: monster(0), materials: [tribute.instanceId] } as const;
  const before = structuredClone(prepared.state);
  const done = valueOf(commitBareProcedure(prepared, request));
  const record = done.nodes[0].executable;
  const operation = record.clauses[0].operations[0] as Summon;
  expect(valueOf(preview(prepared.state, [operation])).players.self.normalSummonsRemaining).toBe(0);
  expect(valueOf(applyNode(prepared.state, record, route.catalog)).cards[1].location).toEqual(graveyard);
  const material = operation.materials[0];
  const withMaterial = (location: typeof tribute.location): Summon => ({ ...operation,
    materials: [{ ...material, card: { ...material.card, location } }] });
  const badLocation = withMaterial(tribute.location);
  expect(preview(prepared.state, [badLocation])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'instance-not-in-origin', path: ['operations', 0, 'materials', 0, 'card', 'location'] } });
  expect(preview(route.state, [badLocation])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'summon-material-invalid', path: ['operations', 0, 'materials', 0] } });
  expect(preview(prepared.state, [{ ...operation, card: { ...operation.card, location: graveyard } }]))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'instance-not-in-origin' } });
  const side = { zone: 'side', player: 'self' } as const;
  const card = { ...source, location: side };
  const board = { ...prepared.state, cards: [card, ...prepared.state.cards.slice(1)] };
  expect(preview(board, [{ ...operation, card: at(card) }])).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'side-deck-in-duel' } });
  const unknown = { ...prepared.state, cards: [{ ...source, identity: anonymous }, ...prepared.state.cards.slice(1)] };
  expect(preview(unknown, [operation])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'summon-type-unknown' } });
  expect(prepared.state).toEqual(before);
});

it('allows a face-up Extra Deck Pendulum source and rejects a face-down source [V83.applySummon.checkSummon.failOperation.7]', () => {
  const name = '慧眼の魔術師';
  const scale = (slot: number) => ({ zone: 'spellTrap', player: 'self', controller: 'self', slot,
    face: 'up', position: 'pendulum', occurrenceId: `occurrence:scale-${slot}` } as const);
  const route = prepare({ name, location: extraUp, types: ['pendulum', 'effect'], level: 4 },
    { name: '紫毒の魔術師', location: scale(0), types: ['pendulum', 'effect'], level: 4 },
    { name: '調弦の魔術師', location: scale(4), types: ['pendulum', 'effect', 'tuner'], level: 4 });
  const operation = summon(route, 'pendulum', extra(0), [], name);
  const [source, ...scales] = route.state.cards;
  const faceDown = { ...route.state, cards: [{ ...source, location: extraDown }, ...scales] };
  expect(valueOf(preview(route.state, [operation], { catalog: route.catalog })).cards[0].location)
    .toEqual(operation.to);
  const attempt = { ...operation, card: { ...operation.card, location: extraDown } };
  expect(preview(faceDown, [attempt], { catalog: route.catalog })).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'summon-location-invalid' } });
});

it('binds Spell or Trap monster treatment to its clause, origin, identity and live link [V83.applySummon.checkSummon.failOperation.4] [V83.applySummon.checkMonsterTreatment.failOperation.1] [V83.applySummon.checkMonsterTreatment.failOperation.2] [V83.applySummon.checkMonsterTreatment.failOperation.3] [V83.effectPlacement.checkDirectedSelector.failOperation.1] [V83.effectPlacement.checkDirectedSelector.failOperation.2]', () => {
  const selector = { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' } as const;
  const effect = definition([clause('become', { kind: 'summon', method: 'special', asMonster: 'effect', selector },
    { phase: 'resolution' }), clause('ordinary', { kind: 'choose' }, { phase: 'resolution' })],
  { konamiId: 90003, domain: 'spellTrap' });
  const route = withEffects(scene(), effect);
  const trap = route.state.cards[3];
  const location = { ...field, zone: 'spellTrap', position: 'spellTrap' } as const;
  const card = { ...trap, location };
  const board = { ...route.state, cards: route.state.cards.map(row => row === trap ? card : row) };
  const effectRef = reference(effect);
  const { lifecycle } = activation(board, 'become', card);
  const link = { ...lifecycle.link, effect: effectRef };
  const state: GameState = { ...board, chain: { id: link.chainId, links: [{ status: 'pending', link }] } };
  const asMonster = { cause: 'effect', effect: effectRef, clauseKey: 'become' } as const;
  const operation = { kind: 'summon', card: at(card), method: 'special', to: field, materials: [], asMonster } as const;
  const context = { catalog: route.catalog };
  expect(valueOf(preview(state, [operation], context)).cards[3].location).toEqual(field);
  const unknown = { ...operation, asMonster: { ...asMonster, clauseKey: 'missing' } };
  expect(preview(state, [unknown], context)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'monster-treatment-unconfirmed', path: ['operations', 0, 'asMonster'] } });
  const invalid = { ok: false, status: 'ルール上不可能', diagnostic: { code: 'summon-type-invalid',
    path: ['operations', 0, 'asMonster'] } };
  expect(preview(state, [{ ...operation, asMonster: { ...asMonster, clauseKey: 'ordinary' } }], context))
    .toMatchObject(invalid);
  const other = { ...card, identity: { kind: 'known', konamiId: 90002 } as const };
  const foreign = { ...state, cards: state.cards.map(row => row === card ? other : row) };
  expect(preview(foreign, [operation], context)).toMatchObject(invalid);
  const directCheck = (source: typeof other, active = link) =>
    checkDirectedSelector(state, source, route.catalog, selector, effectRef, active);
  expect(checkDirectedSelector(state, card, route.catalog, selector, effectRef, link)).toBeUndefined();
  expect(directCheck(other)).toMatchObject({ status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  const wrongLink = { ...link, effect: { ...link.effect, revision: 'other' } };
  expect(checkDirectedSelector(state, card, route.catalog, selector, effectRef, wrongLink)).toMatchObject({
    status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  const normal = { kind: 'summon', method: 'normal', card: at(trap), to: field, materials: [] } as const;
  for (const malformed of [{ ...normal, asMonster }, { ...normal, treatedAs: 'fusion' }]) {
    expect(decodeRecordedOperation(malformed).ok).toBe(false);
    expect(preview(route.state, [malformed as unknown as Summon], context)).toMatchObject({ ok: false,
      status: 'ルール上不可能', diagnostic: { code: 'summon-type-invalid', path: ['operations', 0] } });
  }
});

it('requires Extra Monster Zone placement to cite an eligible live effect [V83.effectPlacement.checkExtraPlacement.invalid.1] [V83.effectPlacement.checkExtraPlacement.invalid.2] [V83.effectPlacement.checkExtraPlacement.invalid.3] [V83.effectPlacement.checkExtraPlacement.invalid.4]', () => {
  const selector = { side: 'actor', zones: ['monster'], relation: 'effectSource' } as const;
  const action = { kind: 'move', selector, cause: 'effect', reason: 'place', to: 'extraMonster' } as const;
  const effect = definition([clause('place', action, { phase: 'resolution' }),
    clause('wrong', { ...action, to: 'monster' }, { phase: 'resolution' }),
    clause('opponent-only', { ...action, selector: { ...selector, side: 'other' } }, { phase: 'resolution' })]);
  const route = withEffects(scene(), effect);
  const card = { ...route.state.cards[0], location: field };
  const board = { ...route.state, cards: [card, ...route.state.cards.slice(1)] };
  const { lifecycle } = activation(board, 'transfer', card);
  const link = { ...lifecycle.link, effect: reference(effect) };
  const state: GameState = { ...board, chain: { id: link.chainId, links: [{ status: 'pending', link }] } };
  const to = { ...field, zone: 'extraMonster' } as const;
  const raw = { kind: 'move', card: at(card), to, reason: 'place', cause: 'effect' } as const;
  const placementEffect = { effect: link.effect, clauseKey: 'place' };
  const context = { catalog: route.catalog };
  expect(valueOf(preview(state, [{ ...raw, placementEffect }], context)).cards[0].location).toEqual(to);
  const attempts: RecordedOperation[] = [raw,
    { ...raw, placementEffect: { ...placementEffect, actor: 'opponent' } },
    ...['missing', 'wrong', 'opponent-only'].map(clauseKey => ({ ...raw, placementEffect: { ...placementEffect, clauseKey } }))];
  for (const operation of attempts) {
    expect(preview(state, [operation], context)).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'move-action-invalid' } });
  }
});

it('requires the matching Xyz material host, type and occurrence [V83.relocateCard.checkMaterialHost.failOperation.1] [V83.relocateCard.checkMaterialHost.failOperation.2] [V83.relocateCard.checkMaterialHost.failOperation.3] [V83.relocateCard.checkMaterialHost.failOperation.4] [V83.relocateCard.checkMaterialHost.wrapper.Sefa5d17b4fe1f098]', () => {
  const { state, catalog } = scene();
  const material = state.cards[0];
  const source = state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 90103)!;
  const host = { instanceId: source.instanceId, occurrenceId: field.occurrenceId };
  const xyz = { ...source, location: field };
  const board = { ...state, cards: state.cards.map(card => card === source ? xyz : card) };
  const attach = { kind: 'attach', card: at(material), host } as const;
  expect(valueOf(preview(board, [attach])).cards[0].location).toEqual({ zone: 'material', host });
  const fail = { ok: false, status: 'ルール上不可能', diagnostic: { code: 'material-host-invalid' } };
  expect(preview(board, [{ ...attach, host: { ...host, occurrenceId: 'occurrence:old' } }])).toMatchObject(fail);
  expect(preview(board, [{ ...attach, card: at(xyz) }])).toMatchObject(fail);
  const absent = { ...host, instanceId: 'instance:absent' } as const;
  expect(checkMaterialHost(state, material.instanceId, absent, catalog, '7', absent)).toMatchObject(fail);
  for (const [identity, code, status] of [[anonymous, 'material-host-type-unknown', '情報不足'],
    [material.identity, 'material-host-type-invalid', 'ルール上不可能']] as const) {
    const changed = { ...board, cards: board.cards.map(card => card === xyz ? { ...xyz, identity } : card) };
    expect(preview(changed, [attach])).toMatchObject({ ok: false, status, diagnostic: { code } });
  }
});
