import type { RouteArchive } from '../../src/core';
import { catalog, effects, rat, ram, wildbow, broadbull, suen } from '../fixtures/routes/zoodiacScenario';
import { openFixture, instance, play } from './routeChoices';

export function reproduceZoodiac(archive: RouteArchive, recruitCopy = 2, definitions = catalog) {
  let route = openFixture(archive, definitions);
  const first = instance(route, rat), second = instance(route, rat, recruitCopy);
  const bow = instance(route, wildbow), bull = instance(route, broadbull);
  route = play(route, { kind: 'procedure', procedure: 'normal' }, { source: first, slot: 0,
    trigger: { source: first, effect: effects.send.effectKey } });
  route = play(route, { kind: 'activation', source: first }, { effect: effects.send.effectKey });
  route = play(route, { kind: 'resolution' }, { cards: { send: instance(route, ram) } });
  route = play(route, { kind: 'procedure', procedure: 'xyz' }, { source: bow, slot: 0,
    cards: { 'xyz-summon': first } });
  route = play(route, { kind: 'activation', source: bow }, { effect: effects.grant.effectKey,
    cards: { 'detach-cost': first } });
  route = play(route, { kind: 'resolution' }, { options: { origin: 'deck' }, slot: 1,
    cards: { 'summon-from-deck': second } });
  route = play(route, { kind: 'procedure', procedure: 'xyz' }, { source: bull, slot: 1,
    cards: { 'xyz-summon': second } });
  route = play(route, { kind: 'activation', source: bull }, { effect: effects.search.effectKey,
    cards: { 'detach-cost': second } });
  return play(route, { kind: 'resolution' }, { cards: { add: instance(route, suen) } });
}
