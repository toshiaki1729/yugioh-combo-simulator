import { expect, it } from 'vitest';
import evaluatorTwoChoiceFork from './helpers/evaluatorTwoChoiceFork.json';
import {
  applyNode, correctSharedStep, createInitialState, createRouteArchive, CURRENT_EVALUATOR_VERSION, decodeCatalog, decodeExecutableNode, forkBranch, readArchive, replayBranch,
  type Branch, type NodeId, type ReplayedBranch,
} from '../../src/core';
import { advance, alternative, catalog, enterRoute, passWindow, readSaved, saveNode,
  valueOf, writeArchive } from './helpers/branchRoute';
import { clause, step } from './helpers/historyNodes';
import { monster, summon } from './helpers/reducerBoards';

function choiceBranches(firstMove = false, repeatsChoice = false) {
  const { entries, route } = enterRoute();
  const opening = entries.openings[0];
  let prefix: ReplayedBranch = { state: createInitialState(opening), path: [],
    branch: { ...route.branch, criticalWindows: [] } };
  if (!firstMove) {
    const starter = step(prefix.state, 'node:start', { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:start' } }, { clauses: repeatsChoice
      ? [{ ...clause('select', 'procedure'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey: 'start' }] }] : [] });
    prefix = passWindow(advance(prefix, starter));
  }
  function choose(id: NodeId, optionKey: string, drawn = 0) {
    return step(prefix.state, id, { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: `window:${id}` } }, { clauses: [
      clause('draw', 'procedure', { kind: 'draw', player: 'self',
        results: [{ kind: 'sampled', instanceId: opening.remaining.main[drawn].instanceId }] }),
      { ...clause('select', 'procedure'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] },
    ] });
  }
  const original = advance(prefix, choose('node:first', 'first'));
  const start = writeArchive(original.branch, { ...entries, nodes: original.path.map(saveNode) });
  const point = { kind: 'choice', nodeId: original.branch.tip, choiceKey: 'mode', clauseKey: 'select' } as const;
  const changed = valueOf(forkBranch(readSaved(start), original.branch, alternative,
    { ...point, alternative: choose('node:second', 'second') }, catalog));
  const records = { ...entries, nodes: [...original.path, ...changed.path].map(saveNode) };
  const saved = writeArchive(original.branch, records, [changed.branch]);
  return { prefix, original, choose, changed, records, saved, opening };
}

it.each(['1', CURRENT_EVALUATOR_VERSION])('reopens a current choice fork from evaluator 1 with input stamp %s', evaluator => {
  const { original, saved, choose } = choiceBranches();
  const legacy = original.path.map(node => saveNode({ ...node, versions: { ...node.versions, evaluator: '1' } }));
  const entries = { ...saved, nodes: legacy };
  const read = readSaved(writeArchive(original.branch, entries));
  const next = choose('node:new', 'new');
  const point = { kind: 'choice', nodeId: original.branch.tip, choiceKey: 'mode' } as const;
  const versions = { ...next.versions, evaluator };
  const create = (pins = versions) => forkBranch(read, original.branch, alternative,
    { ...point, alternative: { ...next, versions: pins } }, catalog);
  expect(create({ ...versions, definitions: [] })).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
  const changed = valueOf(create());
  const replacement = changed.path.at(-1)!;
  expect(replacement.versions).toEqual({ ...next.versions, evaluator: CURRENT_EVALUATOR_VERSION });
  const roundTrip = readSaved(writeArchive(original.branch, { ...entries, nodes: [...legacy, saveNode(replacement)] }, [changed.branch]));
  expect(valueOf(replayBranch(roundTrip, changed.branch, catalog)).path).toEqual(changed.path);
  expect(valueOf(replayBranch(roundTrip, original.branch, catalog)).path).toEqual(legacy.map(node => node.executable));
});

function fieldEntryCatalogs(hadEffect: boolean) {
  return ['2', '3'].map(revision => valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => {
    const entry = { konamiId: card.konamiId, domain: 'monster', effectKey: 'on-entry', printedLabel: null,
      revision: '2', timing: { phases: ['main1'], opportunity: 'continuous' }, conditions: [], usage: [], evidenceIds: ['example'],
      clauses: [{ key: 'continuous', phase: 'procedure', isMandatory: true, choices: [], capability: 'unsupported',
        evidenceId: 'example', sourceText: 'Test', fieldEntryZones: ['monster'] }] };
    if (!hadEffect && revision === '2' && card.konamiId === 90001) return card;
    return { ...card, effects: [...card.effects, { ...entry, revision }], previousEffects: revision === '3' ? [entry] : [] };
  }) })));
}

