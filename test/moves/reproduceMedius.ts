import type { InstanceId, RouteArchive } from '../../src/core';
import { catalog } from '../core/helpers/artmageScene';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius }
  from '../fixtures/routes/artmageScenario';
import { openFixture, instance, play, type Answers } from './routeChoices';

export function reproduceMedius(archive: RouteArchive) {
  let route = openFixture(archive, catalog);
  const card = (cid: number) => instance(route, cid);
  function activate(cid: number, effect: string, answers: Answers = {}) {
    route = play(route, { kind: 'activation', source: card(cid) }, { effect, ...answers });
  }
  function resolve(answers: Answers = {}) {
    route = play(route, { kind: 'resolution' }, answers);
  }
  function declareAndSearch(cid: number, discard: InstanceId) {
    activate(academy, 'declare-and-search', { name: cid, cards: { discard } });
    resolve({ cards: { 'check-academy-source': card(academy), search: card(cid) } });
  }
  route = play(route, { kind: 'procedure', procedure: 'normal' }, { source: card(medius), slot: 0 });
  activate(medius, 'on-summon', { timing: 'respond' });
  resolve({ options: { destination: 'summon' }, cards: { select: card(beast) }, slot: 1 });
  activate(beast, 'fusion-summon');
  resolve({ options: { recipe: 'artmage-pair' }, auxiliary: 'fusion-materials', slot: 0,
    cards: { 'cards/artmage-pair': [card(beast), card(medius)], 'operand/artmage-pair': card(diactorus) } });
  activate(beast, 'search-spell-trap', { timing: 'respond' });
  resolve({ cards: { 'check-graveyard-names': card(academy), search: card(academy) } });
  activate(academy, 'activate-field-spell', { cards: { 'check-face-up-activation': card(academy) } });
  resolve();
  declareAndSearch(graflare, route.opening.hand[1].card.instanceId);
  activate(graflare, 'summon-and-set');
  resolve({ slot: 1, slots: { 'set-spell-trap': 0 }, options: { 'set-zone': 'spell-trap' },
    cards: { 'select-set-zone': card(burnish) } });
  activate(burnish, 'place-or-search', { cards: { 'check-face-up-activation': card(burnish) } });
  resolve({ options: { result: 'search' }, cards: { 'check-academy': card(academy), search: card(maecenas) } });
  declareAndSearch(litera, card(maecenas));
  activate(litera, 'summon-and-recover');
  resolve({ slot: 2, cards: { recover: card(maecenas) } });
  declareAndSearch(fineMelt, card(maecenas));
  activate(fineMelt, 'summon-and-draw');
  resolve({ slot: 3 });
  return route;
}
