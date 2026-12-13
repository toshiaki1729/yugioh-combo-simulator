import { expect, it } from 'vitest';
import { commitMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { bareDraft, directBareSummon, directResolution, extra, extraDown, field, grave, hand, id,
  locate, main, openSummonEffect, prepare, runDefinedSummon, summon } from './summonAuditScene';

const source = { name: 'source', location: field('source', main(4)), types: ['effect'] } as const;
const arrow = { name: 'arrow', location: field('arrow', extra(0), 'opponent'),
  owner: 'opponent', types: ['link'], linkArrows: ['top'] } as const;

const locations = [
  { key: 'ExtraZone', slot: extra(1), linked: false },
  { key: 'LinkedMain', slot: main(1), linked: true },
  { key: 'UnlinkedMain', slot: main(0), linked: false },
] as const;

for (const type of ['Fusion', 'Synchro', 'Xyz', 'Link'] as const) {
  for (const { key, slot, linked } of locations) {
    if (type === 'Link' && key === 'UnlinkedMain') continue;
    it(`[B14.Down.${type}.${key}] permits the available destination and rejects occupation`, () => {
      const monsterType = type.toLowerCase() as Lowercase<typeof type>;
      const variants = type === 'Link' ? [['link']] as const
        : [[monsterType], [monsterType, 'pendulum']] as const;
      for (const types of variants) for (const isOccupied of [false, true]) {
        const route = prepare(source,
          { name: 'target', types, location: extraDown, level: type === 'Link' || type === 'Xyz' ? undefined : 6,
            rank: type === 'Xyz' ? 4 : undefined, linkArrows: type === 'Link' ? ['bottom'] : undefined },
          ...(linked ? [{ ...arrow, types: [...arrow.types], linkArrows: [...arrow.linkArrows] }] : []),
          ...(isOccupied ? [{ name: 'occupant', types: ['effect'] as const,
            location: field('occupant', slot, slot.zone === 'extraMonster' ? 'opponent' : 'self') }] : []),
          { name: 'material-a', types: type === 'Synchro' ? ['tuner'] : ['effect'],
            level: type === 'Synchro' ? 2 : 4, location: field('material-a', main(2)) },
          { name: 'material-b', types: ['effect'], level: 4, location: field('material-b', main(3)) });
        const before = structuredClone(route.state);
        if (type === 'Fusion') {
          const effect = openSummonEffect(route, 'fusion', { side: 'actor', zones: ['extra'], face: 'down',
            attributes: { monsterTypes: ['fusion'] } },
          { selector: { side: 'actor', zones: ['monster'], face: 'up', konamiIds: route.catalog.cards
            .filter(card => card.name.startsWith('material-')).map(card => card.konamiId) },
          count: 2, to: 'graveyard' });
          const operation = summon(effect, 'fusion', slot, ['material-a', 'material-b']);
          const draft = runDefinedSummon(effect, operation);
          expectPlacement(directResolution(effect, operation), commitMoveDraft(effect, draft.draft),
            slot, isOccupied);
        } else {
          const operation = summon(route, type === 'Synchro' ? 'synchro' : type === 'Xyz' ? 'xyz' : 'link',
            slot, type === 'Link' ? ['material-a'] : ['material-a', 'material-b']);
          expectPlacement(directBareSummon(route, operation), bareDraft(route, operation), slot, isOccupied);
        }
        expect(route.state).toEqual(before);
      }
    });
  }
}

for (const { key, slot } of locations) {
  it(`[B14.Hand.Pendulum.${key}] constrains a Special Summon from the hand to a Main Monster Zone`, () => {
    const route = prepare(source, { ...arrow, types: [...arrow.types], linkArrows: [...arrow.linkArrows] },
      { name: 'target', types: ['pendulum', 'effect'], level: 4, location: hand });
    const effect = openSummonEffect(route, 'special', { side: 'actor', zones: ['hand'],
      attributes: { monsterTypes: ['pendulum'] } });
    const operation = summon(effect, 'special', slot);
    const before = structuredClone(effect.state);
    const direct = directResolution(effect, operation);
    const draft = runDefinedSummon(effect, operation);
    const composed = commitMoveDraft(effect, draft.draft);
    if (slot.zone === 'extraMonster') {
      expect(direct).toMatchObject({ ok: false, diagnostic: { code: 'summon-location-invalid' } });
      expect(composed).toMatchObject({ kind: 'refusal' });
      expect(draft.questions.find(question => question.kind === 'slot')?.candidates.every(
        candidate => candidate.slot?.zone === 'monster')).toBe(true);
    } else {
      expectPlacement(direct, composed, slot, false);
    }
    expect(effect.state).toEqual(before);
  });
}

it('[B14.SharedOccupancy] can use the other shared slot but cannot take the opponent’s slot', () => {
  const route = prepare(
    { name: 'target', location: extraDown, types: ['link'], linkArrows: ['bottom'] },
    { name: 'material', location: field('material', main(0)), types: ['effect'] },
    { name: 'opponent', location: field('opponent', extra(0), 'opponent'), owner: 'opponent',
      types: ['fusion'] });
  const before = structuredClone(route.state);
  for (const [slot, isOccupied] of [[extra(0), true], [extra(1), false]] as const) {
    const operation = summon(route, 'link', slot, ['material']);
    expectPlacement(directBareSummon(route, operation), bareDraft(route, operation), slot, isOccupied);
  }
  expect(locate(route, 'opponent').location).toMatchObject(extra(0));
  expect(route.state).toEqual(before);
});

it('[B14] distinguishes the source-zone rule for Special Summons from outside the Extra Deck', () => {
  for (const location of [hand, { zone: 'deck', player: 'self' }, grave,
    { zone: 'banished', player: 'self', face: 'up' }] as const) {
    const route = prepare(source, { name: 'target', types: ['effect'], level: 4, location });
    const effect = openSummonEffect(route, 'special', { side: 'actor', zones: [location.zone],
      konamiIds: [91002] });
    const before = structuredClone(effect.state);
    const valid = summon(effect, 'special', main(0));
    expectPlacement(directResolution(effect, valid),
      commitMoveDraft(effect, runDefinedSummon(effect, valid).draft), main(0), false);
    const wrong = summon(effect, 'special', extra(0));
    expect(directResolution(effect, wrong)).toMatchObject({
      ok: false, diagnostic: { code: 'summon-location-invalid' } });
    const draft = runDefinedSummon(effect, wrong);
    expect(draft.questions.find(question => question.kind === 'slot')?.candidates.every(
      candidate => candidate.slot?.zone === 'monster')).toBe(true);
    expect(commitMoveDraft(effect, draft.draft)).toMatchObject({ kind: 'refusal' });
    expect(effect.state).toEqual(before);
  }
});

function expectPlacement(direct: ReturnType<typeof directBareSummon>,
  composed: ReturnType<typeof commitMoveDraft>, slot: ReturnType<typeof main> | ReturnType<typeof extra>,
  isOccupied: boolean) {
  if (isOccupied) {
    expect(direct).toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied' } });
    expect(composed).toMatchObject({ kind: 'refusal' });
    return;
  }
  expect(valueOf(direct).cards.find(card => card.instanceId === id('target'))?.location)
    .toMatchObject({ ...slot, controller: 'self', face: 'up' });
  expect(composed.kind).toBe('complete');
  if (composed.kind !== 'complete') throw new Error('Expected a committed draft');
  expect(locate(composed.session, 'target').location).toMatchObject({ ...slot, controller: 'self', face: 'up' });
}
