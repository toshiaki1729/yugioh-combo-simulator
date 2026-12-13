import { expect, it } from 'vitest';
import { decodeCatalog, queryResponseEligibility, readArchive, rejudgeBranch, replayBranch, type GameState } from '../../src/core';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import { catalog } from '../fixtures/routes/zoodiacScenario';
import { rebindDefinitions } from '../../src/core/archive/rebindDefinitions';
import { valueOf } from './helpers/branchRoute';
import medius from './helpers/evaluatorFiveMedius.json';
import zoodiac from './helpers/evaluatorFiveZoodiac.json';

const cards = [12950, 13631, 11708].map(id => catalog.cards.find(card => card.konamiId === id)!);
const symbols = { can: 'Y', cannot: 'N', undecidable: '?' } as const;

function queryWindows(frozen: typeof medius.archive | typeof zoodiac.archive, id: string) {
  const archive = valueOf(readArchive(frozen));
  const branch = archive.branches.map(valueOf).find(row => row.id === id)!;
  const rows: string[] = [];
  function visit(state: GameState) {
    const window = state.window;
    if (!window) return;
    const revisions = ['3', '5'].map(revision => cards.map(card => {
      const effect = [...card.effects, ...card.previousEffects!].find(row => row.revision === revision)!;
      return symbols[queryResponseEligibility(state, window, effect, catalog, { player: 'opponent' }).kind];
    }).join(''));
    rows.push([window.id, ...revisions].join(' '));
  }
  const replay = valueOf(replayBranch(archive, branch, catalog, (_, state) => visit(state)));
  visit(replay.state);
  return rows.join('\n');
}

it('queries both revisions at every frozen Medius baseline window', () => {
  expect(queryWindows(medius.archive, 'branch:medius-baseline')).toMatchInlineSnapshot(`
    "window:normal-medius N?N NYN
    window:medius ??? YYY
    window:after-chain:medius N?N NYN
    window:fusion ??? ?YY
    window:after-chain:fusion N?N NYN
    window:beast-search ??N YYN
    window:after-chain:beast-search N?N NYN
    window:academy ??N NYN
    window:after-chain:academy N?N NYN
    window:declare-21421 ??? YYY
    window:after-chain:declare-21421 N?N NYN
    window:set-spell ??N ?YN
    window:after-chain:set-spell N?N NYN
    window:burnish ??N YYN
    window:after-chain:burnish N?N NYN
    window:declare-21422 ??? YYY
    window:after-chain:declare-21422 N?N NYN
    window:litera ??N NYN
    window:after-chain:litera N?N NYN
    window:declare-21420 ??? YYY
    window:after-chain:declare-21420 N?N NYN
    window:fine-melt ??N YYN
    window:after-chain:fine-melt N?N NYN"
  `);
});

it('queries both revisions at every frozen zoodiac baseline window', () => {
  expect(queryWindows(zoodiac.archive, 'branch:suen')).toMatchInlineSnapshot(`
    "window:normal-rat NNN NNN
    window:send ??? YYY
    window:after-send N?N NYN
    window:wildbow N?N NYN
    window:grant ??? YYY
    window:after-grant N?N NYN
    window:broadbull N?N NYN
    window:search ??? YYY
    window:after-search N?N NYN"
  `);
});

it('queries the empty monster zone after the zoodiac Ogre branch', () => {
  expect(queryWindows(zoodiac.archive, 'branch:ogre')).toContain('window:after-send-after-ogre NNN NNN');
});

it('keeps missing link semantics and hidden target types undecidable at the Medius fork', () => {
  const archive = valueOf(readArchive(medius.archive));
  const branch = archive.branches.map(valueOf).find(row => row.id === 'branch:medius-baseline')!;
  let checked = 0;
  valueOf(replayBranch(archive, branch, catalog, (_, state) => {
    if (state.window?.id !== 'window:medius') return;
    checked++;
    const top = state.chain!.links[0];
    const described = { ...top.link.effect, kind: 'playerDescribed', domain: 'monster',
      effectKey: top.link.source.instanceId, revision: top.link.committedAt } as const;
    const manual = { ...state, chain: { ...state.chain!, links: [{ ...top, link: { ...top.link, effect: described } }] } };
    const hidden = { ...state, cards: state.cards.map(card => card.instanceId === top.link.source.instanceId
      ? { ...card, identity: { kind: 'anonymous' as const, attributes: { kinds: ['monster' as const] } } } : card) };
    const premise = { player: 'opponent' } as const;
    expect(queryResponseEligibility(manual, state.window, cards[0].effects[0], catalog, premise))
      .toMatchObject({ kind: 'undecidable', code: 'responded-resolution-unknown' });
    expect(queryResponseEligibility(hidden, state.window, cards[1].effects[0], catalog, premise))
      .toMatchObject({ kind: 'undecidable', code: 'unnamed-cards' });
  }));
  expect(checked).toBe(1);
});

it('replays each pinned hand trap and rejudges its activation against the new revision', () => {
  for (const frozen of [medius, zoodiac]) {
    const archive = valueOf(readArchive(frozen.archive));
    const recorded = valueOf(decodeCatalog(frozen === medius ? catalogs.medius : catalogs.zoodiac));
    for (const branch of archive.branches.map(valueOf).filter(row => row.fork)) {
      const replay = valueOf(replayBranch(archive, branch, recorded));
      const activation = replay.path.find(node => node.lifecycle.kind === 'activate' && node.actor === 'opponent')!;
      expect(activation.versions.definitions[0].revision).toBe('3');
      const result = valueOf(rejudgeBranch(archive, branch, catalog));
      expect(result.blockedAt?.nodeId).toBe(branch.id === 'branch:medius-ogre' ? 'node:non-finito' : undefined);
      expect(rebindDefinitions(activation, catalog, replay.path).executable.versions.definitions[0].revision).toBe('5');
      const changes = result.changed.filter(row => row.nodeId === activation.id);
      if (branch.id === 'branch:ogre') {
        expect(changes).toMatchObject([{ previous: { versions: { definitions: [{ revision: '3' }] } },
          current: { versions: { definitions: [{ revision: '5' }] }, judgment: { status: '合法' } } }]);
      } else {
        expect(activation.premises.some(premise => premise.requiredConditions?.length)).toBe(true);
        expect(changes).toEqual([]);
      }
    }
  }
});
