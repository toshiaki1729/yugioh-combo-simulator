import { expect } from 'vitest';
import { readArchive, replayBranch, type Branch, type HistoryNode,
  type NodeId, type WindowId } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookAction, commitPlayerAction, createRouteBook, getBookRevision,
  openBookBranch, recordBookLanding, startBookFork, type ActionStep, type BookEditor, type RouteBook } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog } from '../core/helpers/artmageScene';
import { mediusWindow } from '../fixtures/routes/artmageScenario';
import { buildMediusBranches } from '../fixtures/routes/mediusBranches';

const fixture = buildMediusBranches();
export const fixtureCatalog = { ...catalog, evidence: [...new Map([...catalog.evidence, ...fixture.evidence]
  .map(row => [row.id, row])).values()] };
export const lookup = () => undefined;
const read = valueOf(readArchive(fixture));

function substitute<T>(value: T, ids: Map<string, string>): T {
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (typeof item !== 'string') return item;
    if (item.startsWith('instance:slot:')) {
      const [source, index] = JSON.parse(item.slice('instance:slot:'.length));
      return 'instance:slot:' + JSON.stringify([ids.get(source) ?? source, index]);
    }
    return ids.get(item) ?? item;
  }));
}

function handMadeStep({ executable, historical }: HistoryNode, ids: Map<string, string>): ActionStep {
  return context => {
    const { id, nextId, enterField } = context;
    ids.set(executable.id, id);
    const point = executable.lifecycle;
    if ('opens' in point) ids.set(point.opens.id, nextId('window'));
    if (point.kind === 'activate') {
      if (!context.state.chain) ids.set(point.link.chainId, nextId('chain'));
      ids.set(point.link.id, nextId('link'));
    }
    for (const premise of executable.premises) {
      if (premise.kind === 'introduce') {
        for (const card of premise.cards) ids.set(card.instanceId, nextId('instance'));
      }
    }
    for (const op of executable.clauses.flatMap(row => row.operations)) {
      if ('results' in op) {
        for (const result of op.results) if (result.kind === 'unknown') ids.set(result.resultId, nextId('instance'));
      }
      if (op.kind === 'applyRestriction') ids.set(op.restriction.id, nextId('restriction'));
      if ((op.kind === 'summon' || op.kind === 'move') && 'occurrenceId' in op.to && !ids.has(op.to.occurrenceId)) {
        ids.set(op.to.occurrenceId, enterField(substitute(op.card.instanceId, ids)));
      }
    }
    const { lifecycle, versions, premises, clauses, usageTransitions, processing, actor, memo } = substitute(executable, ids);
    if (lifecycle.kind === 'endTurn') throw Error('Unexpected endTurn');
    return { actor, lifecycle, processing, clauses, usageTransitions, premises, memo,
      definitions: versions.definitions, summary: historical.summary, checked: historical.judgment.finding.reason };
  };
}

function recordFixturePath(editor: BookEditor, reference: Branch, ids: Map<string, string>) {
  const played = valueOf(replayBranch(read, reference, fixtureCatalog));
  const suffix = played.path.slice(editor.session.nodes.length);
  for (let i = 0; i < suffix.length;) {
    const start = i++;
    if (suffix[start].lifecycle.kind === 'pass') i++;
    if (suffix[i]?.lifecycle.kind === 'closeChain') i++;
    const steps = suffix.slice(start, i).map(node =>
      handMadeStep(fixture.nodes.find(row => row.executable.id === node.id)!, ids));
    editor = valueOf(commitBookAction(editor, session => commitPlayerAction(session, [steps[0], ...steps.slice(1)])));
  }
  expect(editor.session.state).toEqual(substitute(played.state, ids));
  return valueOf(recordBookLanding(editor));
}

export function makeMediusBook() {
  const baseline = fixture.branches[0];
  const start = valueOf(createRouteBook(fixture.decks[0], fixture.openings[0], fixtureCatalog));
  const ids = new Map<string, string>();
  const opened = valueOf(openBookBranch(start, BASELINE_BRANCH_ID, fixtureCatalog, lookup));
  const baselineEditor = recordFixturePath(opened, baseline, ids);
  const baselineRevision = valueOf(getBookRevision(baselineEditor.book, BASELINE_BRANCH_ID));
  const point = { kind: 'window', nodeId: ids.get(mediusWindow.nodeId) as NodeId,
    windowId: ids.get(mediusWindow.windowId) as WindowId } as const;
  function fork(book: RouteBook, fixtureBranch: Branch) {
    const child = valueOf(startBookFork(book, BASELINE_BRANCH_ID, point, fixtureCatalog, lookup));
    return recordFixturePath(child, fixtureBranch, new Map(ids));
  }
  let book = baselineEditor.book;
  const children = [];
  for (const branch of fixture.branches.slice(1)) {
    const landed = fork(book, branch);
    children.push(landed.ref);
    book = landed.book;
  }
  return { book, baselineEditor, baselineRevision, point, children,
    secondAsh: (current: RouteBook) => fork(current, fixture.branches[1]) };
}
