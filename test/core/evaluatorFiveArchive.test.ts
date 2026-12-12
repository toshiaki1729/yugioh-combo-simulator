import { expect, it } from 'vitest';
import { decodeCatalog, findEffectDefinition, getArchivedLanding, projectLanding, readArchive,
  rejudgeBranch, replayBranch } from '../../src/core';
import artmage from '../../data/catalog/artmage.json';
import zoodiac from '../../data/catalog/zoodiac.json';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import { valueOf } from './helpers/branchRoute';
import mediusArchive from './helpers/evaluatorFiveMedius.json';
import zoodiacArchive from './helpers/evaluatorFiveZoodiac.json';
import oldEffects from './helpers/evaluatorFiveHandTraps.json';

const current = valueOf(decodeCatalog({ cards: [...artmage.cards, ...zoodiac.cards],
  evidence: [...artmage.evidence, ...zoodiac.evidence] }));

it('retains the three hand-trap definitions pinned by evaluator 5', () => {
  expect(oldEffects).toHaveLength(3);
  for (const old of oldEffects) {
    const card = current.cards.find(row => row.konamiId === old.konamiId)!;
    const saved = valueOf(decodeCatalog({ cards: [{ ...card, effects: [old], previousEffects: [] }], evidence: current.evidence }));
    expect(findEffectDefinition(current, saved.cards[0].effects[0])).toEqual(saved.cards[0].effects[0]);
  }
});

const fixtures = [['medius', mediusArchive], ['zoodiac', zoodiacArchive]] as const;

it.each(fixtures)('replays frozen evaluator-5 %s judgments and landings', (key, frozen) => {
  const catalog = valueOf(decodeCatalog(catalogs[key]));
  const archive = valueOf(readArchive(frozen.archive));
  expect(archive.diagnostics).toEqual([]);
  expect(archive.branches).toHaveLength(frozen.branches.length);
  for (const entry of archive.branches) {
    const branch = valueOf(entry);
    const before = frozen.branches.find(row => row.id === branch.id)!;
    const replay = valueOf(replayBranch(archive, branch, catalog));
    expect(new Set(replay.path.map(node => node.versions.evaluator))).toEqual(new Set(['5']));
    expect(replay.judgments).toEqual(before.judgments);
    expect(projectLanding(replay, archive.index.baseline, catalog)).toEqual(before.landing);
    const tip = archive.nodes.map(node => valueOf(node.historical)).find(view => view.nodeId === branch.tip)!;
    expect(getArchivedLanding(tip, branch)).toEqual(before.landing);
  }
});

it.each(fixtures)('rejudges evaluator-5 %s with the current catalog', (_, frozen) => {
  const archive = valueOf(readArchive(frozen.archive));
  for (const branch of archive.branches.map(valueOf)) {
    const before = frozen.branches.find(row => row.id === branch.id)!;
    const review = valueOf(rejudgeBranch(archive, branch, current));
    if (branch.id === 'branch:medius-baseline') {
      expect(review.blockedAt).toMatchObject({ code: 'clause-unbound', nodeId: 'node:resolve-link:fusion',
        clauseKey: 'verify-fusion-materials' });
      expect(review.awaitingRecheck).toHaveLength(45);
      continue;
    }
    if (branch.id === 'branch:medius-ogre') {
      expect(review.blockedAt).toMatchObject({ code: 'clause-unbound', nodeId: 'node:non-finito',
        clauseKey: 'verify-summon-limit' });
      expect(review.awaitingRecheck).toEqual([]);
      continue;
    }
    expect(review.blockedAt ?? null).toBe(before.blockedAt);
    expect(review.awaitingRecheck).toEqual([]);
  }
});
