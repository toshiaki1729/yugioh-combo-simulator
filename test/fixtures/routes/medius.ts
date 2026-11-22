import type {
  ActiveRestriction, Branch, ChainLink, ClauseOutcome, EffectReference, HistoryNode, Landing,
  NodeId, RecordedOperation, ResponseWindow, UsageSubject,
} from '../../../src/core';
import { context, mediusEvidence } from './evidence';
import {
  assembleArchive, createLanding, createMonsterPlacement, createNamedCard, createSetup,
  locateCard, projectCard, recordAppliedClause,
  recordNode, recordUse,
} from './records';

const medius = createNamedCard('instance:medius', 21419);
const beast = createNamedCard('instance:beast', 21423);
const ash = createNamedCard('instance:ash', 12950, 'opponent');
const ogre = createNamedCard('instance:ogre', 11708, 'opponent');
const { deck, opening } = createSetup('medius', medius, [beast], [], {
  main: [
    { konamiId: 21419, copies: 1, certainty: 'minimum' },
    { konamiId: 21423, copies: 1, certainty: 'minimum' },
    { attributes: { kinds: ['spell', 'trap'] }, copies: 1, certainty: 'minimum' },
    { attributes: {}, copies: 37, certainty: 'exact' },
  ],
  extra: [], side: [],
});

const chainId = 'chain:medius';
const sourceZone = createMonsterPlacement('occurrence:medius', 0);
const hand = { zone: 'hand', player: 'opponent' } as const;
const graveyard = { zone: 'graveyard', player: 'opponent' } as const;
const afterSummon = { kind: 'afterProcedure', id: 'window:normal' } as const;
const firstEffect: EffectReference = {
  konamiId: 21419, effectKey: 'on-summon', revision: '1', printedLabel: '①', domain: 'monster',
};
const firstLink: ChainLink = {
  id: 'link:medius', committedAt: 'node:medius', number: 1, chainId, actor: 'self',
  source: locateCard(medius.instanceId, sourceZone), effect: firstEffect,
};
const firstWindow = { kind: 'link', id: 'window:medius', chainId, linkId: firstLink.id } as const;
const firstUse = {
  player: 'self', scope: 'cardName', konamiId: 21419, policyKey: 'on-summon',
} as const;
const mediusSources = ['card-21419', 'supplement-21419', 'medius-md'];

const summon = recordNode({
  id: 'node:normal', parentId: null, lifecycle: { kind: 'procedure', opens: afterSummon },
  summary: '無垢なる者 メディウスを通常召喚しました。', evidenceIds: mediusSources,
  clauses: [recordAppliedClause('normal-summon', 'procedure', [{
    kind: 'summon', method: 'normal', card: locateCard(medius.instanceId, { zone: 'hand', player: 'self' }),
    to: sourceZone, materials: [],
  }])],
});
const activation = recordNode({
  id: 'node:medius', parentId: summon.executable.id,
  lifecycle: { kind: 'activate', respondsTo: afterSummon, link: firstLink, opens: firstWindow },
  usageTransitions: recordUse(firstUse, firstEffect, firstLink.id),
  summary: 'メディウスの①の効果を発動しました。', evidenceIds: mediusSources,
  definitions: [firstEffect],
});

function recordPass(path: string, parentId: NodeId, window: ResponseWindow, sources: string[]) {
  return recordNode({
    id: `node:${path}-pass`, parentId, actor: path === 'pass' ? 'self' : 'opponent',
    lifecycle: { kind: 'pass', window }, summary: '両者が応答を終えました。', evidenceIds: sources,
  });
}

function recordResponse(path: 'ash' | 'ogre') {
  const isAsh = path === 'ash';
  const card = isAsh ? ash : ogre;
  const konamiId = isAsh ? 12950 : 11708;
  const name = isAsh ? '灰流うらら' : '幽鬼うさぎ';
  const sources = [...mediusSources, `card-${konamiId}`, `supplement-${konamiId}`];
  const effect: EffectReference = {
    konamiId, effectKey: 'quick-response', revision: '1', printedLabel: '①', domain: 'monster',
  };
  const link: ChainLink = {
    id: `link:${path}`, committedAt: `node:${path}-activate`, number: 2,
    chainId, actor: 'opponent', source: locateCard(card.instanceId, hand), effect,
  };
  const window = { kind: 'link', chainId, linkId: link.id, id: `window:${path}` } as const;
  const subject: UsageSubject = {
    player: 'opponent', scope: 'cardName', konamiId, policyKey: 'quick-response',
  };
  const commit = recordNode({
    id: link.committedAt, parentId: activation.executable.id, actor: 'opponent', definitions: [effect],
    lifecycle: { kind: 'activate', respondsTo: firstWindow, link, opens: window },
    premises: [{ kind: 'introduce', cards: [{ ...card, location: hand }], assumptions: [], evidenceIds: [] }],
    clauses: [
      recordAppliedClause('hand-cost', 'activation', [{
        kind: 'move', card: link.source, to: graveyard, reason: isAsh ? 'discard' : 'send', cause: 'cost',
      }]),
    ],
    usageTransitions: recordUse(subject, effect, link.id),
    summary: `${name}の効果を発動しました。`, evidenceIds: sources,
  });
  const pass = recordPass(path, commit.executable.id, window, sources);
  const operation: RecordedOperation = isAsh ? { kind: 'negateEffect', linkId: firstLink.id } : {
    kind: 'move', card: firstLink.source, to: { zone: 'graveyard', player: 'self' },
    reason: 'destroy', cause: 'effect',
  };
  const resolve = recordNode({
    id: `node:${path}-resolve-response`, parentId: pass.executable.id, actor: 'opponent',
    lifecycle: { kind: 'resolve', chainId, linkId: link.id },
    clauses: [recordAppliedClause('response', 'resolution', [operation])],
    summary: isAsh ? 'メディウスの①の効果を無効にしました。' : 'メディウスを破壊しました。',
    evidenceIds: sources, definitions: [effect],
  });
  return {
    nodes: [commit, pass, resolve], sources, card: projectCard(card, graveyard, name),
    usage: { subject, turn: 1, reservations: [], consumed: 1 },
  };
}

