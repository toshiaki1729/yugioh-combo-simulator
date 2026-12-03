import { expect, it } from 'vitest';
import { decodeCatalog, getArchivedLanding, projectLanding, readArchive, replayBranch } from '../../src/core';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import { valueOf } from './helpers/branchRoute';
import frozen from './helpers/evaluatorThreeZoodiac.json';

const catalog = valueOf(decodeCatalog(catalogs.zoodiac));

it('replays both frozen evaluator-3 Zoodiac branches to their recorded landings', () => {
  expect(new Set(frozen.nodes.map(node => node.executable.versions.evaluator))).toEqual(new Set(['3']));
  const archive = valueOf(readArchive(frozen));
  expect(archive.diagnostics).toEqual([]);
  for (const entry of archive.branches) {
    const branch = valueOf(entry);
    const replay = valueOf(replayBranch(archive, branch, catalog));
    const historical = archive.nodes.map(node => valueOf(node.historical)).find(view => view.nodeId === branch.tip)!;
    const stored = getArchivedLanding(historical, branch)!;
    expect(stored.cards.filter(card => card.displayName === 'カード名不明')).toHaveLength(4);
    const cards = stored.cards.map(card => card.displayName === 'カード名不明'
      ? { ...card, displayName: '不明なカード' } : card);
    expect(stored).not.toHaveProperty('faceDownExtraCount');
    const { faceDownExtraCount, ...projection } = projectLanding(replay, archive.index.baseline, catalog);
    const faceDown = replay.state.cards.filter(({ location }) => location.zone === 'extra' && location.face === 'down');
    expect(faceDownExtraCount).toBe(faceDown.length);
    expect(faceDownExtraCount).toBe(branch.id === 'branch:ogre' ? 2 : 0);
    expect(projection).toEqual({ ...stored, cards });
  }
});
