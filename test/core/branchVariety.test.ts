import { expect, it } from 'vitest';
import { applyNode, decodeCatalog, forkBranch, replayBranch,
  type ExecutableNode, type NodeId, type ReplayedBranch } from '../../src/core';
import { answerEffect, catalog, enterRoute, readSaved, resolveDraw, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { activation, chainId, clause, response, step } from './helpers/historyNodes';
import { graveyard, hand, move } from './helpers/reducerBoards';

it('keeps the baseline, two continuations of one opponent response and two search targets at one resolution', () => {
  const { route, entries, random, window } = enterRoute();
  const definitions = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({ ...card,
    effects: card.effects.map(effect => effect.effectKey === answerEffect.effectKey
      ? { ...effect, conditions: [], clauses: effect.clauses.filter(clause => clause.phase === 'activation') } : effect) })) }));
  const baseline = resolveDraw(route);
  function save(...alternatives: ReplayedBranch[]) {
    return writeArchive(baseline.branch, { ...entries, nodes: [baseline, ...alternatives].flatMap(branch => branch.path.map(saveNode)) },
      alternatives.map(route => route.branch));
  }
  function play(route: ReplayedBranch, node: ExecutableNode): ReplayedBranch {
    const result = applyNode(route.state, node, definitions, 'commit');
    if (!result.ok) throw new Error(result.diagnostic.reason);
    return { path: [...route.path, result.executable], state: result.value, branch: { ...route.branch, tip: node.id } };
  }
  const original = readSaved(save());
  const fork = valueOf(forkBranch(original, baseline.branch, { id: 'branch:answer', revision: '1' }, window, definitions));
  const answer = response(fork.state, 'answer');
  const pins = { ...answer.versions, definitions: [answerEffect] };
  const pending = play(fork, { ...answer, versions: pins, lifecycle: { ...answer.lifecycle,
    link: { ...answer.lifecycle.link, effect: answerEffect } } });
  function resolveResponses(route: ReplayedBranch) {
    const links = route.state.chain!.links.slice(1).reverse();
    let current = play(route, step(route.state, `node:pass-${route.branch.id}`,
      { kind: 'pass', window: route.state.window! }, { actor: links[0].link.actor }));
    for (const { link } of links) {
      const node = step(current.state, `node:resolve-${link.id}-${route.branch.id}`,
        { kind: 'resolve', linkId: link.id, chainId }, { actor: link.actor });
      current = play(current, { ...node, versions: pins });
    }
    return current;
  }
  const cards = entries.openings[0].remaining.main;
  function search(route: ReplayedBranch, id: NodeId, index: number) {
    const target = { instanceId: cards[index].instanceId, location: { zone: 'deck', player: 'self' } } as const;
    return step(route.state, id, { kind: 'resolve', chainId, linkId: 'link:draw' }, { clauses: [
      clause('draw', 'resolution', { kind: 'draw', player: 'self', results: [{ kind: 'specified', instanceId: cards[0].instanceId }] }),
      { ...clause('search', 'resolution', move(target, hand, 'addToHand', 'effect')), choices: [
        { kind: 'option', choiceKey: 'mode', optionKey: 'add' }, { kind: 'cards', choiceKey: 'target', cards: [target.instanceId] }] },
    ] });
  }
  const selecting = resolveResponses(pending);
  const first = play(selecting, search(selecting, 'node:search-first', 1));
  const one = readSaved(save(first));
  const second = valueOf(forkBranch(one, first.branch, { id: 'branch:second', revision: '1' }, {
    kind: 'choice', nodeId: first.branch.tip, clauseKey: 'search', choiceKey: 'target',
    alternative: search(selecting, 'node:search-second', 2) }, definitions));
  const two = readSaved(save(first, second));
  const counter = valueOf(forkBranch(two, first.branch, { id: 'branch:counter', revision: '1' }, {
    kind: 'window', nodeId: answer.id, windowId: answer.lifecycle.opens.id }, definitions));
  const source = counter.state.cards[1];
  const third = activation(counter.state, 'counter', source);
  const threeLinks = play(counter, { ...third, versions: pins, lifecycle: { ...third.lifecycle,
    link: { ...third.lifecycle.link, effect: answerEffect } }, clauses: [clause('cost', 'activation', move(source, graveyard, 'discard', 'cost'))] });
  const last = resolveResponses(threeLinks);
  const countered = play(last, search(last, 'node:counter-search', 1));
  const saved = readSaved(save(first, second, countered));
  expect(saved.index.openingIds).toEqual([route.branch.openingId]);
  for (const tip of [baseline, first, second, countered]) {
    const played = valueOf(replayBranch(saved, tip.branch, definitions));
    expect(played.state).toEqual(tip.state);
    if (tip !== countered) expect(played).toEqual(valueOf(replayBranch(two, tip.branch, definitions)));
  }
  for (const [tip, index] of [[first, 1], [second, 2]] as const) {
    expect(tip.state.cards.find(card => card.instanceId === cards[index].instanceId)?.location).toEqual(hand);
    expect(tip.path.slice(0, -1)).toEqual(selecting.path);
  }
  expect(threeLinks.state.chain?.links.map(entry => entry.link.id)).toEqual(['link:draw', 'link:answer', 'link:counter']);
  expect(random).toHaveBeenCalledTimes(5);
});
