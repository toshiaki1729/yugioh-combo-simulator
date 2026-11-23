import {
  createRouteArchive, forkBranch, projectLanding, readArchive, replayBranch,
  type Branch, type BranchPremise, type ClauseOutcome, type EffectReference, type Evidence, type GameState, type LocatedCard,
} from '../../../src/core';
import { activateEffect, activateSpellTrap, catalog, getEffect, reference, selectCard, skip } from '../../core/helpers/artmageScene';
import { valueOf } from '../../core/helpers/branchRoute';
import { createFixtureHistory } from '../../core/helpers/fixtureHistory';
import { clause } from '../../core/helpers/historyNodes';
import { faceUpExtra, graveyard, monster, move, summon } from '../../core/helpers/reducerBoards';
import { medius, mediusWindow, memo, scenario } from './artmageScenario';
import { unconfirmed } from './evidence';
import { buildMediusBaselineRoute } from './mediusBaseline';
import { createNamedCard } from './records';

const ash = 12950, impermanence = 13631, ogre = 11708, nervedo = 22520, maiden = 22138;
const opponentHand = { zone: 'hand', player: 'opponent' } as const;
const opponentGraveyard = { zone: 'graveyard', player: 'opponent' } as const;
const trapZone = { zone: 'spellTrap', player: 'opponent', controller: 'opponent', slot: 0,
  face: 'up', position: 'spellTrap', occurrenceId: 'occurrence:impermanence' } as const;
const responses = [
  { name: 'ash', id: ash, premise: '相手は《灰流うらら》を持ち、デッキから手札に加えるか特殊召喚するメディウスの①に直接チェーンします。' },
  { name: 'impermanence', id: impermanence, premise: '相手の場は空で、手札から《無限泡影》を発動し、効果が有効な表側表示のメディウスを対象にします。' },
  { name: 'ogre', id: ogre, premise: '相手は《幽鬼うさぎ》を持ち、場のメディウスが発動した①に直接チェーンします。' },
] as const;
const negatedStop = 'メディウスの①でモンスターを特殊召喚できないため、この手順を止めました。他の応手は未確認です。';
const ogreStop = 'メモ 192 の特殊召喚で記録を止めました。メモ 193 は「省略」です。';
const qa: Evidence = { id: 'qa-19925', kind: 'officialQa', context: { format: 'OCG' },
  url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=19925&request_locale=ja',
  capturedOn: '2026-11-23', premises: [], derivedFrom: [], isUnconfirmed: false };

type History = ReturnType<typeof createFixtureHistory>;
function findCard(state: GameState, id: number) {
  return state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === id)!;
}

function recordRecruit(history: History) {
  const recruit = findCard(history.state, nervedo);
  const select = selectCard('select', 'resolution', 'monster', recruit);
  history.commit({ id: 'node:recruit-after-ogre', memo: memo(191), summary: 'メディウスの①でデッキからネルヴェドを特殊召喚しました。',
    definitions: [reference(medius, 'on-summon')],
    lifecycle: { kind: 'resolve', chainId: 'chain:medius', linkId: 'link:medius' }, clauses: [
      { ...select, choices: [...select.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'summon' }] },
      skip('add'), skip('reveal-added-monster'), clause('summon', 'resolution', summon(recruit, monster(recruit), 'special')),
      skip('shuffle-after-add'), clause('shuffle-after-summon', 'resolution', { kind: 'shuffle', player: 'self', outcome: 'unknown' }),
    ] });
}

function recordMaiden(history: History, discard: LocatedCard) {
  const tribute = findCard(history.state, nervedo), target = findCard(history.state, maiden);
  const ref = reference(maiden, 'discard-and-release');
  const verify = selectCard('verify-tribute', 'procedure', 'tribute', tribute);
  const id = 'node:non-finito';
  const summary = '初手の魔法・罠を捨て、場のネルヴェドをリリースしてノンフィニートを特殊召喚しました。';
  history.commit({ id, memo: memo(192), summary, definitions: [ref],
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:non-finito' } },
    usageTransitions: [{ kind: 'usage', transition: 'consume', effect: ref, commitment: { procedureNodeId: id },
      subject: { scope: 'cardName', konamiId: maiden, player: 'self', policyKey: 'summon-once' } }],
    clauses: [clause('verify-summon-limit', 'procedure'), clause('discard', 'procedure', move(discard, graveyard, 'discard', 'cost')),
      { ...verify, choices: [...verify.choices, { kind: 'option', choiceKey: 'tribute-destination', optionKey: 'extra' }] },
      skip('release-to-graveyard', 'procedure'), clause('release-to-extra', 'procedure', move(tribute, faceUpExtra, 'release', 'cost')),
      clause('special-summon', 'procedure', summon(target, monster(target), 'special'))],
  }, { playerChoice: summary, evidenceNote: 'ネルヴェドはレベル 10 の「アルトメギア」モンスターです。このターン、ノンフィニートの特殊召喚は初めてです。',
    evidenceIds: ['card-22520', 'supplement-22520', 'card-22138', 'supplement-22138', 'qa-24243'], remainingUnknowns: [] });
}

