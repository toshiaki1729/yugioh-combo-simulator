import { expect, it } from 'vitest';
import { branchKey, type NodeId } from '../../src/core';
import { encodeLibrary, openSavedBranch, readLibrary, recordKey } from '../../src/library';
import {
  addBookRevision, annotateBookBranch, compareBookBranch, getBookRevision, listBookRevisions,
  recordBookLanding, restoreBookRevision, startBookFork,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { complete, fromSession, manual, pay } from '../moves/selectionScene';
import { runTerminus } from '../fixtures/trials/terminus';
import { makeAnnotatedMedius } from './medius';
import { roundTrip } from './roundTrip';

const medius = makeAnnotatedMedius();
const saved = roundTrip(medius.book, medius.catalog);
const ogre = medius.children[2].id;
const row = valueOf(getBookRevision(saved.book, ogre));
const expected = valueOf(compareBookBranch(saved.book, ogre));
const warning = { code: 'comparison-incomplete',
  reason: '記録の一部を読み取れないため、読み取れた内容だけを表示しています。' };
const ogrePremise = '相手は《幽鬼うさぎ》を持ち、場のメディウスが発動した①に直接チェーンします。';
const deckPremise = '仮定:「その他」の 1 枚が灰流うらら';
const parentName = '別のサーチ先: 混絶獄神ヴィードリウム';
const path = row.actions.flat();
const activation = path[path.indexOf(expected.after.reply!.nodeId) + 1];

function damage(id: NodeId, part: 'historical' | 'executable', source = saved) {
  const key = recordKey('node', source.id, id);
  const node = JSON.parse(source.records[key]);
  node.value[part] = null;
  const [route] = readLibrary({ ...source.records, [key]: JSON.stringify(node) }).routes;
  return valueOf(compareBookBranch(route.book, ogre));
}

it.each(['historical', 'executable'] as const)(
  'keeps the recorded branch mark but omits the activation premise after %s damage', part => {
    const result = damage(activation, part);
    expect(result.after.reply).toMatchObject({ konamiId: 11708, marked: true });
    expect(result.after.availability.reply).toBe('recorded');
    expect(result.availability.replies).toBe('derived');
    expect(result.replies).toEqual(expected.replies);
    expect(expected.assumptions.after).toEqual([ogrePremise, deckPremise]);
    expect(result.assumptions.after).toEqual([deckPremise]);
    expect(result.after.availability.assumptions).toBe('partial');
    expect(result.after.labels).toContain('手動処理を含む');
    expect(result.differences?.zones).toEqual(expected.differences?.zones);
    expect(result.hand).toEqual(expected.hand);
    expect(result.incomplete).toEqual(warning);
  });

it('keeps the landing manual label without inferring a deck premise from the damaged tip', () => {
  const result = damage(row.branch.tip!, 'executable');
  expect(result.assumptions.after).toEqual([ogrePremise]);
  expect(result.after.labels).toEqual(['手動処理を含む']);
  expect(result.after.availability.labels).toBe('partial');
  expect(result.incomplete).toEqual(warning);
});

it('omits manual labels from an incomplete step on a stopped branch', () => {
  const stopped = valueOf(annotateBookBranch(saved.book, ogre, { kind: 'stop' }));
  const source = roundTrip(stopped, medius.catalog);
  const control = valueOf(compareBookBranch(source.book, ogre));
  expect(control.after.labels).toContain('手動処理');
  const result = damage(row.branch.tip!, 'historical', source);
  expect(result.after.status).toBe('stopped');
  expect(result.after.labels).toEqual([]);
  expect(result.after.availability.labels).toBe('unavailable');
  expect(result.assumptions.after).toEqual([ogrePremise]);
  expect(result.incomplete).toEqual(warning);
});

it('reports no effect for an intact summon policy count without a consumption transition', () => {
  expect(expected.after.usages).toContainEqual(expect.objectContaining({
    subject: expect.objectContaining({ scope: 'cardName', konamiId: 22138, policyKey: 'summon-once' }),
    consumed: 1, effect: undefined, effectAvailability: 'absent',
  }));
});

it('keeps side-specific effect labels and the pinned version name despite unrelated damage', () => {
  const key = recordKey('branch', saved.id, branchKey(medius.children[1]));
  const [route] = readLibrary({ ...saved.records, [key]: ' {' }).routes;
  const result = valueOf(compareBookBranch(route.book, ogre));
  expect(expected.incomplete).toBeUndefined();
  expect(result).toEqual({ ...expected, incomplete: warning,
    availability: { ...expected.availability, replies: 'partial' } });
  expect(result.interruptions.after).toBe('  除去か無効のどちらか1回\r\n  二行目  \n');
  expect(result.opponentDrawCount).toEqual({ before: 0, after: 1 });
  expect(result.comparedRevision).toMatchObject({ ref: result.baseline, name: '版 1' });
  expect(listBookRevisions(route.book, result.baseline!.id)).toMatchObject({ ok: false });
  expect(restoreBookRevision(route.book, result.baseline!)).toMatchObject({ ok: false });
  expect(result.before!.usages?.length).toBeGreaterThan(0);
  expect(result.before!.usages?.every(usage => usage.effect)).toBe(true);
  expect(result.before!.usages?.map(usage => usage.effect))
    .not.toEqual(result.after.usages?.map(usage => usage.effect));
  expect(result.differences!.usages.removed.length).toBeGreaterThan(0);
  expect(result.differences!.usages.removed.every(usage => usage.effect)).toBe(true);
});

it('keeps a missing parent pin without substituting its newer head or recording another landing', () => {
  const { baseline, droll } = runTerminus().second;
  const parent = valueOf(compareBookBranch(droll.book, droll.ref, 'parent'));
  const advanced = valueOf(addBookRevision(droll.book, baseline.ref.id));
  const { records, id } = roundTrip(advanced, droll.session.catalog);
  const key = recordKey('branch', id, branchKey(parent.baseline!));
  const damaged = { ...records, [key]: ' {' };
  const library = readLibrary(damaged);
  const [route] = library.routes;
  const editor = valueOf(openSavedBranch(route, droll.ref.id, droll.session.getCard));
  expect(recordBookLanding(editor)).toMatchObject({
    ok: false, diagnostic: { code: 'route-edit-unavailable' },
  });
  const result = valueOf(compareBookBranch(route.book, droll.ref, 'parent'));
  expect(result.missingLanding?.code).toBe('comparison-revision-unavailable');
  expect(result.incomplete).toEqual(warning);
  expect(result.comparedRevision).toMatchObject({ role: 'parent',
    ref: { ...baseline.ref, tip: baseline.session.nodes.at(-1)!.executable.id },
    diagnostic: { code: 'comparison-revision-unavailable' } });
  expect(result.comparedRevision?.branchName).toBeUndefined();
  expect(result.availability.reference).toBe('recorded');
  expect(result.availability.differences).toBe('unavailable');
  expect(result.baseline).toEqual(parent.baseline);
  expect(result.before).toBeUndefined();
  expect(result.after).toEqual(parent.after);
  expect(result.differences).toBeUndefined();
  expect(result.hand).toBeUndefined();
  expect(valueOf(compareBookBranch(route.book, droll.ref)).differences).toBeDefined();
  expect(valueOf(encodeLibrary(library))).toEqual(damaged);
});

it('uses the readable pinned landing even if a newer parent head is unavailable', () => {
  const { baseline, droll } = runTerminus().second;
  const parent = valueOf(compareBookBranch(droll.book, droll.ref, 'parent'));
  const advanced = valueOf(addBookRevision(droll.book, baseline.ref.id));
  const head = valueOf(getBookRevision(advanced, baseline.ref.id));
  const { records, id } = roundTrip(advanced, droll.session.catalog);
  const key = recordKey('branch', id, branchKey(head.branch));
  const [route] = readLibrary({ ...records, [key]: ' {' }).routes;
  const result = valueOf(compareBookBranch(route.book, droll.ref, 'parent'));
  expect(result.comparedRevision).toEqual(parent.comparedRevision);
  expect(result.comparedRevision).toMatchObject({ role: 'parent', branchName: parentName,
    ordinal: 2, name: '版 2', ref: { ...baseline.ref, tip: baseline.session.nodes.at(-1)!.executable.id } });
  expect(result.before?.landing).toEqual(parent.before?.landing);
  expect(result.before?.landing?.interruptionDetails).toEqual(['墓地のメセナ②']);
  expect(result.before?.availability.breakdown).toBe('unavailable');
  expect(result.before?.restrictionSources).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: '神芸学都アルトメギア', availability: 'derived' }),
  ]));
  expect(result.after.restrictionSources?.map(source => source.name))
    .toEqual(['ドロール＆ロックバード', 'ドロール＆ロックバード', '神芸学徒 ファインメルト']);
  expect(result.interruptions).toEqual({ before: undefined, after: 'なし（メセナを温存）' });
  expect(result.differences?.zones.map(row => row.zone).sort()).toEqual(['graveyard', 'hand']);
  expect(result.differences).toEqual(parent.differences);
  expect(result.baselineChanged).toBeUndefined();
  expect(result.missingLanding).toBeUndefined();
  expect(result.incomplete).toEqual(warning);
});

