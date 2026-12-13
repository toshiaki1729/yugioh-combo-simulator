import { expect, it } from 'vitest';
import { readArchive, replayBranch } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog } from '../core/helpers/artmageScene';
import { buildMediusBranches } from '../fixtures/routes/mediusBranches';
import { medius, mediusWindow } from '../fixtures/routes/artmageScenario';
import { compareRoute } from './routeComparator';
import { activateResponse, checkLanding, openFixtureBook, playBook } from './windowForkScene';
import { instance } from './routeChoices';
import { select } from './draftScene';

const fixture = buildMediusBranches();
const read = valueOf(readArchive(fixture));
const resolution = { kind: 'resolution' } as const;

it.each(['ash', 'impermanence', 'ogre'])('reproduces the Medius %s response, resolutions and landing through drafts', name => {
  const baseline = openFixtureBook(fixture, catalog);
  const original = JSON.stringify(baseline.book);
  const branch = fixture.branches.find(row => row.id === 'branch:medius-' + name)!;
  const expected = valueOf(replayBranch(read, branch, catalog));
  const activation = expected.path.find(row => row.actor === 'opponent' && row.lifecycle.kind === 'activate')!;
  const premise = activation.premises[0];
  if (premise.kind !== 'introduce' || activation.lifecycle.kind !== 'activate') throw Error('Missing response');
  const { assumptions, requiredConditions, evidenceIds } = premise;
  const mediusId = instance(baseline.session, medius);
  const cid = activation.lifecycle.link.effect.konamiId;
  let editor = activateResponse(baseline, mediusWindow.nodeId, cid,
    q => q.kind === 'targets' ? select(mediusId) : undefined,
    { assumptions, requiredConditions, evidenceIds });
  const cost = editor.session.nodes.at(-1)!.executable.clauses.flatMap(c => c.operations)
    .find(op => op.kind === 'move' && op.cause === 'cost');
  if (name !== 'impermanence') expect(cost).toMatchObject({ reason: name === 'ash' ? 'discard' : 'send' });
  const intro = editor.session.nodes.at(-1)!.executable.premises;
  expect(intro).toHaveLength(1);
  expect(intro[0]).toMatchObject({ kind: 'introduce', cards: [{ owner: 'opponent', identity: { konamiId: cid } }] });
  const source = name === 'ogre' ? { options: { destination: 'graveyard' }, cards: { 'identify-source': mediusId } } : {};
  editor = playBook(editor, resolution, source);
  if (name === 'ogre') {
    const recruit = instance(editor.session, 22520);
    editor = playBook(editor, resolution, { slot: 0, options: { destination: 'summon' }, cards: { select: recruit } });
    editor = playBook(editor, { kind: 'specialProcedure' }, { source: instance(editor.session, 22138),
      slot: 0, cards: { discard: editor.session.opening.hand[1].card.instanceId, 'special-summon': recruit } });
  } else editor = playBook(editor, resolution);
  const landed = checkLanding(editor);
  expect(JSON.stringify(baseline.book)).toBe(original);
  const actual = landed.session.nodes.map(row => row.executable);
  expect(actual).toHaveLength(name === 'ogre' ? 9 : 7);
  const compareLanding = compareRoute(landed.session.opening, expected.path, actual, catalog);
  const { parent, ...landing } = landed.session.nodes.at(-1)!.historical.landing!;
  expect(parent).toEqual({ ...baseline.ref, tip: baseline.session.nodes.at(-1)!.executable.id });
  compareLanding(fixture.nodes.find(row => row.executable.id === branch.tip)!.historical.landing!, landing);
});