function recordHandTrap(history: History, { name, id, premise }: typeof responses[number],
  effect: EffectReference, evidenceId: string) {
  const source = { ...createNamedCard(`instance:${name}`, id, 'opponent'), location: opponentHand };
  const target = findCard(history.state, medius);
  if (target.location.zone !== 'monster') throw new Error('Expected Medius in monster zone');
  const premises: BranchPremise[] = [{ kind: 'introduce', cards: [source], assumptions: [premise],
    requiredConditions: [...getEffect(id, effect.effectKey).conditions, ...(id === impermanence ? [{ kind: 'absent',
      selector: { side: 'actor', zones: ['monster', 'extraMonster', 'spellTrap', 'fieldSpell'] } } as const] : [])],
    evidenceIds: [evidenceId] }];
  const activation = id === impermanence
    ? activateSpellTrap(history.state, source, effect, name, trapZone, 'opponent', target)
    : activateEffect(history.state, source, effect, name, [clause('hand-cost', 'activation',
      move(source, opponentGraveyard, id === ash ? 'discard' : 'send', 'cost'))], 'opponent');
  const entry = id === ogre ? 8 : 3;
  history.commit({ ...activation, definitions: [effect], premises, memo: memo(entry), summary: premise });
  history.pass(name, memo(entry));
  let clauses: ClauseOutcome[], summary: string;
  if (id === ash) {
    clauses = [clause('identify-response-link', 'resolution'), clause('response', 'resolution', { kind: 'negateEffect', linkId: 'link:medius' })];
    summary = '灰流うららでチェーン 1 のメディウスの効果を無効にしました。';
  } else if (id === impermanence) {
    clauses = [clause('negate', 'resolution', { kind: 'negateInstance', duration: 'endOfTurn',
      occurrence: { instanceId: target.instanceId, occurrenceId: target.location.occurrenceId },
      resetsWhenFaceDown: true, negatesPendingAfterDeparture: true }), skip('negate-column')];
    summary = '無限泡影で表側表示のメディウスの効果をターン終了時まで無効にしました。';
  } else {
    const selected = selectCard('identify-source', 'resolution', 'activated-card', target);
    clauses = [{ ...selected, choices: [...selected.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'graveyard' }] },
      clause('response', 'resolution', move(target, graveyard, 'destroy', 'effect')), skip('destroy-to-extra')];
    summary = '幽鬼うさぎでメディウスを破壊し、墓地へ送りました。';
  }
  history.resolve(name, clauses, summary, memo(entry));
  return summary;
}

export function buildMediusBranches() {
  const saved = buildMediusBaselineRoute();
  const [baseline] = saved.branches;
  const [opening] = saved.openings;
  const read = (archive: typeof saved) => valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  const original = read(saved);
  const nodes = [...saved.nodes];
  const evidence = [...saved.evidence, qa];
  const alternatives: Branch[] = [];
  for (const response of responses) {
    const { name, id, premise } = response;
    const fork = valueOf(forkBranch(original, baseline, { id: `branch:medius-${name}`, revision: '1' }, mediusWindow, catalog));
    const effect = reference(id, id === impermanence ? 'negate-monster' : 'quick-response');
    const definition = getEffect(id, effect.effectKey);
    const application: Evidence = { ...scenario, id: `medius-response-${name}`, premises: [premise, unconfirmed],
      derivedFrom: [scenario.id, ...definition.evidenceIds, ...(id === ogre ? ['qa-19925', 'qa-24243'] : [])] };
    evidence.push(...catalog.evidence.filter(row => application.derivedFrom.includes(row.id)
      && !evidence.some(entry => entry.id === row.id)));
    evidence.push(application);
    const history = createFixtureHistory(fork.state, catalog, nodes, application.id);
    const summary = recordHandTrap(history, response, effect, application.id);
    if (id === ogre) recordRecruit(history);
    else {
      const code = id === ash ? 'link-effect-negated' : 'instance-effects-negated';
      const skipped = getEffect(medius, 'on-summon').clauses.filter(row => row.phase === 'resolution')
        .map(({ key }) => ({ ...skip(key), code, reason: summary }));
      history.resolve(`medius-after-${name}`, skipped, summary, memo(3));
    }
    const closeId = `node:close-after-${name}` as const;
    history.commit({ id: closeId, summary: 'チェーンの処理が終わりました。', memo: memo(id === ogre ? 191 : 3),
      lifecycle: { kind: 'closeChain', chainId: 'chain:medius',
        opens: { kind: 'afterChain', chainId: 'chain:medius', id: `window:after-${name}` } },
      clauses: id === impermanence ? [clause('cleanup', 'chainClose',
        move(findCard(history.state, impermanence), opponentGraveyard, 'send', 'rule'))] : [] });
    if (id === ogre) {
      history.pass('after-ogre', memo(191));
      recordMaiden(history, history.state.cards.find(card => card.instanceId === opening.hand[1].card.instanceId)!);
    }
    alternatives.push({ ...fork.branch, tip: history.state.history!.at(-1)!.nodeId,
      goal: { ...baseline.goal!, result: 'unreached' }, memo: id === ogre
        ? [...memo(3, 8, 191, 192), { ...memo(193)[0], status: 'unexplored' }] : memo(3),
      notes: { unresolved: [unconfirmed, 'この着地点に残る妨害は未確認です。'], interruptionDetails: [],
        stopReason: id === ogre ? ogreStop : negatedStop } });
  }
  const entries = { decks: saved.decks, openings: saved.openings, nodes, evidence };
  const archived = read(valueOf(createRouteArchive(baseline, entries, alternatives)));
  for (const branch of alternatives) {
    const route = valueOf(replayBranch(archived, branch, catalog));
    nodes.find(node => node.executable.id === branch.tip)!.historical.landing = projectLanding(route, saved.index.baseline, catalog);
  }
  return valueOf(createRouteArchive(baseline, entries, alternatives));
}