it('reopens evaluator-2 fork bytes with a revised pre-choice field-entry definition', () => {
  const { entries, route } = enterRoute();
  const [source, fork] = evaluatorTwoChoiceFork.map(raw => valueOf(decodeExecutableNode(raw)));
  const branch = { ...route.branch, tip: source.id, criticalWindows: [] };
  const changed = { ...branch, ...alternative, tip: fork.id, fork: { kind: 'choice' as const,
    ...fork.choiceOrigin!, alternativeNodeId: fork.id } };
  const archive = readSaved(writeArchive(branch, { ...entries, nodes: [source, fork].map(saveNode) }, [changed]));
  const current = fieldEntryCatalogs(true)[1];
  expect(valueOf(replayBranch(archive, branch, current)).path).toEqual([source]);
  expect(valueOf(replayBranch(archive, changed, current)).path).toEqual([fork]);
});

it.each([[true, 90002], [false, 90002], [true, 90001], [false, 90001]] as const)('keeps pre-choice field-entry pins after a catalog revision (previous effect present: %s, second CID: %s)', (hadEffect, secondId) => {
  const { entries, route } = enterRoute();
  const state = createInitialState(entries.openings[0]);
  const first = state.cards[0], second = state.cards.find(card => card.identity.kind === 'known'
    && card.identity.konamiId === secondId && card.instanceId !== first.instanceId && !state.reserved.includes(card.instanceId))!;
  const [old, current] = fieldEntryCatalogs(hadEffect);
  function choose(id: NodeId, optionKey: string, includeSecond: boolean) {
    const node = step(state, id, { kind: 'procedure', opens: { kind: 'afterProcedure', id: `window:${id}` } });
    return { ...node, versions: { ...node.versions, definitions: [] }, clauses: [
      clause('summon-first', 'procedure', summon(first, monster(first), 'normal')),
      { ...clause('select', 'procedure'), choices: [{ kind: 'option' as const, choiceKey: 'mode', optionKey }] },
      ...(includeSecond ? [clause('summon-second', 'procedure', summon(second, monster(second, 1), 'special'))] : []),
    ] };
  }
  const source = applyNode(state, choose('node:first', 'stop', false), old);
  if (!source.ok) throw new Error(source.diagnostic.reason);
  const branch = { ...route.branch, tip: source.executable.id, criticalWindows: [] };
  const records = { ...entries, nodes: [saveNode(source.executable)] };
  const read = readSaved(writeArchive(branch, records));
  const next = choose('node:second', 'continue', true);
  const result = valueOf(forkBranch(read, branch, alternative, { kind: 'choice', nodeId: branch.tip,
    choiceKey: 'mode', alternative: next }, current));
  const forked = result.path.at(-1)!;
  const expected = hadEffect ? [[90001, '2'], [secondId, '3']] : [[secondId, '3']];
  expect(forked.fieldEntryDefinitions?.map(pin => [pin.konamiId, pin.revision])).toEqual(expected);
  const save = (node: typeof forked) => readSaved(writeArchive(branch, { ...records, nodes: [...records.nodes, saveNode(node)] }, [result.branch]));
  const reopened = save(forked);
  const replay = valueOf(replayBranch(reopened, result.branch, current));
  expect(replay.path).toEqual(result.path);
  const landed = replay.path.at(-1)!.fieldEntries!.map(row => [row.source.instanceId, row.effect.revision]);
  expect(landed).toEqual([...(hadEffect ? [[first.instanceId, '2']] : []), [second.instanceId, '3']]);
  expect(valueOf(replayBranch(reopened, branch, current)).path).toEqual([source.executable]);
  const changed = applyNode(state, next, current);
  if (!changed.ok) throw new Error(changed.diagnostic.reason);
  expect(changed.executable.fieldEntryDefinitions?.[0].revision).toBe('3');
  const corrupted = save({ ...forked, fieldEntryDefinitions: changed.executable.fieldEntryDefinitions,
    fieldEntryOccurrences: changed.executable.fieldEntryOccurrences, fieldEntries: changed.executable.fieldEntries });
  expect(replayBranch(corrupted, result.branch, current)).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
});

