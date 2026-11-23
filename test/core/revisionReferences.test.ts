import { expect, it } from 'vitest';
import { compareLandings, correctSharedStep, createRouteArchive, forkBranch, getArchivedLanding, projectLanding, readArchive, replayBranch,
  type ExecutableNode } from '../../src/core';
import { advance, alternative, answerEffect, catalog, enterRoute, passWindow, readSaved, saveNode,
  valueOf, writeArchive } from './helpers/branchRoute';
import { response } from './helpers/historyNodes';

it('round-trips two viewers at one tip and keeps both through a no-op correction', () => {
  const { route, entries } = enterRoute();
  const self = { ...route.branch, landingViewer: 'self' as const };
  const opponent = { ...self, revision: 'other', landingViewer: 'opponent' as const };
  const landing = projectLanding(route, self, catalog);
  const alternateLanding = projectLanding(route, self, catalog, 'opponent');
  expect(landing.cards).not.toEqual(alternateLanding.cards);
  const nodes = entries.nodes.map(record => ({ ...record,
    historical: { ...record.historical, landing, alternateLanding } }));
  const original = writeArchive(self, { ...entries, nodes }, [opponent]);
  const damaged = JSON.parse(JSON.stringify(original));
  delete damaged.nodes[0].historical.landing;
  const partial = valueOf(readArchive(damaged));
  expect(partial.diagnostics).toEqual([expect.objectContaining({ code: 'landing-projection-missing',
    nodeId: self.tip, path: ['branches', 0, 'landingViewer'] })]);
  const surviving = valueOf(partial.nodes[0].historical);
  expect(getArchivedLanding(surviving, self)).toBeUndefined();
  expect(getArchivedLanding(surviving, opponent)?.cards).toEqual(alternateLanding.cards);
  const revised = valueOf(correctSharedStep(original, { kind: 'replace', node: route.path[0] }, 'next', catalog));
  for (const archive of [original, revised.archive]) {
    const read = readSaved(archive);
    for (const entry of read.branches) {
      const branch = valueOf(entry);
      const viewer = branch.revision.includes('other') ? 'opponent' : 'self';
      expect(branch.landingViewer).toBe(viewer);
      const view = read.nodes.map(node => valueOf(node.historical)).find(row => row.nodeId === branch.tip)!;
      expect(getArchivedLanding(view, branch)).toMatchObject({ viewer,
        cards: viewer === 'opponent' ? alternateLanding.cards : landing.cards });
    }
  }
});

it('diagnoses a missing viewer projection without showing the other side’s cards', () => {
  const { route, entries } = enterRoute();
  const opponent = { ...route.branch, revision: 'opponent', landingViewer: 'opponent' as const };
  const landing = projectLanding(route, route.branch, catalog, 'self');
  const nodes = entries.nodes.map(record => ({ ...record, historical: { ...record.historical, landing } }));
  const diagnostic = { code: 'landing-projection-missing', nodeId: route.branch.tip,
    path: ['branches', 1, 'landingViewer'], reason: expect.stringMatching(/[ぁ-ん]/u) };
  expect(createRouteArchive(route.branch, { ...entries, nodes }, [opponent])).toMatchObject({ ok: false, diagnostic });
  const legacy = writeArchive(route.branch, { ...entries, nodes }, [{ ...opponent, landingViewer: 'self' }]);
  const old = { ...legacy, branches: [route.branch, opponent] };
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(old))));
  expect(read.diagnostics).toEqual([expect.objectContaining(diagnostic)]);
  const view = valueOf(read.nodes[0].historical);
  expect(getArchivedLanding(view, opponent)).toBeUndefined();
  expect(getArchivedLanding(view, route.branch)?.cards).toEqual(landing.cards);
  expect(replayBranch(read, opponent, catalog).ok).toBe(true);
  const repaired = valueOf(correctSharedStep(old, { kind: 'replace', node: route.path[0] }, 'next', catalog));
  const reread = valueOf(readArchive(JSON.parse(JSON.stringify(repaired.archive))));
  expect(reread.diagnostics).toHaveLength(1);
  expect(reread.diagnostics[0]).toMatchObject({ code: diagnostic.code, nodeId: route.branch.tip });
  for (const { branch, replay } of repaired.branches) {
    const view = getArchivedLanding(valueOf(reread.nodes.find(row => row.historical.ok && row.historical.value.nodeId === branch.tip)!.historical), branch);
    expect(view).toEqual(projectLanding(valueOf(replay), repaired.archive.index.baseline, catalog));
    expect(view?.viewer).toBe(branch.previousRevision === 'opponent' ? 'opponent' : 'self');
  }
});

