import type { ChainLink, EffectReference, ProcessingMode, ResponseWindow, UsageSubject } from '../../../src/core';
import { context, unconfirmed, zoodiacEvidence } from './evidence';
import {
  assembleArchive, createLanding, createMonsterPlacement, createNamedCard, createSetup,
  locateCard, projectCard, recordAppliedClause,
  recordNode, recordUse,
} from './records';

const ratA = createNamedCard('instance:rat-a', 12749);
const ratB = createNamedCard('instance:rat-b', 12749);
const ratC = createNamedCard('instance:rat-c', 12749);
const wildbow = createNamedCard('instance:wildbow', 12789);
const broadbull = createNamedCard('instance:broadbull', 12786);
const { deck, opening } = createSetup('zoodiac', ratA, [ratB, ratC], [wildbow, broadbull], {
  main: [
    { konamiId: 12749, copies: 3, certainty: 'exact' },
    { attributes: { kinds: ['spell', 'trap'] }, copies: 1, certainty: 'minimum' },
    { attributes: {}, copies: 36, certainty: 'exact' },
  ],
  extra: [
    { konamiId: 12789, copies: 1, certainty: 'minimum' },
    { konamiId: 12786, copies: 1, certainty: 'exact' },
  ], side: [],
});

const ratZone = createMonsterPlacement('occurrence:rat-a', 0);
const wildbowZone = createMonsterPlacement('occurrence:wildbow', 0);
const host = { instanceId: wildbow.instanceId, occurrenceId: wildbowZone.occurrenceId };
const material = locateCard(ratA.instanceId, { zone: 'material', host });
const graveyard = { zone: 'graveyard', player: 'self' } as const;
const sources = ['card-12749', 'card-12789', 'qa-20082', 'zoodiac-md'];

const normal = recordNode({
  id: 'node:rat-normal', parentId: null,
  lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:rat-normal' } },
  clauses: [recordAppliedClause('normal-summon', 'procedure', [{
    kind: 'summon', card: locateCard(ratA.instanceId, { zone: 'hand', player: 'self' }), method: 'normal',
    to: ratZone, materials: [],
  }])],
  summary: '十二獣モルモラットを通常召喚しました。', evidenceIds: ['card-12749', 'zoodiac-md'],
});
const passNormal = recordNode({
  id: 'node:pass-rat', parentId: normal.executable.id, actor: 'opponent',
  lifecycle: { kind: 'pass', window: { kind: 'afterProcedure', id: 'window:rat-normal' } },
  summary: '召喚時の効果を発動せず、両者が応答を終えました。', evidenceIds: sources,
});
const overlay: EffectReference = {
  konamiId: 12789, effectKey: 'overlay-procedure', revision: '1', printedLabel: null, domain: 'procedure',
};
const overlayUsage: UsageSubject = {
  scope: 'cardName', player: 'self', konamiId: 12789, policyKey: 'overlay-procedure',
};
const xyz = recordNode({
  id: 'node:wildbow', parentId: passNormal.executable.id,
  lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:wildbow' } },
  clauses: [recordAppliedClause('xyz-summon', 'procedure', [{
    kind: 'summon', card: locateCard(wildbow.instanceId, { zone: 'extra', player: 'self', face: 'down' }),
    method: 'xyz', to: wildbowZone, materials: [{ card: locateCard(ratA.instanceId, ratZone), to: material.location }],
  }])],
  usageTransitions: [{
    kind: 'usage', subject: overlayUsage, effect: overlay, transition: 'consume',
    commitment: { procedureNodeId: 'node:wildbow' },
  }],
  definitions: [overlay],
  summary: 'モルモラットに十二獣ワイルドボウを重ねてエクシーズ召喚しました。', evidenceIds: sources,
});
const passSummon = recordNode({
  id: 'node:pass-wildbow', parentId: xyz.executable.id, actor: 'opponent',
  lifecycle: { kind: 'pass', window: { kind: 'afterProcedure', id: 'window:wildbow' } },
  summary: '両者が応答を終えました。', evidenceIds: sources,
});

const effect: EffectReference = {
  konamiId: 12749, effectKey: 'granted-summon', revision: '1', printedLabel: null, domain: 'granted',
};
const chainId = 'chain:granted';
const link: ChainLink = {
  id: 'link:granted', committedAt: 'node:granted', number: 1, chainId, actor: 'self',
  source: locateCard(wildbow.instanceId, wildbowZone),
  grantSource: material, effect,
};
const window: ResponseWindow = { id: 'window:granted', kind: 'link', chainId, linkId: link.id };
const usage: UsageSubject = {
  scope: 'occurrence', occurrence: host, player: 'self', policyKey: 'granted-summon',
};
const manual: ProcessingMode = {
  mode: 'manual', committedAt: 'node:granted', playerChoice: '素材のモルモラットを取り除きます。',
  evidenceNote: '効果を与えた素材を取り除いても、発動した効果は処理します。',
  evidenceIds: sources, remainingUnknowns: [unconfirmed],
};
const commit = recordNode({
  id: manual.committedAt, parentId: passSummon.executable.id, processing: manual,
  lifecycle: { kind: 'activate', link, opens: window }, definitions: [effect],
  clauses: [
    recordAppliedClause('detach-cost', 'activation', [{ kind: 'detach', host, material: ratA.instanceId, to: graveyard }],
      [{ kind: 'cards', choiceKey: 'material', cards: [ratA.instanceId] }]),
  ],
  usageTransitions: recordUse(usage, effect, link.id),
  summary: 'ワイルドボウが素材から得た効果を発動しました。', evidenceIds: sources,
});
const pass = recordNode({
  id: 'node:granted-pass', parentId: commit.executable.id, actor: 'self',
  lifecycle: { kind: 'pass', window }, summary: '両者が応答を終えました。', evidenceIds: sources,
});
const secondRatZone = createMonsterPlacement('occurrence:rat-b', 1);
const resolve = recordNode({
  id: 'node:granted-resolve', parentId: pass.executable.id, processing: manual, definitions: [effect],
  lifecycle: { kind: 'resolve', chainId, linkId: link.id },
  clauses: [{ ...recordAppliedClause('summon-copy', 'resolution', [{
    kind: 'summon', card: locateCard(ratB.instanceId, { zone: 'deck', player: 'self' }), method: 'special',
    to: secondRatZone, materials: [],
  }], [{ kind: 'cards', choiceKey: 'copy', cards: [ratB.instanceId] }]), reason: manual.evidenceNote }],
  summary: 'デッキから別の十二獣モルモラットを特殊召喚しました。', evidenceIds: sources,
});
const close = recordNode({
  id: 'node:granted-close', parentId: resolve.executable.id,
  lifecycle: { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId, id: 'window:granted-next' } },
  summary: 'チェーンの処理が終わりました。', evidenceIds: sources,
  landing: createLanding(opening, [
    projectCard(wildbow, wildbowZone, '十二獣ワイルドボウ'),
    projectCard(ratA, graveyard, '十二獣モルモラット'),
    projectCard(ratB, secondRatZone, '十二獣モルモラット'),
  ], [
    { subject: overlayUsage, turn: 1, consumed: 1, reservations: [] },
    { subject: usage, turn: 1, consumed: 1, reservations: [] },
  ], [manual.committedAt]),
});

export const zoodiacArchive = assembleArchive(deck, opening,
  [normal, passNormal, xyz, passSummon, commit, pass, resolve, close], [{
    id: 'branch:granted', revision: '1', tip: close.executable.id, fork: null,
    openingId: opening.id, context, criticalWindows: [], memo: [],
  }], zoodiacEvidence);