it('keeps a mistaken legacy replacement on the declaring branch when the shared node lacks its choice', () => {
  const { original, changed, saved, prefix } = choiceBranches();
  const fork = { ...changed.branch.fork!, alternativeNodeId: prefix.branch.tip };
  const damaged = { ...changed.branch, fork };
  const read = readSaved({ ...saved, branches: [original.branch, damaged] });
  expect(replayBranch(read, original.branch, catalog)).toMatchObject({ ok: true });
  expect(replayBranch(read, damaged, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', path: ['branches', 1, 'fork'] } });
});

it('isolates a fork pointing at an earlier shared occurrence of the same named choice', () => {
  const { original, changed, saved, prefix } = choiceBranches(false, true);
  const damaged = { ...changed.branch, fork: { ...changed.branch.fork!, alternativeNodeId: prefix.path[0].id } };
  const branches = [original.branch, damaged];
  const read = readSaved({ ...saved, branches });
  expect(replayBranch(read, original.branch, catalog)).toEqual(replayBranch(readSaved(saved), original.branch, catalog));
  expect(replayBranch(read, damaged, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', path: ['branches', 1, 'fork'] } });
  expect(createRouteArchive(original.branch, saved, [damaged])).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', path: ['branches', 1, 'fork'] } });
});

it.each(['source', 'replacement'])('inserts one missing pass before all choice outcomes from the %s', side => {
  const { prefix, original, changed, saved, choose } = choiceBranches();
  const third = valueOf(forkBranch(readSaved(saved), changed.branch, { id: 'branch:third', revision: '1' },
    { kind: 'choice', nodeId: changed.branch.tip, choiceKey: 'mode', alternative: choose('node:third', 'third') }, catalog));
  const routes = [original, changed, third].map(passWindow);
  const [starter, pass] = prefix.path;
  const records = routes.flatMap(route => route.path.filter(node => node.id !== pass.id).map(node =>
    saveNode(node.parentId === pass.id ? { ...node, parentId: starter.id } : node)));
  const mistake = writeArchive(routes[0].branch, { ...saved, nodes: records }, routes.slice(1).map(route => route.branch));
  const target = side === 'source' ? original.branch.tip : third.branch.tip;
  const amended = valueOf(correctSharedStep(mistake, { kind: 'insertBefore', target, node: pass }, 'fixed', catalog));
  expect(amended.branches).toHaveLength(3);
  const read = readSaved(amended.archive);
  const choices = amended.branches.map(({ branch, replay }) => {
    const result = valueOf(replayBranch(read, branch, catalog));
    expect(result).toEqual(valueOf(replay));
    const choice = result.path.at(-2)!;
    expect(choice.parentId).toBe(pass.id);
    return choice;
  });
  expect(choices.slice(1).map(node => node.choiceOrigin?.nodeId)).toEqual(choices.slice(0, 2).map(node => node.id));
  for (const { branch } of routes) expect(replayBranch(read, branch, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'window-mismatch' } });
  const local = valueOf(correctSharedStep(amended.archive, { kind: 'replace',
    node: valueOf(amended.branches[1].replay).path.at(-1)! }, 'local', catalog));
  expect(local.branches.map(result => result.branch.id)).toEqual([changed.branch.id]);
});

it('rejects an omitted intermediate choice source at the replacement that still refers to it', () => {
  const { original, changed, choose, saved, records } = choiceBranches();
  const last = valueOf(forkBranch(readSaved(saved), changed.branch, { id: 'branch:last', revision: '1' },
    { kind: 'choice', nodeId: changed.branch.tip, choiceKey: 'mode',
      alternative: choose('node:third', 'third') }, catalog));
  const nodes = [...original.path, ...last.path].map(saveNode);
  const position = nodes.findIndex(node => node.executable.id === last.branch.tip);
  for (const branches of [[last.branch], []]) {
    expect(createRouteArchive(original.branch, { ...records, nodes }, branches)).toMatchObject({
      ok: false, diagnostic: { code: 'missing-entry', detail: changed.branch.tip, nodeId: last.branch.tip,
        path: ['nodes', position, 'executable', 'choiceOrigin', 'nodeId'] } });
  }
});

it.each(['first', 'third'])('replaces a pre-choice draw from the %s outcome and keeps each later selection', side => {
  const { original, changed, saved, choose, opening } = choiceBranches();
  const third = valueOf(forkBranch(readSaved(saved), changed.branch, { id: 'branch:third', revision: '1' },
    { kind: 'choice', nodeId: changed.branch.tip, choiceKey: 'mode', alternative: choose('node:third', 'third') }, catalog));
  const routes = [original, changed, third].map(passWindow);
  const previous = writeArchive(routes[0].branch, { ...saved, nodes: routes.flatMap(route => route.path.map(saveNode)) },
    routes.slice(1).map(route => route.branch));
  const target = side === 'first' ? original : third;
  const updated = choose(target.branch.tip, side, 1);
  const fixed = valueOf(correctSharedStep(previous, { kind: 'replace', node: updated }, 'next', catalog));
  expect(fixed.branches).toHaveLength(3);
  const read = readSaved(fixed.archive);
  const revised = fixed.branches.map(({ branch, replay }, i) => {
    const result = valueOf(replayBranch(read, branch, catalog));
    expect(result).toEqual(valueOf(replay));
    const choice = result.path.at(-2)!;
    expect(choice.clauses[0]).toEqual(updated.clauses[0]);
    expect(choice.clauses[1]).toEqual(routes[i].path.at(-2)!.clauses[1]);
    expect(result.state.cards.find(card => card.instanceId === opening.remaining.main[1].instanceId)?.location.zone).toBe('hand');
    expect(valueOf(replayBranch(read, routes[i].branch, catalog)).state).toEqual(routes[i].state);
    return choice;
  });
  expect(revised.slice(1).map(node => node.choiceOrigin?.nodeId)).toEqual(revised.slice(0, 2).map(node => node.id));
});

it('rejects insertion at a retired replacement despite its old edge to a current choice', () => {
  const { saved, changed, choose, prefix } = choiceBranches();
  const local = valueOf(correctSharedStep(saved, { kind: 'replace', node: choose(changed.branch.tip, 'local') }, 'next', catalog));
  expect(local.branches.map(entry => entry.branch.id)).toEqual([changed.branch.id]);
  const inserted = step(prefix.state, 'node:insert', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:insert' } });
  expect(correctSharedStep(local.archive, { kind: 'insertBefore', target: changed.branch.tip, node: inserted }, 'later', catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'edit-target-unused', nodeId: changed.branch.tip } });
});

it('shares earlier choices in the same clause and keeps selections from the fork onward', () => {
  const { prefix, original, changed, saved, choose } = choiceBranches();
  const pair = (id: NodeId, early: string, mode: string, late: string) => {
    const node = choose(id, mode);
    const select = node.clauses[1];
    const option = (choiceKey: string, optionKey: string) => ({ kind: 'option' as const, choiceKey, optionKey });
    return { ...node, clauses: [node.clauses[0], { ...select, choices: [
      option('early', early), ...select.choices, option('late', late)] }] };
  };
  const first = advance(prefix, pair(original.branch.tip, 'old', 'first', 'left'));
  const before = writeArchive(first.branch, { ...saved, nodes: first.path.map(saveNode) });
  const second = valueOf(forkBranch(readSaved(before), first.branch, alternative, {
    kind: 'choice', nodeId: first.branch.tip, choiceKey: 'mode', alternative: pair(changed.branch.tip, 'old', 'second', 'right'),
  }, catalog));
  const inputs = writeArchive(first.branch, { ...before, nodes: [...first.path, ...second.path].map(saveNode) }, [second.branch]);
  const edited = pair(first.branch.tip, 'new', 'first', 'updated left');
  const fixed = valueOf(correctSharedStep(inputs, { kind: 'replace', node: edited }, '2', catalog));
  const read = readSaved(fixed.archive);
  const choices = fixed.branches.map(({ branch }) => valueOf(replayBranch(read, branch, catalog)).path.at(-1)!.clauses[1].choices);
  expect(choices).toEqual([edited.clauses[1].choices, pair(changed.branch.tip, 'new', 'second', 'right').clauses[1].choices]);
});

it('accepts a shared-prefix correction at a choice source used only as a reference', () => {
  const { saved, original, changed, choose } = choiceBranches();
  const compact = writeArchive(changed.branch, saved);
  const node = choose(original.branch.tip, 'first', 1);
  const revised = valueOf(correctSharedStep(compact, { kind: 'replace', node }, 'next', catalog));
  expect(revised.branches.map(entry => entry.branch.id)).toEqual([changed.branch.id]);
  const outcome = valueOf(replayBranch(readSaved(revised.archive), revised.branches[0].branch, catalog)).path.at(-1)!;
  expect(outcome.clauses).toEqual([node.clauses[0], changed.path.at(-1)!.clauses[1]]);
  const source = revised.steps.find(step => step.previousNodeId === node.id)!;
  expect(outcome.choiceOrigin?.nodeId).toBe(source.nodeId);
});

it('corrects a shared draw after a source-only selection edit and binds to the current source revision', () => {
  const { saved, original, changed, choose } = choiceBranches();
  const local = valueOf(correctSharedStep(saved, { kind: 'replace', node: choose(original.branch.tip, 'local') }, 'local', catalog));
  expect(local.branches.map(entry => entry.branch.id)).toEqual([original.branch.id]);
  const current = valueOf(local.branches[0].replay).path.at(-1)!;
  const fixed = valueOf(correctSharedStep(JSON.parse(JSON.stringify(local.archive)), { kind: 'replace',
    node: { ...current, clauses: choose(current.id, 'local', 1).clauses } }, 'next', catalog));
  expect(fixed.branches).toHaveLength(2);
  const read = readSaved(fixed.archive);
  const source = fixed.branches.find(entry => entry.branch.id === original.branch.id)!.branch;
  const outcome = fixed.branches.find(entry => entry.branch.id === changed.branch.id)!.branch;
  const left = valueOf(replayBranch(read, source, catalog)).path.at(-1)!;
  const right = valueOf(replayBranch(read, outcome, catalog)).path.at(-1)!;
  expect(left.clauses[0]).toEqual(choose(left.id, 'local', 1).clauses[0]);
  expect(right.clauses[0]).toEqual(left.clauses[0]);
  expect(right.clauses[1]).toEqual(changed.path.at(-1)!.clauses[1]);
  expect(right.choiceOrigin?.nodeId).toBe(source.tip);
  expect(outcome.fork).toMatchObject({ nodeId: source.tip, alternativeNodeId: outcome.tip });
});

it('rebinds both sides of a legacy choice after correcting its shared prefix', () => {
  const { saved, prefix, original, changed } = choiceBranches();
  const legacy = { ...saved, nodes: saved.nodes.map(({ executable: { choiceOrigin, ...executable }, historical }) =>
    ({ executable, historical })) };
  const revised = valueOf(correctSharedStep(legacy, { kind: 'replace', node: prefix.path[0] }, '2', catalog));
  const first = revised.branches.find(entry => entry.branch.id === original.branch.id)!;
  const second = revised.branches.find(entry => entry.branch.id === changed.branch.id)!;
  expect(second.branch.fork).toMatchObject({ nodeId: first.branch.tip, alternativeNodeId: second.branch.tip });
  const read = readSaved(revised.archive);
  for (const { branch, replay } of revised.branches) {
    expect(valueOf(replayBranch(read, branch, catalog))).toEqual(valueOf(replay));
  }
  expect(valueOf(second.replay).path.at(-1)?.choiceOrigin?.nodeId).toBe(first.branch.tip);
});

it('keeps independently forked revisions of one branch ID when correcting their common prefix', () => {
  const { prefix, original, saved, changed } = choiceBranches();
  const other = { ...changed.branch, id: original.branch.id, revision: 'parallel' };
  const archive = writeArchive(original.branch, saved, [other]);
  const corrected = valueOf(correctSharedStep(archive, { kind: 'replace', node: prefix.path[0] }, 'next', catalog));
  expect(corrected.branches.map(result => result.branch.revision)).toEqual(['next', 'next@parallel']);
  const read = readSaved(corrected.archive);
  expect(read.index.branches).toHaveLength(4);
  for (const old of [original.branch, other]) {
    expect(replayBranch(read, old, catalog)).toEqual(replayBranch(readSaved(archive), old, catalog));
  }
  for (const { branch, replay } of corrected.branches) {
    expect(valueOf(replayBranch(read, branch, catalog))).toEqual(valueOf(replay));
  }
});

it('checks the same sampled draw at the replacement and at a descendant window fork', () => {
  const { original, changed, choose, records, saved, opening } = choiceBranches();
  const window = { kind: 'window', nodeId: changed.branch.tip, windowId: changed.state.window!.id } as const;
  const third = passWindow(valueOf(forkBranch(readSaved(saved), changed.branch,
    { id: 'branch:third', revision: '1' }, window, catalog)));
  const archive = writeArchive(original.branch, { ...records,
    nodes: [...records.nodes, ...third.path.map(saveNode)] }, [changed.branch, third.branch]);
  const read = readSaved(archive);
  for (const branch of archive.branches) expect(replayBranch(read, branch, catalog).ok).toBe(true);
  const nodes = archive.nodes.map(record => record.executable.id !== changed.branch.tip ? record : {
    ...record, executable: { ...record.executable, clauses: [clause('draw', 'procedure', {
      kind: 'draw', player: 'self', results: [{ kind: 'sampled', instanceId: opening.remaining.main[1].instanceId }],
    }), ...record.executable.clauses.slice(1)] },
  });
  const damaged = readSaved({ ...archive, nodes });
  expect(replayBranch(damaged, original.branch, catalog).ok).toBe(true);
  const rejected = [changed, third].map(({ branch }) => replayBranch(damaged, branch, catalog));
  for (const result of rejected) expect(result).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', nodeId: changed.branch.tip } });
  expect(rejected[1]).toEqual(rejected[0]);
  expect(forkBranch(damaged, third.branch, { id: 'branch:fourth', revision: '1' }, window, catalog).ok).toBe(false);
  expect(forkBranch(damaged, changed.branch, { id: 'branch:fourth', revision: '1' },
    { kind: 'choice', nodeId: changed.branch.tip, choiceKey: 'mode',
      alternative: choose('node:fourth', 'fourth', 1) }, catalog)).toMatchObject(rejected[0]);
  const legacyNodes = nodes.map(({ historical, executable: { choiceOrigin, ...executable } }) => ({ historical, executable }));
  const legacy = readSaved({ ...archive, nodes: legacyNodes });
  expect(replayBranch(legacy, third.branch, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', nodeId: changed.branch.tip } });
  const compact = writeArchive(original.branch, { ...records, nodes }, [third.branch]);
  expect(replayBranch(readSaved(compact), third.branch, catalog)).toMatchObject(rejected[0]);
  const oldRecords = archive.nodes.map(({ historical, executable: { choiceOrigin, ...executable } }) => ({ historical, executable }));
  const old = readSaved({ ...archive, nodes: oldRecords });
  const migrated = valueOf(replayBranch(old, third.branch, catalog));
  const roundTrip = writeArchive(original.branch, { ...records,
    nodes: [...original.path, ...migrated.path].map(saveNode) }, [migrated.branch]);
  expect(roundTrip.nodes.find(node => node.executable.id === changed.branch.tip)?.executable.choiceOrigin)
    .toEqual({ nodeId: original.branch.tip, choiceKey: 'mode', clauseKey: 'select' });
  expect(valueOf(replayBranch(readSaved(roundTrip), third.branch, catalog)).state).toEqual(third.state);
});

it('binds both roots of a first-move choice to the same opening during writing and replay', () => {
  const { original, changed, choose, records, opening } = choiceBranches(true);
  const other = { ...opening, id: 'other', hand: opening.hand.map(entry => ({ ...entry, use: 'available' as const })) };
  const otherNode = choose('node:other-root', 'first');
  const otherBranch: Branch = { ...original.branch, id: 'branch:other', openingId: other.id, tip: otherNode.id };
  const entries = { ...records, openings: [opening, other], nodes: [...records.nodes, saveNode(otherNode)] };
  const wrong = { ...changed.branch, openingId: other.id };
  expect(createRouteArchive(original.branch, entries, [wrong, otherBranch])).toMatchObject({
    ok: false, diagnostic: { code: 'root-opening-mismatch' } });
  expect(createRouteArchive(wrong, entries, [otherBranch, original.branch])).toMatchObject({
    ok: false, diagnostic: { code: 'root-opening-mismatch' } });
  const saved = writeArchive(original.branch, entries, [changed.branch, otherBranch]);
  const read = readSaved(saved);
  expect(valueOf(replayBranch(read, changed.branch, catalog)).state.reserved).toHaveLength(3);
  expect(valueOf(replayBranch(read, otherBranch, catalog)).state.reserved).toHaveLength(0);
  const forged = { ...changed.branch, fork: { ...changed.branch.fork!, nodeId: otherNode.id } };
  const forgedNodes = saved.nodes.map(record => record.executable.id !== forged.tip ? record : {
    ...record, executable: { ...record.executable, choiceOrigin: { ...record.executable.choiceOrigin!, nodeId: otherNode.id } },
  });
  for (const nodes of [saved.nodes, forgedNodes]) {
    const altered = readSaved({ ...saved, nodes, branches: [original.branch, forged, otherBranch] });
    expect(replayBranch(altered, forged, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'root-opening-mismatch' } });
    for (const branch of [original.branch, otherBranch]) expect(replayBranch(altered, branch, catalog).ok).toBe(true);
  }
});

it('isolates missing original ancestry and rejects a choice binding between two intact different parents', () => {
  const { original, changed, records, saved, prefix } = choiceBranches();
  const originalTip = original.path.at(-1)!;
  const parent = { ...prefix.path.at(-1)!, id: 'node:other-pass' as const };
  const independent = { ...original.branch, id: 'branch:parent' as const, tip: parent.id };
  const complete = writeArchive(original.branch, { ...records, nodes: [...records.nodes, saveNode(parent)] },
    [changed.branch, independent]);
  for (const parentId of ['node:missing', parent.id] as const) {
    const nodes = complete.nodes.map(record => record.executable.id !== originalTip.id ? record
      : { ...record, executable: { ...record.executable, parentId } });
    const read = valueOf(readArchive({ ...complete, nodes }));
    const source = replayBranch(read, original.branch, catalog);
    const replacement = replayBranch(read, changed.branch, catalog);
    if (parentId === 'node:missing') {
      expect(source).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', detail: parentId } });
      expect(replacement).toEqual(replayBranch(readSaved(saved), changed.branch, catalog));
    } else {
      expect(source.ok).toBe(true);
      expect(replacement).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
    }
  }
  const damagedAncestry = complete.nodes.map(record => {
    if (record.executable.id === parent.id) return { ...record, executable: { ...parent, parentId: 'node:missing' } };
    if (record.executable.id === originalTip.id) return { ...record, executable: { ...originalTip, parentId: parent.id } };
    return record;
  });
  const read = valueOf(readArchive({ ...complete, nodes: damagedAncestry }));
  expect(replayBranch(read, original.branch, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(replayBranch(read, changed.branch, catalog).ok).toBe(true);
});

it('rejects duplicate branch revisions, opening IDs and deck revisions before writing', () => {
  const { entries, route } = enterRoute();
  for (const [records, branches, path] of [
    [entries, [route.branch], ['index', 'branches', 1, 'revision']],
    [{ ...entries, openings: [...entries.openings, ...entries.openings] }, [], ['index', 'openingIds', 1]],
    [{ ...entries, decks: [...entries.decks, ...entries.decks] }, [], ['index', 'decks', 1, 'revision']],
  ] as const) {
    expect(createRouteArchive(route.branch, records, branches)).toMatchObject({
      ok: false, diagnostic: { code: 'duplicate-id', path } });
  }
});

it('checks the exact deck revision of every opening including an unused opening', () => {
  const { entries, route } = enterRoute();
  const opening = entries.openings[0];
  const extra = { ...opening, id: 'other', deck: { ...opening.deck, revision: 'absent' } };
  const records = { ...entries, openings: [opening, extra] };
  expect(createRouteArchive(route.branch, records)).toMatchObject({ ok: false,
    diagnostic: { code: 'missing-entry', path: ['openings', 1, 'deck'] } });
  const decks = [...entries.decks, { ...entries.decks[0], revision: extra.deck.revision }];
  const next = { ...route.branch, revision: 'next', openingId: extra.id, criticalWindows: [], tip: 'node:new' as const };
  const previous = entries.nodes[0].executable;
  const node = step(createInitialState(extra), next.tip, { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:new' } });
  const archive = writeArchive(route.branch, { ...records, decks, nodes: [saveNode(previous), saveNode(node)] }, [next]);
  const read = readSaved(archive);
  expect(read.index.decks).toHaveLength(2);
  for (const branch of archive.branches) expect(replayBranch(read, branch, catalog).ok).toBe(true);
});