function recordRecruit(path: 'ogre' | 'pass', nodeId: NodeId) {
  const destination = createMonsterPlacement(`occurrence:${path}-beast`, 1);
  const effect: EffectReference = {
    konamiId: 21423, effectKey: 'fusion-only-from-extra', revision: '1', printedLabel: '①', domain: 'monster',
  };
  const restriction: ActiveRestriction = {
    id: `${path}-extra-deck`, player: 'self', startsAt: nodeId,
    source: locateCard(beast.instanceId, destination),
    definition: {
      key: effect.effectKey, action: 'summon', methods: ['special'], starts: 'fieldEntry', duration: 'whileFaceUp',
      forbidden: { side: 'actor', zones: ['extra'] },
      exceptAny: [{ side: 'actor', zones: ['extra'], attributes: { monsterTypes: ['fusion'] } }],
    },
  };
  const summon = recordAppliedClause('select-and-place', 'resolution', [{
    kind: 'summon', method: 'special', card: locateCard(beast.instanceId, { zone: 'deck', player: 'self' }),
    to: destination, materials: [],
  }], [
    { kind: 'cards', choiceKey: 'monster', cards: [beast.instanceId] },
    { kind: 'option', choiceKey: 'destination', optionKey: 'summon' },
  ]);
  const continuous = recordAppliedClause('limit-extra-summons', 'resolution', [{ kind: 'applyRestriction', restriction }]);
  return {
    clauses: [summon, { ...continuous, effect }], effect, restriction,
    card: projectCard(beast, destination, 'アルトメギアの獄神獣'),
  };
}

function recordContinuation(path: 'pass' | 'ash' | 'ogre'): { nodes: HistoryNode[]; branch: Branch } {
  const response = path === 'pass' ? undefined : recordResponse(path);
  const nodes = response?.nodes ?? [recordPass(path, activation.executable.id, firstWindow, mediusSources)];
  const resolveId: NodeId = `node:${path}-resolve-medius`;
  const recruit = path === 'ash' ? undefined : recordRecruit(path, resolveId);
  const skipped: ClauseOutcome = {
    clauseKey: 'select-and-place', phase: 'resolution', status: 'skipped',
    code: 'link-effect-negated', reason: '灰流うららの効果で無効になりました。', choices: [], operations: [],
  };
  const sources = [...(response?.sources ?? mediusSources)];
  if (recruit) sources.push('card-21423');
  const resolve = recordNode({
    id: resolveId, parentId: nodes.at(-1)!.executable.id,
    lifecycle: { kind: 'resolve', chainId, linkId: firstLink.id }, clauses: recruit?.clauses ?? [skipped],
    definitions: recruit ? [firstEffect, recruit.effect] : [firstEffect], evidenceIds: sources,
    summary: recruit ? 'アルトメギアの獄神獣を特殊召喚しました。' : 'モンスターを特殊召喚しませんでした。',
  });
  const finalZone = path === 'ogre' ? { zone: 'graveyard', player: 'self' } as const : sourceZone;
  const cards = [projectCard(medius, finalZone, '無垢なる者 メディウス')];
  const usages: Landing['usages'][number][] = [{ subject: firstUse, turn: 1, reservations: [], consumed: 1 }];
  if (response) {
    cards.push(response.card);
    usages.push(response.usage);
  }
  if (recruit) cards.push(recruit.card);
  const tip: NodeId = `node:${path}-close`;
  const close = recordNode({
    id: tip, parentId: resolveId, summary: 'チェーンの処理が終わりました。', evidenceIds: sources,
    landing: { ...createLanding(opening, cards, usages), restrictions: recruit ? [recruit.restriction] : [] },
    lifecycle: { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId, id: `window:${path}-next` } },
  });
  return {
    nodes: [...nodes, resolve, close],
    branch: {
      id: `branch:${path}`, openingId: opening.id, context, tip, revision: '1',
      fork: { kind: 'window', nodeId: activation.executable.id, windowId: firstWindow.id },
      goal: { description: 'アルトメギアの獄神獣を特殊召喚します。', result: recruit ? 'reached' : 'unreached' },
      criticalWindows: [], memo: [],
    },
  };
}

const pass = recordContinuation('pass');
const ashResponse = recordContinuation('ash');
const ogreResponse = recordContinuation('ogre');

export const mediusArchive = assembleArchive(deck, opening,
  [summon, activation, ...pass.nodes, ...ashResponse.nodes, ...ogreResponse.nodes],
  [pass.branch, ashResponse.branch, ogreResponse.branch], mediusEvidence);
