import {
  createRouteArchive, forkBranch, projectLanding, readArchive, replayBranch, startOpening,
  type Branch, type ClauseOutcome, type FieldOccurrence, type HistoryNode, type LocatedCard,
  type RecordedChoice, type RouteArchive,
} from '../../../src/core';
import { valueOf } from '../../core/helpers/branchRoute';
import { createFixtureHistory } from '../../core/helpers/fixtureHistory';
import { graveyard, hand, move, summon } from '../../core/helpers/reducerBoards';
import { unconfirmed } from './evidence';
import { createMonsterPlacement, createNamedCard, locateCard, recordAppliedClause as applied } from './records';
import { broadbull, catalog, deck, effects, evidence, goal, ogre, ogrePremise, ram, rat, revisedDeck, suen, wildbow } from './zoodiacScenario';

function select(choiceKey: string, card: LocatedCard): RecordedChoice {
  return { kind: 'cards', choiceKey, cards: [card.instanceId] };
}

function skip(clauseKey: string, reason: string): ClauseOutcome {
  return { clauseKey, phase: 'resolution', status: 'skipped', code: 'other-option-selected', reason,
    choices: [], operations: [] };
}

function shuffle() {
  return applied('shuffle', 'resolution', [{ kind: 'shuffle', player: 'self', outcome: 'unknown' }]);
}

function overlay(history: ReturnType<typeof createFixtureHistory>, name: 'wildbow' | 'broadbull',
  card: LocatedCard, material: LocatedCard, slot: number, summary: string) {
  const to = createMonsterPlacement(`occurrence:${name}`, slot);
  const host: FieldOccurrence = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
  const attached = locateCard(material.instanceId, { zone: 'material', host });
  const effect = effects[name];
  const id = `node:${name}` as const;
  history.commit({ id, summary, definitions: [effect], lifecycle: { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: `window:${name}` } },
    usageTransitions: [{ kind: 'usage', transition: 'consume', effect, commitment: { procedureNodeId: id },
      subject: { scope: 'cardName', player: 'self', policyKey: effect.effectKey, konamiId: effect.konamiId } }],
    clauses: [applied('xyz-summon', 'procedure', [summon(card, to, 'xyz', [{ card: material, to: attached.location }])],
      [select('material', material)])] });
  history.pass(name);
  return { source: locateCard(card.instanceId, to), host, attached };
}