it('rebinds passes, responses, forks and critical marks when only the window ID changes', () => {
  const { archive, route, entries, window } = enterRoute();
  const first = route.path[0];
  if (first.lifecycle.kind !== 'activate') throw new Error(first.id);
  const passed = passWindow(route);
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, alternative, window, catalog));
  const answer = response(fork.state, 'answer');
  const answered = advance(fork, { ...answer, versions: { ...answer.versions, definitions: [answerEffect] },
    lifecycle: { ...answer.lifecycle, link: { ...answer.lifecycle.link, effect: answerEffect } } });
  const saved = writeArchive(passed.branch, { ...entries, nodes: [...passed.path, ...answered.path].map(saveNode) }, [answered.branch]);
  const id = 'window:renamed' as const;
  const node = { ...first, lifecycle: { ...first.lifecycle, opens: { ...first.lifecycle.opens, id } } };
  const revised = valueOf(correctSharedStep(saved, { kind: 'replace', node }, '2', catalog));
  const read = readSaved(revised.archive);
  expect(revised.steps.every(step => step.status === 'replayed')).toBe(true);
  for (const { branch, replay } of revised.branches) {
    const result = valueOf(replayBranch(read, branch, catalog));
    expect(result).toEqual(valueOf(replay));
    expect(branch.criticalWindows).toEqual([id]);
    const consumer = result.path.at(-1)!.lifecycle;
    if (branch.id === passed.branch.id) expect(consumer).toMatchObject({ kind: 'pass', window: { id } });
    else {
      expect(branch.fork).toMatchObject({ nodeId: result.path[0].id, windowId: id });
      expect(consumer).toMatchObject({ kind: 'activate', respondsTo: { id } });
    }
  }
  for (const branch of saved.branches) expect(valueOf(replayBranch(read, branch, catalog)).branch.criticalWindows).toEqual([window.windowId]);
});

it('reports a removed opportunity at the old fork and critical mark', () => {
  const { archive, route, entries, window } = enterRoute();
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, alternative, window, catalog));
  const saved = writeArchive(route.branch, entries, [fork.branch]);
  const first = route.path[0];
  const node = { ...first, lifecycle: { kind: 'endTurn' } as const, versions: { ...first.versions, definitions: [] } };
  const revised = valueOf(correctSharedStep(saved, { kind: 'replace', node }, '2', catalog));
  const read = readSaved(revised.archive);
  for (const { branch, replay } of revised.branches) {
    expect(replay).toMatchObject({ ok: false, diagnostic: { code: branch.fork ? 'fork-point-invalid' : 'critical-window-missing' } });
    expect(replayBranch(read, branch, catalog)).toEqual(replay);
  }
});

it('opens each archived landing at a shared tip by branch and revision without replay', () => {
  const { archive, route, entries, window } = enterRoute();
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, alternative, window, catalog));
  const tips = [route.branch, fork.branch].map((branch, index) => ({ ...branch,
    goal: { description: `goal ${index}`, result: 'unassessed' as const },
    criticalWindows: index ? [] : [window.windowId],
    notes: { interruptionDetails: [`interruption ${index}`], unresolved: index ? ['alternative'] : ['shared premise', 'baseline'],
      stopReason: `stop ${index}` } }));
  const saved = writeArchive(tips[0], entries, [tips[1]]);
  const instanceId = 'instance:unknown-response';
  const node: ExecutableNode = { ...route.path[0], premises: [
    { kind: 'introduce', cards: [{ instanceId, owner: 'opponent', location: { zone: 'hand', player: 'opponent' },
      identity: { kind: 'anonymous', attributes: {} } }], evidenceIds: [], assumptions: [] },
    { kind: 'assumeAttributes', instanceId, attributes: { kinds: ['trap'] }, evidenceIds: ['example'], assumptions: ['shared premise'] },
  ] };
  const revised = valueOf(correctSharedStep(saved, { kind: 'replace', node }, 'next', catalog));
  const read = readSaved(revised.archive);
  const [first, second] = revised.branches;
  expect(first.branch.tip).toBe(second.branch.tip);
  const record = read.nodes.find(node => node.historical.ok && node.historical.value.nodeId === first.branch.tip)!;
  const historical = valueOf(record.historical);
  expect(historical.landing?.unresolved).toEqual(['shared premise']);
  for (const { branch, replay } of revised.branches) {
    const archived = valueOf(read.branches.find(entry => entry.ok && entry.value.id === branch.id && entry.value.revision === branch.revision)!);
    expect(getArchivedLanding(historical, archived)).toEqual(projectLanding(valueOf(replay), read.index.baseline, catalog));
    expect(getArchivedLanding(historical, { ...archived, revision: 'missing' })).toBeUndefined();
  }
});

