import {
  createRouteArchive, projectLanding, readArchive, replayBranch, startOpening,
  type Branch, type ClauseOutcome, type ExecutableNode, type HistoryNode, type LocatedCard,
} from '../../../src/core';
import { activateEffect, activateSpellTrap, catalog, getEffect, installBeast, reference, selectCard, skip }
  from '../../core/helpers/artmageScene';
import { valueOf } from '../../core/helpers/branchRoute';
import { createFixtureHistory } from '../../core/helpers/fixtureHistory';
import { clause } from '../../core/helpers/historyNodes';
import { graveyard, hand, monster, move, summon } from '../../core/helpers/reducerBoards';
import { academy, beast, burnish, deck, diactorus, evidence, fineMelt, graflare, litera, maecenas,
  medius, memo, scenario, spellTrapIndex, unresolved } from './artmageScenario';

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

function searchAndReveal(target: LocatedCard, needsChoice: boolean) {
  const search = resolution('search', move(target, hand, 'addToHand', 'effect'));
  if (needsChoice) search.choices = selectCard('search', 'resolution', 'searched-card', target).choices;
  return [search, resolution('reveal-added-card', { kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: target.instanceId, location: hand } })];
}

export function buildMediusBaselineRoute(setRevision = '3') {
  const { opening, state } = valueOf(startOpening(deck, { method: 'specified', id: 'artmage-medius', hand: [
    { card: { kind: 'card', konamiId: medius }, use: 'available' },
    { card: { kind: 'entry', entryIndex: spellTrapIndex }, use: 'available' },
    ...Array.from({ length: 3 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const)),
  ] }));
  const nodes: HistoryNode[] = [];
  const history = createFixtureHistory(state, catalog, nodes, scenario.id);

  function card(konamiId: number) {
    return history.state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === konamiId)!;
  }

  function activate(node: ExecutableNode, entries: [number, ...number[]], passEntry = entries[0], description?: string) {
    if (node.lifecycle.kind !== 'activate') throw new Error('Expected activation');
    const { effect } = node.lifecycle.link;
    const name = catalog.cards.find(card => card.konamiId === effect.konamiId)!.name;
    const subject = effect.printedLabel ? `《${name}》の${effect.printedLabel}の効果` : `《${name}》`;
    const summary = description ?? `${subject}を発動しました。`;
    history.commit({ ...node, summary, definitions: [effect], memo: memo(...entries) });
    history.pass(node.lifecycle.link.id, memo(passEntry));
  }

  function resolve(entry: number, summary: string, clauses: ClauseOutcome[],
    manual?: { evidenceNote: string; evidenceIds: string[] }) {
    const link = history.state.chain!.links.at(-1)!.link;
    const definitions = [link.effect, ...clauses.flatMap(clause => clause.effect ?? [])];
    history.commit({ id: `node:resolve-${link.id}`, lifecycle: { kind: 'resolve', chainId: link.chainId, linkId: link.id },
      clauses, definitions, summary, memo: memo(entry) },
    manual && { playerChoice: summary, ...manual, remainingUnknowns: [] });
  }

  function close(entry: number, passEntry: number | null = entry) {
    const chain = history.state.chain!;
    const clauses = chain.links.flatMap(({ cleanupSource }) => {
      if (!cleanupSource) return [];
      const source = history.state.cards.find(card => card.instanceId === cleanupSource.instanceId)!;
      return [clause('cleanup', 'chainClose', move(source, graveyard, 'send', 'rule'))];
    });
    history.commit({ id: `node:close-${chain.id}`, summary: 'チェーンの処理が終わりました。', memo: memo(entry),
      lifecycle: { kind: 'closeChain', chainId: chain.id,
        opens: { kind: 'afterChain', chainId: chain.id, id: `window:after-${chain.id}` } }, clauses });
    if (passEntry !== null) history.pass(`after-${chain.id}`, memo(passEntry));
  }

  function declareAndSearch(id: number, cost: LocatedCard, activationEntry: number, resultEntry: number) {
    const source = card(academy);
    const effect = reference(academy, 'declare-and-search');
    const name = catalog.cards.find(card => card.konamiId === id)!.name;
    const clauses = [clause('discard', 'activation', move(cost, graveyard, 'discard', 'cost')),
      { ...clause('declare', 'activation', { kind: 'declareName', player: 'self', konamiId: id,
        historyKey: 'artmage-academy-declarations' }), choices: [{ kind: 'declareName' as const, choiceKey: 'name', konamiId: id }] }];
    const discard = cost.instanceId === opening.hand[1].card.instanceId ? '初手の魔法・罠' : 'メセナ';
    activate(activateEffect(history.state, source, effect, `declare-${id}`, clauses),
      [activationEntry, resultEntry], resultEntry, `学都②の発動時に${discard}を捨て、《${name}》を宣言しました。`);
    const limit = getEffect(academy, effect.effectKey).clauses.find(c => c.key === 'summon-limit')!;
    if (limit.capability !== 'supported' || limit.action.kind !== 'restrict') throw new Error('Expected summon limit');
    resolve(resultEntry, `宣言した《${name}》を手札に加えました。`, [
      selectCard('check-academy-source', 'resolution', 'check-academy-source-card', source),
      ...searchAndReveal(card(id), true), resolution('summon-limit', { kind: 'applyRestriction', restriction: {
        source: { instanceId: source.instanceId, location: source.location }, definition: limit.action.restriction,
        startsAt: `node:resolve-link:declare-${id}`, id: `lock-${id}`, player: 'self' } }),
      resolution('shuffle-after-search', shuffle)]);
    close(resultEntry);
  }

  history.commit({ id: 'node:normal-medius', memo: memo(2), summary: '無垢なる者 メディウスを通常召喚しました。',
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:normal-medius' } },
    clauses: [clause('normal-summon', 'procedure', summon(card(medius), monster(card(medius)), 'normal'))] });
  activate(activateEffect(history.state, card(medius), reference(medius, 'on-summon'), 'medius'), [3], 47);
  const recruit = card(beast);
  const selected = selectCard('select', 'resolution', 'monster', recruit);
  resolve(4, 'アルトメギアの獄神獣を特殊召喚しました。', [
    { ...selected, choices: [...selected.choices, option('destination', 'summon')] },
    skip('add'), skip('reveal-added-monster'), resolution('summon', summon(recruit, monster(recruit, 1), 'special')),
    installBeast(recruit, 1, 'node:resolve-link:medius', 'resolution'),
    skip('shuffle-after-add'), resolution('shuffle-after-summon', shuffle)]);
  close(4);

  activate(activateEffect(history.state, card(beast), reference(beast, 'fusion-summon'), 'fusion'), [9], 48);
  const pair = [card(beast), card(medius)];
  resolve(10, '獄神獣とメディウスを素材にディアクトロスを融合召喚しました。', [
    { ...resolution('verify-materials'), choices: [option('recipe', 'artmage-pair')] },
    { ...resolution('verify-fusion-materials'), effect: reference(diactorus, 'fusion-materials') },
    { ...resolution('artmage-pair', summon(card(diactorus), monster(card(diactorus)), 'fusion',
      pair.map(({ instanceId, location }) => ({ card: { instanceId, location }, to: graveyard })))),
      choices: [{ kind: 'cards', choiceKey: 'artmage-pair-materials', cards: pair.map(c => c.instanceId) }] },
    skip('nerva-trio'), skip('other-materials')], {
    evidenceNote: '獄神獣自身を含むこの 2 体が、ディアクトロスの指定素材に合うことを確認しました。',
    evidenceIds: ['card-21423', 'supplement-21423', 'card-21443'],
  });
  close(10, null);

  activate(activateEffect(history.state, card(beast), reference(beast, 'search-spell-trap'), 'beast-search'), [11], 107);
  resolve(12, '獄神獣③で学都を手札に加えました。', [
    selectCard('check-graveyard-names', 'resolution', 'spell-trap', card(academy)),
    ...searchAndReveal(card(academy), false), resolution('shuffle-after-search', shuffle)], {
    evidenceNote: '自分の墓地に「神芸学都アルトメギア」がないことを確認しました。',
    evidenceIds: ['card-21423', 'supplement-21423', 'card-21465'],
  });
  close(12, 108);
  activate(activateSpellTrap(history.state, card(academy), reference(academy, 'activate-field-spell'), 'academy', field), [13]);
  resolve(13, '学都がフィールドゾーンに残りました。', []);
  close(13);
  declareAndSearch(graflare, { instanceId: opening.hand[1].card.instanceId, location: hand }, 14, 17);

  activate(activateEffect(history.state, card(graflare), reference(graflare, 'summon-and-set', setRevision), 'set-spell'), [20]);
  const set = selectCard('select-set-zone', 'resolution', 'set-card', card(burnish));
  resolve(21, 'グラフレアを特殊召喚し、デッキのバーニッシュを相手に見せてからセットしました。', [
    resolution('summon', summon(card(graflare), monster(card(graflare), 1), 'special')),
    { ...set, choices: [...set.choices, option('set-zone', 'spell-trap')] },
    resolution('reveal-before-set', { kind: 'reveal', toPlayer: 'opponent',
      card: { instanceId: card(burnish).instanceId, location: card(burnish).location } }), skip('set-field'),
    resolution('set-spell-trap', move(card(burnish), setSlot, 'place', 'effect')),
    skip('shuffle-after-set-field'), resolution('shuffle-after-set-spell-trap', shuffle)], {
    evidenceNote: 'バーニッシュは通常魔法なので、空いている魔法＆罠ゾーンを選びました。',
    evidenceIds: ['card-21421', 'supplement-21421', 'card-21469'],
  });
  close(21);
  activate(activateSpellTrap(history.state, card(burnish), reference(burnish, 'place-or-search'), 'burnish',
    { ...setSlot, face: 'up' }), [27], 28);
  resolve(28, 'バーニッシュでメセナを手札に加えました。', [
    { ...resolution('select-result'), choices: [option('result', 'search')] },
    selectCard('check-academy', 'resolution', 'academy', card(academy)),
    skip('check-absence-place-from-deck'), skip('check-absence-place-from-graveyard'),
    skip('place-from-deck'), skip('place-from-graveyard'), ...searchAndReveal(card(maecenas), true),
    skip('shuffle-after-place-from-deck'), resolution('shuffle-after-search', shuffle)]);
  close(28);
  declareAndSearch(litera, card(maecenas), 29, 30);
  activate(activateEffect(history.state, card(litera), reference(litera, 'summon-and-recover'), 'litera'), [32]);
  resolve(33, 'リテラを特殊召喚し、墓地のメセナを手札に戻しました。', [
    resolution('summon', summon(card(litera), monster(card(litera), 2), 'special')),
    resolution('recover', move(card(maecenas), hand, 'addToHand', 'effect'))]);
  close(33);
  declareAndSearch(fineMelt, card(maecenas), 36, 37);
  activate(activateEffect(history.state, card(fineMelt), reference(fineMelt, 'summon-and-draw'), 'fine-melt'), [38]);
  const candidates = history.state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  resolve(38, 'ファインメルトを特殊召喚し、カードを 1 枚引きました。', [
    resolution('summon', summon(card(fineMelt), monster(card(fineMelt), 3), 'special')),
    resolution('draw', { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:draw', candidates }] })]);
  close(39, null);

  const baseline: Branch = { id: 'branch:medius-baseline', revision: '1', tip: 'node:close-chain:fine-melt',
    openingId: opening.id, context: deck.context, fork: null, memo: memo(39), criticalWindows: [],
    goal: { description: 'ディアクトロス、グラフレア、リテラ、ファインメルトと学都を場にそろえます。',
      deadline: '先攻ターン中', result: 'reached' },
    notes: { unresolved, interruptionDetails: ['場のモンスターは 4 種族で、ディアクトロス②とファインメルト③の「種族が３種類以上」という条件を満たしています。'] } };
  const entries = { decks: [deck], openings: [opening], nodes, evidence };
  const archive = valueOf(createRouteArchive(baseline, entries));
  const reopened = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  const replayed = valueOf(replayBranch(reopened, baseline, catalog));
  nodes.at(-1)!.historical.landing = projectLanding(replayed, archive.index.baseline, catalog);
  return valueOf(createRouteArchive(baseline, entries));
}
