import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  ChainLink, HistoryNode, InstanceId, LinkId, NodeId, OccurrenceId, RouteArchive, WindowId,
} from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import { findMissingReferences, readPath } from './helpers/instanceReferences';

function getNode(archive: RouteArchive, id: NodeId) {
  const node = archive.nodes.find(entry => entry.executable.id === id);
  if (!node) throw new Error(`Missing fixture node ${id}`);
  return node;
}

function getOperations(node: HistoryNode) {
  return node.executable.clauses.flatMap(outcome => outcome.operations);
}

it('keeps instance, occurrence, node, window and link identifiers distinct', () => {
  expectTypeOf<InstanceId>().not.toMatchTypeOf<OccurrenceId | NodeId | WindowId | LinkId>();
  expectTypeOf<OccurrenceId>().not.toMatchTypeOf<InstanceId | NodeId | WindowId | LinkId>();
  expectTypeOf<NodeId>().not.toMatchTypeOf<InstanceId | OccurrenceId | WindowId | LinkId>();
  expectTypeOf<WindowId>().not.toMatchTypeOf<InstanceId | OccurrenceId | NodeId | LinkId>();
  expectTypeOf<LinkId>().not.toMatchTypeOf<InstanceId | OccurrenceId | NodeId | WindowId>();
});