it('keeps an opponent landing and its hidden identities through a no-op correction', () => {
  const { archive, route, entries } = enterRoute();
  const landing = projectLanding(valueOf(replayBranch(readSaved(archive), route.branch, catalog)), route.branch, catalog, 'opponent');
  expect(landing.cards.some(card => card.identity.kind === 'unresolved')).toBe(true);
  const nodes = entries.nodes.map(record => ({ ...record, historical: { ...record.historical, landing } }));
  const saved = writeArchive(route.branch, { ...entries, nodes });
  const result = valueOf(correctSharedStep(saved, { kind: 'replace', node: route.path[0] }, 'next', catalog));
  const read = readSaved(result.archive);
  const tip = result.branches[0].branch.tip;
  const historical = valueOf(read.nodes.find(node => node.historical.ok && node.historical.value.nodeId === tip)!.historical);
  expect(historical.landing).toMatchObject({ viewer: 'opponent', cards: landing.cards });
});

it('writes annotations for two revisions at one tip and admits a third fork after correction', () => {
  const { route, entries, window, archive } = enterRoute();
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, { id: route.branch.id, revision: 'parallel' }, window, catalog));
  const tips = [route.branch, fork.branch].map((branch, i) => ({ ...branch, notes: {
    interruptionDetails: [`interruption ${i}`], unresolved: [`condition ${i}`], stopReason: `stop ${i}` } }));
  const landing = projectLanding({ ...route, branch: tips[0] }, tips[0], catalog);
  const nodes = entries.nodes.map(record => ({ ...record, historical: { ...record.historical, landing } }));
  const saved = writeArchive(tips[0], { ...entries, nodes }, [tips[1]]);
  const first = readSaved(saved);
  for (const entry of first.branches) {
    const branch = valueOf(entry);
    expect(getArchivedLanding(valueOf(first.nodes[0].historical), branch)).toMatchObject(branch.notes!);
  }
  const revised = valueOf(correctSharedStep(saved, { kind: 'replace', node: route.path[0] }, 'next', catalog));
  const baseline = revised.branches[0].branch;
  const added = valueOf(forkBranch(readSaved(revised.archive), baseline, { id: 'branch:third', revision: '1' },
    { ...window, nodeId: baseline.tip }, catalog)).branch;
  const third = { ...added, notes: { interruptionDetails: [], unresolved: ['third condition'] } };
  const others = revised.archive.branches.filter(branch => branch.id !== baseline.id || branch.revision !== baseline.revision);
  const extended = writeArchive(baseline, revised.archive, [...others, third]);
  const read = readSaved(extended);
  const view = valueOf(read.nodes.find(entry => entry.historical.ok && entry.historical.value.nodeId === baseline.tip)!.historical);
  for (const entry of read.branches) {
    const branch = valueOf(entry);
    if (branch.tip === baseline.tip) expect(getArchivedLanding(view, branch)).toEqual(
      projectLanding(valueOf(replayBranch(read, branch, catalog)), read.index.baseline, catalog));
  }
});

it('keeps unkeyed legacy landing notes on their original tip when a fork first shares it', () => {
  const { route, entries, window } = enterRoute();
  const notes = { interruptionDetails: ['interruption'], unresolved: ['condition'], stopReason: 'stop' };
  const landing = projectLanding({ ...route, branch: { ...route.branch, notes } }, route.branch, catalog);
  const nodes = entries.nodes.map(record => ({ ...record, historical: { ...record.historical, landing } }));
  const { notes: oldNotes, ...baseline } = route.branch;
  const single = writeArchive(baseline, { ...entries, nodes });
  const original = readSaved(single);
  expect(getArchivedLanding(valueOf(original.nodes[0].historical), baseline)).toEqual(landing);
  const fork = valueOf(forkBranch(original, baseline, alternative, window, catalog)).branch;
  const { notes: newNotes, ...unannotated } = fork;
  const read = readSaved(writeArchive(baseline, single, [unannotated]));
  const historical = valueOf(read.nodes[0].historical);
  expect(getArchivedLanding(historical, valueOf(read.branches[0]))).toEqual(landing);
  const shared = getArchivedLanding(historical, valueOf(read.branches[1]))!;
  expect(shared.interruptionDetails).toEqual([]);
  expect(shared.unresolved).toEqual([]);
  expect(shared.stopReason).toBeUndefined();
});

it('rejects mixed landing viewers and reads an omitted legacy viewer as self', () => {
  const { route, archive } = enterRoute();
  const played = valueOf(replayBranch(readSaved(archive), route.branch, catalog));
  const self = projectLanding(played, route.branch, catalog);
  const opponent = projectLanding(played, route.branch, catalog, 'opponent');
  const { viewer, ...legacy } = self;
  for (const [before, after] of [[self, opponent], [opponent, self], [legacy, opponent]]) {
    expect(compareLandings(before, after)).toMatchObject({ ok: false, diagnostic: { code: 'landing-viewer-mismatch', reason: expect.stringMatching(/[ぁ-ん]/u) } });
  }
  for (const [before, after] of [[legacy, self], [self, legacy], [legacy, legacy], [opponent, opponent]]) {
    expect(compareLandings(before, after)).toMatchObject({ ok: true, value: { zones: [] } });
  }
});