it('keeps the pinned comparison if an earlier parent revision no longer establishes its number', () => {
  const { droll } = runTerminus().second;
  const parent = valueOf(compareBookBranch(droll.book, droll.ref, 'parent'));
  const pin = parent.baseline!;
  const { previousRevision } = valueOf(getBookRevision(droll.book, pin)).branch;
  expect(previousRevision).toBeDefined();
  const { records, id } = roundTrip(droll.book, droll.session.catalog);
  const key = recordKey('branch', id, branchKey({ id: pin.id, revision: previousRevision! }));
  const [route] = readLibrary({ ...records, [key]: ' {' }).routes;
  const result = valueOf(compareBookBranch(route.book, droll.ref, 'parent'));
  expect(result.incomplete).toEqual(warning);
  expect(result.missingLanding).toBeUndefined();
  expect(result.comparedRevision).toMatchObject({ ref: pin, role: 'parent', branchName: parentName,
    diagnostic: { code: 'comparison-number-unavailable',
      reason: '以前の版を読み取れないため、比較元の版の番号を確認できません。' } });
  expect(result.comparedRevision?.name).toBeUndefined();
  expect(result.before).toEqual(parent.before);
  expect(result.differences).toEqual(parent.differences);
});

function makeNestedFork() {
  const session = scene();
  const paid = complete(fromSession(session), manual(session, [pay]));
  const baseline = valueOf(recordBookLanding(paid));
  const point = { kind: 'window' as const, nodeId: paid.session.nodes[0].executable.id,
    windowId: paid.session.state.window!.id };
  const { catalog, getCard } = session;
  const parent = valueOf(startBookFork(baseline.book, baseline.ref.id, point, catalog, getCard));
  const child = valueOf(startBookFork(parent.book, parent.ref.id, point, catalog, getCard));
  const landed = valueOf(recordBookLanding(child));
  const { id, records } = roundTrip(landed.book, catalog);
  return { id, records, point, parent, child };
}

