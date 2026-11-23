import { expect, it } from 'vitest';
import { applyNode, type ClauseOutcome, type ExecutableNode, type LocatedCard } from '../../src/core';
import { activateEffect, activateSpellTrap, catalog, getEffect, installBeast, manualRecord,
  openMedius, pass, reference, selectCard, skip } from './helpers/artmageScene';
import { valueOf } from './helpers/branchRoute';
import { clause, step } from './helpers/historyNodes';
import { partialDeck, spellTrap, start } from './helpers/openingDecks';
import { graveyard, hand, monster, move, summon } from './helpers/reducerBoards';

const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
const field = { zone: 'fieldSpell', controller: 'self', player: 'self', face: 'up',
  position: 'spellTrap', occurrenceId: 'occurrence:academy' } as const;
const setSlot = { ...field, zone: 'spellTrap', slot: 0, face: 'down', occurrenceId: 'occurrence:burnish' } as const;

function resolution(key: string, ...operations: ClauseOutcome['operations']) {
  return clause(key, 'resolution', ...operations);
}

function option(choiceKey: string, optionKey: string) {
  return { kind: 'option', choiceKey, optionKey } as const;
}

it('replays Medius baseline steps 1–7 with three manual resolutions and five opponent-confirmed searches', () => {
  const ids = [21419, 21423, 21465, 21421, 21469, 21486, 21422, 21420, 22520, 11708];
  const entry = (konamiId: number) => ({ konamiId, copies: 1, certainty: 'exact' as const });
  const deck = { ...partialDeck, mainTotal: 14, entries: {
    main: [...ids.map(entry), { attributes: spellTrap, copies: 1, certainty: 'exact' as const }],
    extra: [entry(21443)], side: [],
  } };
  const opening = start(deck, { method: 'specified', id: 'opening:baseline', hand: [
    { card: { kind: 'card', konamiId: 21419 }, use: 'available' },
    { card: { kind: 'entry', entryIndex: ids.length }, use: 'available' },
    ...Array.from({ length: 3 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const)),
  ] });
  let board = openMedius(opening.state);
  const manual: [string, string[]][] = [];
  function card(id: number) {
    return board.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === id)!;
  }
  function commit(node: ExecutableNode) {
    let result = applyNode(board, node, catalog, 'commit');
    if (!result.ok && result.diagnostic.code === 'manual-required') {
      const references = node.versions.definitions.flatMap(pin => getEffect(pin.konamiId, pin.effectKey).evidenceIds);
      result = applyNode(board, manualRecord(node, references), catalog, 'commit');
      if (result.ok && result.executable.processing.mode === 'manual') {
        manual.push([node.id, result.executable.processing.manualClauses!.map(row => row.clauseKey)]);
      }
    }
    board = valueOf(result);
  }
  function resolve(clauses: ClauseOutcome[]) {
    const link = board.chain!.links.at(-1)!.link;
    const node = step(board, `node:resolve-${link.id}`, { kind: 'resolve', chainId: link.chainId, linkId: link.id }, { clauses });
    commit({ ...node, versions: { ...node.versions, definitions: [link.effect] } });
  }
  function close(keepWindow = false) {
    const chain = board.chain!;
    const clauses = chain.links.flatMap(({ cleanupSource }) => {
      if (!cleanupSource) return [];
      const source = board.cards.find(c => c.instanceId === cleanupSource.instanceId)!;
      return [clause('cleanup', 'chainClose', move(source, graveyard, 'send', 'rule'))];
    });
    const node = step(board, `node:close-${chain.id}`, { kind: 'closeChain', chainId: chain.id,
      opens: { kind: 'afterChain', chainId: chain.id, id: `window:after-${chain.id}` } }, { clauses });
    commit({ ...node, versions: { ...node.versions, definitions: [] } });
    if (!keepWindow) board = pass(board);
  }
  function activate(id: number, key: string, tag: string, clauses: ClauseOutcome[] = []) {
    commit(activateEffect(board, card(id), reference(id, key), tag, clauses));
    board = pass(board);
  }
  function searchAndReveal(target: LocatedCard, needsChoice: boolean) {
    const search = resolution('search', move(target, hand, 'addToHand', 'effect'));
    if (needsChoice) search.choices = selectCard('search', 'resolution', 'searched-card', target).choices;
    return [search, resolution('reveal-added-card', { kind: 'reveal', toPlayer: 'opponent',
      card: { instanceId: target.instanceId, location: hand } })];
  }
  function declareAndSearch(id: number, cost: LocatedCard) {
    const academy = card(21465);
    const key = 'declare-and-search';
    activate(21465, key, `declare-${id}`, [
      clause('discard', 'activation', move(cost, graveyard, 'discard', 'cost')),
      { ...clause('declare', 'activation', { kind: 'declareName', player: 'self', konamiId: id,
        historyKey: 'artmage-academy-declarations' }), choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: id }] },
    ]);
    const limit = getEffect(21465, key).clauses.find(c => c.key === 'summon-limit')!;
    if (limit.capability !== 'supported' || limit.action.kind !== 'restrict') throw new Error('Expected summon limit');
    resolve([selectCard('check-academy-source', 'resolution', 'check-academy-source-card', academy),
      ...searchAndReveal(card(id), true), resolution('summon-limit', { kind: 'applyRestriction', restriction: {
        source: { instanceId: academy.instanceId, location: academy.location }, definition: limit.action.restriction,
        startsAt: `node:resolve-link:declare-${id}`, id: `lock-${id}`, player: 'self' } }),
      resolution('shuffle-after-search', shuffle)]);
    expect(card(id)).toMatchObject({ location: hand, knownTo: ['self', 'opponent'] });
    close();
  }

  board = pass(board);
  const beast = card(21423);
  const selected = selectCard('select', 'resolution', 'monster', beast);
  resolve([{ ...selected, choices: [...selected.choices, option('destination', 'summon')] },
    skip('add'), skip('reveal-added-monster'), resolution('summon', summon(beast, monster(beast, 1), 'special')),
    installBeast(beast, 1, 'node:resolve-link:medius', 'resolution'),
    skip('shuffle-after-add'), resolution('shuffle-after-summon', shuffle)]);
  close();

  activate(21423, 'fusion-summon', 'fusion');
  const pair = [card(21423), card(21419)];
  resolve([{ ...resolution('verify-materials'), choices: [option('recipe', 'artmage-pair')] },
    { ...resolution('verify-fusion-materials'), effect: reference(21443, 'fusion-materials') },
    { ...resolution('artmage-pair', summon(card(21443), monster(card(21443)), 'fusion',
      pair.map(({ instanceId, location }) => ({ card: { instanceId, location }, to: graveyard })))),
      choices: [{ kind: 'cards', choiceKey: 'artmage-pair-materials', cards: pair.map(c => c.instanceId) }] },
    skip('nerva-trio'), skip('other-materials')]);
  close(true);

  activate(21423, 'search-spell-trap', 'beast-search');
  resolve([selectCard('check-graveyard-names', 'resolution', 'spell-trap', card(21465)),
    ...searchAndReveal(card(21465), false), resolution('shuffle-after-search', shuffle)]);
  expect(card(21465)).toMatchObject({ location: hand, knownTo: ['self', 'opponent'] });
  close();
  commit(activateSpellTrap(board, card(21465), reference(21465, 'activate-field-spell'), 'academy', field));
  board = pass(board);
  resolve([]);
  close();
  declareAndSearch(21421, board.cards.find(c => c.identity.kind === 'anonymous' && c.identity.attributes.kinds?.includes('spell'))!);

  activate(21421, 'summon-and-set', 'set-spell');
  const set = selectCard('select-set-zone', 'resolution', 'set-card', card(21469));
  resolve([resolution('summon', summon(card(21421), monster(card(21421), 1), 'special')),
    { ...set, choices: [...set.choices, option('set-zone', 'spell-trap')] }, skip('set-field'),
    resolution('set-spell-trap', move(card(21469), setSlot, 'place', 'effect')),
    skip('shuffle-after-set-field'), resolution('shuffle-after-set-spell-trap', shuffle)]);
  close();
  commit(activateSpellTrap(board, card(21469), reference(21469, 'place-or-search'), 'burnish', { ...setSlot, face: 'up' }));
  board = pass(board);
  resolve([{ ...resolution('select-result'), choices: [option('result', 'search')] },
    selectCard('check-academy', 'resolution', 'academy', card(21465)),
    skip('check-absence-place-from-deck'), skip('check-absence-place-from-graveyard'),
    skip('place-from-deck'), skip('place-from-graveyard'), ...searchAndReveal(card(21486), true),
    skip('shuffle-after-place-from-deck'), resolution('shuffle-after-search', shuffle)]);
  expect(card(21486)).toMatchObject({ location: hand, knownTo: ['self', 'opponent'] });
  close();
  declareAndSearch(21422, card(21486));
  activate(21422, 'summon-and-recover', 'litera');
  resolve([resolution('summon', summon(card(21422), monster(card(21422), 2), 'special')),
    resolution('recover', move(card(21486), hand, 'addToHand', 'effect'))]);
  close();
  declareAndSearch(21420, card(21486));
  activate(21420, 'summon-and-draw', 'fine-melt');
  const candidates = board.cards.filter(c => c.location.zone === 'deck').map(c => c.instanceId);
  resolve([resolution('summon', summon(card(21420), monster(card(21420), 3), 'special')),
    resolution('draw', { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:draw', candidates }] })]);
  close();

  expect(manual).toEqual([
    ['node:resolve-link:fusion', ['verify-materials', 'verify-fusion-materials']],
    ['node:resolve-link:beast-search', ['check-graveyard-names']],
    ['node:resolve-link:set-spell', ['select-set-zone']],
  ]);
  expect(board.manualNodeIds).toEqual(manual.map(([id]) => id));
  expect([21443, 21421, 21422, 21420, 21465].map(id => card(id).location.zone))
    .toEqual(['monster', 'monster', 'monster', 'monster', 'fieldSpell']);
  expect(board.declarations.map(entry => entry.konamiId)).toEqual([21421, 21422, 21420]);
  expect(board.cards.find(c => c.instanceId === 'instance:draw')).toMatchObject({ location: hand, identity: { kind: 'unresolved' } });
});
