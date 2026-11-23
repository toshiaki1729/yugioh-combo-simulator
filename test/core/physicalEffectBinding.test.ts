import { expect, it } from 'vitest';
import { applyNode, applyOperations, decodeCatalog, type CardAttributes, type FieldPlacement } from '../../src/core';
import { valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, commit, effect, pass, step } from './helpers/historyNodes';
import { context, monster, move, openBoard, summon } from './helpers/reducerBoards';

function directedScene(treatment: 'asMonster' | 'placementEffect', attributes: CardAttributes,
  face: 'up' | 'down' = 'up') {
  const original = openBoard();
  const isTrap = treatment === 'asMonster';
  const source = original.cards[isTrap ? 4 : 0];
  if (source.identity.kind !== 'known') throw new Error('Expected a known source');
  const ref = { ...effect, konamiId: source.identity.konamiId };
  const copy = original.cards.find(card => card.instanceId !== source.instanceId
    && card.identity.kind === 'known' && card.identity.konamiId === ref.konamiId)!;
  const selector = { zones: [isTrap ? 'spellTrap' : 'monster'], side: 'actor', face: 'up',
    attributes: { kinds: [isTrap ? 'trap' : 'monster'] }, relation: 'effectSource' };
  const action = isTrap ? { kind: 'summon', method: 'special', asMonster: 'effect', selector }
    : { kind: 'move', reason: 'place', cause: 'effect', to: 'extraMonster', selector };
  const definition = { ...ref, timing: { phases: ['main1'], opportunity: 'open' }, conditions: [], usage: [],
    evidenceIds: [], clauses: [{ key: 'directed', phase: 'resolution', isMandatory: true, capability: 'supported',
      evidenceId: 'example', choices: [], action }] };
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(card =>
    card.konamiId === ref.konamiId ? { ...card, attributes, effects: [definition] } : card) }));
  const locations = [source, copy].map((card, slot): FieldPlacement => isTrap
    ? { zone: 'spellTrap', face, slot, position: 'spellTrap', player: 'self', controller: 'self',
      occurrenceId: monster(card).occurrenceId } : monster(card, slot));
  const field = valueOf(applyOperations(original, [source, copy].map((card, i) =>
    isTrap ? move(card, locations[i], 'place', 'effect') : summon(card, locations[i], 'special')), { ...context, catalog }));
  const sources = [source, copy].map((card, i) => ({ instanceId: card.instanceId, location: locations[i] }));
  const first = activation(field, 'directed', sources[0]);
  const start = { ...first, lifecycle: { ...first.lifecycle, link: { ...first.lifecycle.link, effect: ref } } };
  const waiting = pass(commit(field, start, catalog).value);
  const resolve = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: first.lifecycle.link.id });
  function operation(index: number) {
    const card = sources[index];
    const citation = { clauseKey: 'directed', effect: ref };
    if (isTrap) return { ...summon(card, monster(card), 'special'), asMonster: { ...citation, cause: 'effect' as const } };
    return { kind: 'move', card, reason: 'place', cause: 'effect', placementEffect: citation,
      to: { zone: 'extraMonster', controller: 'self', slot: 0, face: 'up', position: 'attack',
        occurrenceId: card.location.occurrenceId } } as const;
  }
  return { field, waiting, resolve, operation, catalog };
}

it.each(['asMonster', 'placementEffect'] as const)(
  'binds %s to the resolving source instance and field occurrence across both reducer entry points', treatment => {
    const scene = directedScene(treatment, { kinds: [treatment === 'asMonster' ? 'trap' : 'monster'] });
    const { field, waiting, resolve, operation, catalog } = scene;
    const record = operation(0);
    const apply = (board: typeof waiting, op: typeof record) => applyNode(board, { ...resolve,
      clauses: [clause('directed', 'resolution', op)] }, catalog);
    expect(apply(waiting, record).ok).toBe(true);
    expect(apply(waiting, operation(1))).toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(applyOperations(waiting, [operation(1)], { ...context, catalog }).ok).toBe(false);
    expect(applyOperations(field, [record], { ...context, catalog })).toMatchObject({ ok: false, status: '情報不足' });
    const current = record.card.location;
    if (!('occurrenceId' in current)) throw new Error('Expected a field occurrence');
    const changed = { ...current, occurrenceId: 'occurrence:new' as const };
    const reentered = { ...waiting, cards: waiting.cards.map(card => card.instanceId === record.card.instanceId
      ? { ...card, location: changed } : card) };
    const stale = { ...record, card: { ...record.card, location: changed } };
    expect(apply(reentered, stale)).toMatchObject({ ok: false, status: '条件を満たさない' });
    expect(applyOperations(reentered, [stale], { ...context, catalog }).ok).toBe(false);
  },
);

it.each([
  [{ kinds: ['spell'] }, 'up', 'ルール上不可能'],
  [{ kinds: ['trap'] }, 'down', 'ルール上不可能'],
  [{}, 'up', '情報不足'],
] as const)('checks a face-up Trap selector for %j shown %s', (attributes, face, status) => {
  const { waiting, operation, catalog } = directedScene('asMonster', attributes, face);
  expect(applyOperations(waiting, [operation(0)], { ...context, catalog })).toMatchObject({ ok: false, status });
});

it('uses the pending actor for the self-summon selector', () => {
  const { waiting, catalog, operation } = directedScene('asMonster', { kinds: ['trap'] });
  const [original] = waiting.chain!.links;
  const other = { ...waiting, chain: { ...waiting.chain!, links: [
    { ...original, link: { ...original.link, actor: 'opponent' as const } }] } };
  expect(applyOperations(other, [operation(0)], { ...context, catalog })).toMatchObject({
    ok: false, diagnostic: { code: 'summon-type-invalid' } });
});