export function buildZoodiacSuenRoute(searchRevision: string = effects.search.revision): RouteArchive {
  const reserved = { card: { kind: 'unregistered' }, use: 'reserved' } as const;
  const { opening, state } = valueOf(startOpening(deck, { method: 'specified', id: 'zoodiac-one-card',
    hand: [{ card: { kind: 'card', konamiId: rat }, use: 'available' },
      ...Array.from({ length: 4 }, () => reserved)] }));
  function findCard(konamiId: number, zone: 'deck' | 'extra') {
    const card = state.cards.find(card => card.location.zone === zone &&
      card.identity.kind === 'known' && card.identity.konamiId === konamiId)!;
    return locateCard(card.instanceId, card.location);
  }
  const ratA = opening.hand[0].card;
  const ratB = findCard(rat, 'deck');
  const ramInDeck = findCard(ram, 'deck');
  const suenInDeck = findCard(suen, 'deck');
  const firstZone = createMonsterPlacement('occurrence:rat-a', 0);
  const secondZone = createMonsterPlacement('occurrence:rat-b', 1);
  const first = locateCard(ratA.instanceId, firstZone);
  const second = locateCard(ratB.instanceId, secondZone);
  const nodes: HistoryNode[] = [];
  const scenarioId = 'zoodiac-glossary-md';
  const main = createFixtureHistory(state, catalog, nodes, scenarioId);
  main.commit({ id: 'node:normal-rat', summary: 'モルモラット A を通常召喚しました。',
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:normal-rat' },
      triggerOrder: [{ source: first, effect: effects.send }] }, definitions: [effects.send],
    clauses: [applied('normal-summon', 'procedure', [summon(locateCard(ratA.instanceId, hand), firstZone, 'normal')])] });
  const fork = main.activate('send', first, effects.send, 'モルモラット A の①を発動しました。');

  function resolveSend(history: typeof main, name: string) {
    history.resolve(name, [applied('send', 'resolution', [move(ramInDeck, graveyard, 'send', 'effect')],
      [select('card', ramInDeck)]), shuffle()], 'デッキから《十二獣ラム》を墓地へ送りました。');
    history.close(name);
    history.pass(`after-${name}`);
  }
  main.pass('send');
  resolveSend(main, 'send');
  const bow = overlay(main, 'wildbow', findCard(wildbow, 'extra'), first, 0,
    'モルモラット A に《十二獣ワイルドボウ》を重ねてエクシーズ召喚しました。');
  main.activate('grant', bow.source, effects.grant, 'ワイルドボウがモルモラット A から得た効果を発動しました。', {
    grantSource: bow.attached, usage: { scope: 'occurrence', player: 'self', occurrence: bow.host, policyKey: effects.grant.effectKey },
    clauses: [applied('verify-material-grant', 'activation', []),
      applied('detach-cost', 'activation', [{ kind: 'detach', material: ratA.instanceId, host: bow.host, to: graveyard }],
      [select('material', bow.attached)])],
    manualNotes: { playerChoice: '素材のモルモラット A を取り除きます。',
      evidenceNote: '効果を与えた素材を取り除いても、発動した効果は処理します。',
      evidenceIds: ['qa-20082'], remainingUnknowns: [unconfirmed] },
  });
  main.pass('grant');
  main.resolve('grant', [
    applied('select-origin', 'resolution', [], [{ kind: 'option', choiceKey: 'origin', optionKey: 'deck' }]),
    applied('summon-from-deck', 'resolution', [summon(ratB, secondZone, 'special')], [select('copy-deck', ratB)]),
    skip('summon-from-hand', 'デッキから特殊召喚する方を選びました。'), shuffle(),
  ], 'デッキからモルモラット B を特殊召喚しました。');
  main.close('grant');
  main.pass('after-grant');
  const bull = overlay(main, 'broadbull', findCard(broadbull, 'extra'), second, 1,
    'モルモラット B に《十二獣ブルホーン》を重ねてエクシーズ召喚しました。');
  const search = { ...effects.search, revision: searchRevision };
  main.activate('search', bull.source, search, 'モルモラット B を取り除き、ブルホーンの②を発動しました。', {
    usage: { scope: 'occurrence', player: 'self', occurrence: bull.host, policyKey: effects.search.effectKey },
    clauses: [applied('detach-cost', 'activation', [{ kind: 'detach', host: bull.host, material: ratB.instanceId, to: graveyard }],
      [select('material', bull.attached)])],
  });
  main.pass('search');
  main.resolve('search', [applied('add', 'resolution', [move(suenInDeck, hand, 'addToHand', 'effect')],
    [select('monster', suenInDeck)]), applied('reveal', 'resolution', [
    { kind: 'reveal', card: locateCard(suenInDeck.instanceId, hand), toPlayer: 'opponent' },
  ]), shuffle()], '《絢嵐たるスエン》を相手に見せて手札に加えました。');
  main.close('search');
  const baseline: Branch = { id: 'branch:suen', revision: '1', context: deck.context, openingId: opening.id,
    tip: 'node:close-search', fork: null, goal, criticalWindows: [fork.windowId], memo: [],
    notes: { interruptionDetails: [], unresolved: [unconfirmed],
      stopReason: 'スエンを手札に加えた時点で記録を止めました。到達目標はまだ達成していません。' } };
  const entries = { decks: [deck, revisedDeck], openings: [opening], nodes, evidence };
  const read = (archive: RouteArchive) => valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  const shared = valueOf(forkBranch(read(valueOf(createRouteArchive(baseline, entries))), baseline,
    { id: 'branch:ogre', revision: '1' }, fork, catalog));
  const sibling = createFixtureHistory(shared.state, catalog, nodes, scenarioId);
  const opponentHand = { zone: 'hand', player: 'opponent' } as const;
  const ghost = { ...createNamedCard('instance:ogre', ogre, 'opponent'), location: opponentHand };
  sibling.activate('ogre', ghost, effects.ogre, 'モルモラット A の①にチェーンして、相手が《幽鬼うさぎ》を発動しました。', {
    actor: 'opponent', premises: [{ kind: 'introduce', cards: [ghost], assumptions: [ogrePremise], evidenceIds: [scenarioId] }],
    usage: { scope: 'cardName', player: 'opponent', policyKey: effects.ogre.effectKey, konamiId: ogre },
    clauses: [applied('hand-cost', 'activation', [move(ghost, { zone: 'graveyard', player: 'opponent' }, 'send', 'cost')])],
  });
  sibling.pass('ogre');
  sibling.resolve('ogre', [
    applied('identify-source', 'resolution', [], [select('activated-card', first),
      { kind: 'option', choiceKey: 'destination', optionKey: 'graveyard' }]),
    applied('response', 'resolution', [move(first, graveyard, 'destroy', 'effect')]),
    skip('destroy-to-extra', 'モルモラット A は墓地へ送ります。'),
  ], '《幽鬼うさぎ》の効果でモルモラット A が破壊されました。');
  resolveSend(sibling, 'send-after-ogre');
  const alternative: Branch = { ...shared.branch, tip: 'node:pass-after-send-after-ogre', goal,
    notes: { interruptionDetails: [], unresolved: [unconfirmed, 'この着地点に残る妨害は未確認です。'],
      stopReason: 'モルモラット A が墓地にあり、ワイルドボウを重ねられません。残りの手札 4 枚は使いません。' } };

  const recorded = read(valueOf(createRouteArchive(baseline, entries, [alternative])));
  for (const branch of [baseline, alternative]) {
    const replayed = valueOf(replayBranch(recorded, branch, catalog));
    const tip = nodes.find(node => node.executable.id === branch.tip)!;
    tip.historical.landing = projectLanding(replayed, baseline, catalog);
  }
  return valueOf(createRouteArchive(baseline, entries, [alternative]));
}
