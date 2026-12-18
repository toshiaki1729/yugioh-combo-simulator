import { expect, it } from 'vitest';
import {
  branchKey, createRouteArchive, getArchivedLanding, projectLanding, readArchive, replayBranch,
  type Branch, type Landing, type RouteArchive,
} from '../../src/core';
import {
  BASELINE_BRANCH_ID, getBookArchive, getBookRevision, getRouteArchive, getRouteStatus,
  recordBookLanding, recordLanding, startWindowFork, type BookRevision,
} from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { scene } from './scene';
import { fromSession } from './selectionScene';
import { playBook } from './windowForkScene';

function project(reserved: number[]) {
  const session = scene(undefined, undefined, reserved);
  const editor = valueOf(recordBookLanding(playBook(fromSession(session),
    { kind: 'procedure', procedure: 'normal' },
    { source: session.opening.hand[0].card.instanceId, slot: 0 })));
  const archive = valueOf(getBookArchive(editor.book));
  const baseline = archive.branches[0];
  const replay = valueOf(replayBranch(readSaved(archive), baseline, session.catalog));
  const opponent = projectLanding(replay, baseline, session.catalog, 'opponent');
  return { editor, baseline, opponent, self: editor.session.nodes[0].historical.landing! };
}

// 同じ手順を異なる初手の使用指定で再生し、両視点の保存値を個別に用意する。
const original = project([]);
const revised = project([3]);
const { editor, baseline } = original;
const { catalog, getCard, state } = editor.session;
const point = { kind: 'window', nodeId: baseline.tip, windowId: state.window!.id } as const;
const source = valueOf(getBookRevision(editor.book, BASELINE_BRANCH_ID));

function member(id: Branch['id'], revision: string, landing?: Landing): BookRevision {
  const branch = { ...baseline, id, revision, landingViewer: landing?.viewer,
    fork: id === baseline.id ? null : point };
  return { ...source, branch, landing };
}

const members = [
  source, member(baseline.id, 'second', revised.self),
  member('branch:other', 'first', original.opponent),
  member('branch:other', 'second', revised.opponent),
  member('branch:empty', 'first'),
];

function makeArchive(reverse = false) {
  const revisions = Object.fromEntries(members.map(row => [branchKey(row.branch), row]));
  const book = { ...editor.book,
    revisions: reverse ? Object.fromEntries(Object.entries(revisions).reverse()) : revisions };
  return valueOf(getBookArchive(book));
}

function verify(archive: RouteArchive) {
  const read = readSaved(archive);
  expect(read.nodes).toHaveLength(1);
  expect(valueOf(read.nodes[0].executable)).toEqual(editor.session.nodes[0].executable);
  const view = valueOf(read.nodes[0].historical);
  for (const member of members) {
    const branch = read.branches.map(valueOf).find(row => branchKey(row) === branchKey(member.branch))!;
    expect(getArchivedLanding(view, branch)).toEqual(member.landing);
  }
}

it.each([false, true])('keeps both viewers’ hand use by revision after rebuilding and forking (reverse %s)',
  reverse => {
    const archive = makeArchive(reverse);
    verify(archive);
    const rebuilt = valueOf(createRouteArchive(archive.branches[0], archive,
      archive.branches.slice(1).reverse()));
    verify(rebuilt);
    const fork = valueOf(startWindowFork(rebuilt, baseline, { id: 'branch:new', revision: '1' },
      point, catalog, getCard));
    verify(valueOf(getRouteArchive(fork)));
    const landed = valueOf(recordLanding(fork));
    const extended = valueOf(getRouteArchive(landed));
    verify(extended);
    const read = readSaved(extended);
    const child = valueOf(read.branches.at(-1)!);
    expect(getArchivedLanding(valueOf(read.nodes[0].historical), child)).toEqual(getRouteStatus(landed).landing);
  });

it.each([
  ['missing card', 'missing-entry'], ['non-hand card', 'missing-entry'],
  ['extra card', 'missing-entry'], ['unknown revision', 'missing-entry'],
  ['duplicate', 'duplicate-id'], ['bad use', 'invalid-choice'], ['bad identifier', 'invalid-identifier'],
] as const)('diagnoses a malformed revision hand override (%s) without borrowing the shared use',
  (damage, code) => {
    const archive = makeArchive();
    const refs = archive.nodes[0].historical.landingBranches!;
    const owner = refs.find(ref => ref.id === baseline.id && ref.revision === 'second')!;
    const hand = [...owner.handUse!];
    switch (damage) {
      case 'missing card': hand.pop(); break;
      case 'non-hand card': hand[0] = { ...hand[0],
        instanceId: original.self.cards.find(card => !card.use)!.instanceId }; break;
      case 'extra card': hand.push({ ...hand[0], instanceId: 'instance:missing' }); break;
      case 'unknown revision': owner.revision = 'missing'; break;
      case 'duplicate': hand.push(hand[0]); break;
      case 'bad use': Object.assign(hand[0], { use: 'lost' }); break;
      case 'bad identifier': Object.assign(hand[0], { instanceId: 'missing' }); break;
    }
    owner.handUse = hand;
    const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
    expect(read.diagnostics[0]?.code).toBe(code);
    expect(read.diagnostics[0]?.path).toContain('handUse');
    expect(read.nodes[0].executable.ok).toBe(true);
    const view = read.nodes[0].historical;
    if (!view.ok) return;
    expect(getArchivedLanding(view.value, { ...baseline, revision: 'second' })).toBeUndefined();
    expect(getArchivedLanding(view.value, baseline)).toEqual(original.self);
  });