it('distinguishes an unlanded parent pin from a missing revision on a damaged route', () => {
  const { id, records, point, parent, child } = makeNestedFork();
  const key = recordKey('card', id, '90006');
  expect(records[key]).toBeDefined();
  const [route] = readLibrary({ ...records, [key]: '{' }).routes;
  const result = valueOf(compareBookBranch(route.book, child.ref, 'parent'));
  expect(result.incomplete).toEqual(warning);
  expect(result.comparedRevision).toMatchObject({ role: 'parent', ordinal: 1,
    ref: { ...parent.ref, tip: point.nodeId } });
  expect(result.comparedRevision?.diagnostic).toBeUndefined();
  expect(result.before?.availability.landing).toBe('absent');
  expect(result.missingLanding?.code).toBe('comparison-no-landing');
  expect(result.differences).toBeUndefined();
  expect(valueOf(compareBookBranch(route.book, child.ref)).differences?.zones).toEqual([]);
});

it('marks only the route missing its indexed card and ignores unreferenced malformed records', () => {
  const { id, records, child } = makeNestedFork();
  const library = readLibrary(records);
  const [original] = library.routes;
  const other = { ...original, id: 'other' };
  const both = valueOf(encodeLibrary({ ...library, routes: [original, other] }));
  const missing = recordKey('card', id, '90006');
  const orphan = recordKey('card', other.id, '99999');
  const { [missing]: unused, ...remaining } = both;
  expect(unused).toBeDefined();
  const read = readLibrary({ ...remaining, [orphan]: '{' });
  expect(read.problems.some(problem => problem.path.includes(orphan))).toBe(true);
  expect(read.problems.some(problem => problem.path.includes(missing))).toBe(true);
  expect(read.problems.some(problem => problem.code === 'card-unavailable')).toBe(false);
  const compare = (key: string) => valueOf(compareBookBranch(
    read.routes.find(route => route.id === key)!.book, child.ref));
  const healthy = compare(other.id);
  expect(healthy.incomplete).toBeUndefined();
  expect(healthy.before?.status).toBe('landed');
  expect(healthy.after.status).toBe('landed');
  expect(healthy.differences?.zones).toEqual([]);
  expect(compare(id)).toEqual({ ...healthy, incomplete: warning });
});