describe.each([
  ['Medius', mediusArchive], ['Zoodiac', zoodiacArchive],
] as const)('%s excerpt', (_name, archive) => {
  it('resolves every instance reference on its own prefix', () => {
    const visited = archive.branches.flatMap(branch => readPath(archive, branch.tip));
    expect(new Set(visited.map(node => node.executable.id))).toEqual(new Set(archive.index.nodeIds));
    expect(findMissingReferences(archive)).toEqual([]);
  });

  it('preserves every historical view, evidence reference and revision through JSON', () => {
    const saved: RouteArchive = JSON.parse(JSON.stringify(archive));
    expect(saved).toEqual(archive);
    expect(saved.index).toMatchObject({ saveFormatVersion: '1', context: { format: 'MD' } });
    expect(saved.index.decks).toContainEqual(saved.openings[0].deck);
    expect(saved.decks[0]).toMatchObject(saved.openings[0].deck);
    expect(saved.decks[0].context).toEqual(saved.index.context);
    expect(saved.openings[0].registeredDeck).toEqual({
      registration: saved.decks[0].registration, entries: saved.decks[0].entries,
    });
    const evidence = new Map(saved.evidence.map(source => [source.id, source]));
    for (const source of saved.evidence) {
      expect(source.url).toMatch(/^https:\/\/www\.db\.yugioh-card\.com\/yugiohdb\//);
      expect(source).toHaveProperty('capturedOn');
      for (const id of source.derivedFrom) expect(evidence.has(id)).toBe(true);
    }
    for (const { executable, historical } of saved.nodes) {
      expect(historical.nodeId).toBe(executable.id);
      expect(historical.versions).toEqual(executable.versions);
      expect(historical.summary.length).toBeGreaterThan(0);
      expect(historical.judgment.finding.reason.length).toBeGreaterThan(0);
      expect(executable.versions).toMatchObject({ evaluator: 'excerpt-1', rules: 'excerpt-1' });
      for (const ref of executable.versions.definitions) expect(ref.revision).toBe('1');
      if (executable.lifecycle.kind === 'activate') {
        expect(executable.lifecycle.link.committedAt).toBe(executable.id);
        expect(executable.versions.definitions).toContainEqual(executable.lifecycle.link.effect);
      }
      for (const clause of executable.clauses) {
        if (clause.effect) expect(executable.versions.definitions).toContainEqual(clause.effect);
      }
      for (const usage of executable.usageTransitions) {
        expect(executable.versions.definitions).toContainEqual(usage.effect);
      }
      const sources = historical.judgment.evidenceIds.map(id => evidence.get(id));
      expect(sources.every(source => source !== undefined)).toBe(true);
      expect(sources.some(source => source?.context.format === 'MD' && source.isUnconfirmed)).toBe(true);
    }
    for (const branch of saved.branches) {
      expect(branch.context).toEqual(saved.index.context);
      const landing = getNode(saved, branch.tip).historical.landing!;
      const hand = landing.cards.filter(card => card.location.zone === 'hand');
      const openingHand = saved.openings[0].hand.filter(({ card }) => card.identity.kind === 'anonymous');
      expect(hand.map(card => ({ instanceId: card.instanceId, use: card.use })))
        .toEqual(openingHand.map(({ card, use }) => ({ instanceId: card.instanceId, use })));
      expect(hand.map(card => card.displayName)).toEqual(openingHand.map(() => 'カード名不明'));
      const links = new Map<LinkId, ChainLink>();
      for (const { executable } of readPath(saved, branch.tip)) {
        const point = executable.lifecycle;
        if (point.kind === 'activate') links.set(point.link.id, point.link);
        if (point.kind === 'resolve') {
          const link = links.get(point.linkId);
          expect(link?.chainId).toBe(point.chainId);
          expect(executable.versions.definitions).toContainEqual(link!.effect);
        }
      }
    }
  });
});

it('rejects a hand trap introduced only on a sibling', () => {
  const ash = getNode(mediusArchive, 'node:ash-activate').executable.premises;
  const broken = { ...mediusArchive, nodes: mediusArchive.nodes.map(node => {
    const { executable } = node;
    if (executable.id === 'node:ash-activate') {
      return { ...node, executable: { ...executable, premises: [] } };
    }
    if (executable.id === 'node:ogre-activate') {
      return { ...node, executable: { ...executable, premises: [...executable.premises, ...ash] } };
    }
    return node;
  }) };
  const expected = [
    { nodeId: 'node:ash-activate', instanceId: 'instance:ash' },
    { nodeId: 'node:ash-close', instanceId: 'instance:ash' },
  ];
  for (const branches of [broken.branches, [...broken.branches].reverse()]) {
    expect(findMissingReferences({ ...broken, branches })).toEqual(expected);
  }
});

it('forks three continuations at one pending Medius link and response window', () => {
  const { branches, openings } = mediusArchive;
  const shared = getNode(mediusArchive, 'node:medius').executable;
  expect(branches).toHaveLength(3);
  expect(openings).toHaveLength(1);
  expect(openings[0].hand.filter(entry => entry.use === 'reserved')).toHaveLength(3);
  expect(getOperations(getNode(mediusArchive, 'node:normal'))[0]).toMatchObject({
    kind: 'summon', method: 'normal', card: { instanceId: 'instance:medius', location: { zone: 'hand' } },
  });
  const window = { kind: 'link', id: 'window:medius', chainId: 'chain:medius', linkId: 'link:medius' };
  expect(shared.lifecycle).toMatchObject({ kind: 'activate', link: { id: window.linkId, number: 1 }, opens: window });
  expect(shared.clauses.flatMap(clause => clause.choices)).toEqual([]);
  expect(shared.clauses).toEqual([]);
  expect(shared.usageTransitions).toMatchObject(['reserve', 'consume'].map(transition => ({
    transition, subject: { policyKey: 'on-summon' }, commitment: { linkId: window.linkId },
  })));
  for (const branch of branches) {
    const path = readPath(mediusArchive, branch.tip);
    expect(path[1].executable).toBe(shared);
    expect(branch.openingId).toBe(openings[0].id);
    expect(branch.fork).toEqual({ kind: 'window', nodeId: shared.id, windowId: window.id });
    const first = path[2].executable;
    expect(first.parentId).toBe(shared.id);
    if (branch.id === 'branch:pass') {
      expect(first.lifecycle).toEqual({ kind: 'pass', window });
    } else {
      expect(first.lifecycle).toMatchObject({ kind: 'activate', respondsTo: window, link: { number: 2 } });
      expect(first.premises).toMatchObject([{ kind: 'introduce', cards: [{ owner: 'opponent' }] }]);
      expect(first.clauses).toMatchObject([{
        clauseKey: 'hand-cost', operations: [{ kind: 'move', cause: 'cost',
          reason: branch.id === 'branch:ash' ? 'discard' : 'send' }],
      }]);
    }
  }
});

it('records reverse resolution and distinct pass, effect-negation and destruction landings', () => {
  for (const branch of mediusArchive.branches) {
    const path = readPath(mediusArchive, branch.tip);
    const resolutions = path.filter(node => node.executable.lifecycle.kind === 'resolve');
    const order = resolutions.map(node => node.executable.lifecycle).map(point =>
      point.kind === 'resolve' && point.linkId);
    const isAsh = branch.id === 'branch:ash';
    const isOgre = branch.id === 'branch:ogre';
    expect(branch.goal?.result).toBe(isAsh ? 'unreached' : 'reached');
    const response = isAsh ? 'link:ash' : 'link:ogre';
    expect(order).toEqual(branch.id === 'branch:pass' ? ['link:medius'] : [response, 'link:medius']);
    if (isAsh) {
      expect(getOperations(resolutions[0])).toEqual([{ kind: 'negateEffect', linkId: 'link:medius' }]);
      expect(resolutions[1].executable.clauses).toMatchObject([{ status: 'skipped', operations: [], choices: [] }]);
    }
    if (isOgre) {
      expect(getOperations(resolutions[0])).toMatchObject([{
        kind: 'move', card: { instanceId: 'instance:medius' }, reason: 'destroy', cause: 'effect',
        to: { zone: 'graveyard' },
      }]);
    }
    if (!isAsh) {
      expect(getOperations(resolutions.at(-1)!)).toContainEqual(expect.objectContaining({
        kind: 'summon', method: 'special', card: { instanceId: 'instance:beast', location: { zone: 'deck', player: 'self' } },
      }));
    }
    const last = path.at(-1)!;
    expect(last.executable.lifecycle.kind).toBe('closeChain');
    const cards = last.historical.landing!.cards;
    expect(cards.find(card => card.instanceId === 'instance:medius')?.location.zone)
      .toBe(isOgre ? 'graveyard' : 'monster');
    expect(cards.some(card => card.instanceId === 'instance:beast' && card.location.zone === 'monster')).toBe(!isAsh);
  }
});

it('freezes the sole granting material before detaching it and resolves the same manual link', () => {
  const path = readPath(zoodiacArchive, zoodiacArchive.index.baseline.tip);
  const commit = getNode(zoodiacArchive, 'node:granted');
  const activation = commit.executable.lifecycle;
  expect(activation.kind).toBe('activate');
  if (activation.kind !== 'activate') throw new Error('Missing granted link');
  const host = { instanceId: 'instance:wildbow', occurrenceId: 'occurrence:wildbow' };
  const material = { instanceId: 'instance:rat-a', location: { zone: 'material', host } };
  expect(activation.link).toMatchObject({
    actor: 'self', source: { instanceId: host.instanceId, location: { occurrenceId: host.occurrenceId } },
    grantSource: material, effect: { konamiId: 12749, printedLabel: null, domain: 'granted' },
  });
  expect(getOperations(getNode(zoodiacArchive, 'node:wildbow'))[0]).toMatchObject({
    kind: 'summon', method: 'xyz', materials: [{ card: { instanceId: material.instanceId }, to: material.location }],
  });
  expect(getOperations(commit)[0]).toEqual({
    kind: 'detach', material: material.instanceId, host, to: { zone: 'graveyard', player: 'self' },
  });
  expect(commit.executable.processing).toMatchObject({ mode: 'manual', committedAt: commit.executable.id });
  expect(commit.historical.labels).toContain('手動処理');
  expect(commit.historical.judgment.evidenceIds).toContain('qa-20082');
  expect(commit.executable.clauses.map(clause => clause.clauseKey)).toEqual(['detach-cost']);
  expect(commit.executable.usageTransitions).toMatchObject(['reserve', 'consume'].map(transition => ({
    transition, commitment: { linkId: activation.link.id }, subject: { policyKey: 'granted-summon' },
  })));
  expect(getNode(zoodiacArchive, 'node:wildbow').executable.usageTransitions).toMatchObject([{
    transition: 'consume', commitment: { procedureNodeId: 'node:wildbow' },
  }]);
  const resolution = path.at(-2)!;
  expect(resolution.executable.clauses[0]).toMatchObject({
    status: 'applied', reason: '効果を与えた素材を取り除いても、発動した効果は処理します。',
  });
  expect(resolution.executable.lifecycle).toEqual({
    kind: 'resolve', linkId: activation.link.id, chainId: activation.link.chainId,
  });
  expect(getOperations(resolution)[0]).toMatchObject({
    kind: 'summon', method: 'special', card: { instanceId: 'instance:rat-b', location: { zone: 'deck' } },
  });
  const last = path.at(-1)!.historical;
  expect(last.labels).toContain('手動処理を含む');
  expect(last.landing!.manualNodeIds).toEqual([commit.executable.id]);
  expect(last.landing!.cards.filter(card => card.identity.kind === 'known' && card.identity.konamiId === 12749)
    .map(card => [card.instanceId, card.location.zone])).toEqual([
    ['instance:rat-a', 'graveyard'], ['instance:rat-b', 'monster'],
  ]);
});
