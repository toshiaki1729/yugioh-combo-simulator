import { expect, it } from 'vitest';
import { branchKey, type BranchId } from '../../src/core';
import {
  BASELINE_BRANCH_ID, MAX_INTERRUPTION_LENGTH, annotateBookBranch, compareBookBranch, createRouteBook, getBookRevision,
  prepareActionEdit, publishActionEdit, restoreBookRevision, startActionEdit,
  openBookBranch, readBookOutcome, recordBookLanding, saveRouteGoals, startBookFork, undoBookAction, viewBookRevision,
  type BookEditor, type BookRevision, type GoalAlternative, type RouteBook,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { broadbull, catalog, rat, suen, wildbow } from '../fixtures/routes/zoodiacScenario';
import { medius } from '../fixtures/routes/artmageScenario';
import { makeMediusBook } from './bookMedius';
import { activateResponse, checkLanding, openFixtureBook, playBook } from './windowForkScene';
import { instance, play } from './routeChoices';
import { clause, definition, withEffects } from './draftScene';
import { scene } from './scene';

const choose = (konamiId: number, zone: GoalAlternative['zone']) => ({
  konamiId, zone, count: 1, cardName: catalog.cards.find(card => card.konamiId === konamiId)!.name,
});
const goals = [{ name: '理想', conditions: [{ alternatives: [choose(broadbull, 'field')] },
  { alternatives: [choose(suen, 'hand')] }] }, { name: '妥協', conditions: [
  { alternatives: [choose(wildbow, 'field'), choose(broadbull, 'field')] }] }];
const open = (book: RouteBook, id: BranchId = BASELINE_BRANCH_ID) =>
  valueOf(openBookBranch(book, id, catalog, () => undefined));
const compare = (book: RouteBook, id: BranchId) => valueOf(compareBookBranch(book, id));
const resolution = { kind: 'resolution' } as const;

function landAshReply(editor: BookEditor) {
  const ash = activateResponse(editor, 'node:send', 12950);
  return checkLanding(playBook(playBook(ash, resolution), resolution));
}

it('retains a baseline breakdown written after a reply landed across undo and re-entry', () => {
  const reply = landAshReply(checkLanding(openFixtureBook(buildZoodiacSuenRoute(), catalog)));
  const noted = valueOf(annotateBookBranch(reply.book, BASELINE_BRANCH_ID, { kind: 'breakdown', text: 'A' }));
  const original = valueOf(getBookRevision(noted, BASELINE_BRANCH_ID));
  const pinned = compare(noted, reply.ref.id);
  const undone = valueOf(undoBookAction(open(noted)));
  const reentered = checkLanding(playBook(undone, resolution, { cards: { add: instance(undone.session, suen) } }));
  for (const head of [undone, reentered]) {
    const result = compare(head.book, reply.ref.id);
    expect(result).toMatchObject({ baseline: pinned.baseline, baselineChanged: true, interruptions: { before: 'A' } });
    expect(result.before?.landing).toEqual(pinned.before?.landing);
    expect(valueOf(getBookRevision(head.book, original.branch))).toEqual(original);
    expect(valueOf(getBookRevision(head.book, head.ref)).branch.notes?.interruptionDetails ?? []).toEqual([]);
  }
  expect(valueOf(getBookRevision(reentered.book, reentered.ref)).landing?.interruptionDetails).toEqual([]);
});

it('keeps both replies pinned to their own breakdowns before and after undoing and re-entering an Xyz Summon', () => {
  let prefix = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  while (prefix.session.nodes.at(-1)!.executable.id !== 'node:close-send') prefix = valueOf(undoBookAction(prefix));
  const note = (editor: BookEditor, text: string) => open(valueOf(annotateBookBranch(editor.book,
    BASELINE_BRANCH_ID, { kind: 'breakdown', text })));
  const summon = (editor: BookEditor) => playBook(editor, { kind: 'procedure', procedure: 'xyz' }, {
    source: instance(editor.session, wildbow), slot: 0, cards: { 'xyz-summon': instance(editor.session, rat) } });
  const first = landAshReply(note(checkLanding(prefix), 'Before Xyz'));
  const advanced = checkLanding(summon(open(first.book)));
  expect(valueOf(getBookRevision(advanced.book, advanced.ref)).landing?.interruptionDetails).toEqual([]);
  const second = landAshReply(note(advanced, 'After Xyz'));
  const undone = valueOf(undoBookAction(open(second.book)));
  const reentered = checkLanding(summon(undone));
  for (const head of [undone, reentered]) {
    for (const [reply, text] of [[first, 'Before Xyz'], [second, 'After Xyz']] as const) {
      const result = compare(head.book, reply.ref.id);
      const pinned = compare(reply.book, reply.ref.id);
      expect(result).toMatchObject({ baseline: pinned.baseline, baselineChanged: head !== undone || reply !== first,
        interruptions: { before: text } });
      expect(result.before?.landing).toEqual(pinned.before?.landing);
    }
    expect(valueOf(getBookRevision(head.book, head.ref)).branch.notes?.interruptionDetails ?? []).toEqual([]);
  }
  expect(valueOf(getBookRevision(reentered.book, reentered.ref)).landing?.interruptionDetails).toEqual([]);
});

it('reaches ideal on Zoodiac, compromise on an Ash reply, and shows a stopped second reply at the same window', () => {
  const fixture = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const baseline = checkLanding(open(valueOf(saveRouteGoals(fixture.book, goals))));
  const text = '  除去か無効のどちらか1回\r\n  二行目  \n';
  const first = activateResponse(baseline, 'node:send', 12950);
  const negated = playBook(playBook(first, resolution), resolution);
  const bow = playBook(negated, { kind: 'procedure', procedure: 'xyz' }, { source: instance(negated.session, wildbow),
    slot: 0, cards: { 'xyz-summon': instance(negated.session, rat) } });
  const success = checkLanding(bow);
  const annotated = valueOf(annotateBookBranch(success.book, BASELINE_BRANCH_ID, { kind: 'breakdown', text }));
  const afterNote = valueOf(annotateBookBranch(annotated, success.ref.id, { kind: 'breakdown', text: '  1 回\n' }));
  const marked = valueOf(annotateBookBranch(afterNote, success.ref.id, { kind: 'mark', marked: true }));
  const second = activateResponse(open(marked, success.ref.id), 'node:send', 12950);
  expect(valueOf(getBookRevision(second.book, second.ref)).parent?.id).toBe(success.ref.id);
  const stopped = valueOf(annotateBookBranch(second.book, second.ref.id, { kind: 'stop', reason: 'ここまで' }));
  const before = JSON.stringify(stopped);
  expect(JSON.parse(before)).toStrictEqual(stopped);
  const result = compare(stopped, success.ref.id);
  expect(result.goals.before?.highest?.name).toBe('理想');
  expect(result.goals.after?.highest?.name).toBe('妥協');
  expect(result.goals.after?.tiers[0].unmet).toHaveLength(2);
  expect(result.interruptions).toEqual({ before: text, after: '  1 回\n' });
  expect(result.baselineChanged).toBe(false);
  expect(result.after.reply).toMatchObject({ marked: true, konamiId: 12950, nodeId: 'node:send', windowId: 'window:send' });
  expect(result.after.usages).toContainEqual(expect.objectContaining({ player: 'opponent', playerLabel: '相手' }));
  expect(result.differences?.usages?.added).toContainEqual(expect.objectContaining({ player: 'opponent', playerLabel: '相手' }));
  expect(result.followUps.after?.cards.some(card => card.identity.kind === 'known' && card.identity.konamiId === wildbow)).toBe(true);
  const stoppedResult = compare(stopped, second.ref.id);
  expect(stoppedResult.replies.map(row => [row.status, row.marked, row.evaluation?.highest?.name]))
    .toEqual([['landed', true, '妥協'], ['stopped', false, undefined]]);
  expect(stoppedResult.stop).toEqual({ label: 'この手順は停止。他の応手は未確認', reason: 'ここまで' });
  for (const unknown of [stoppedResult.after.landing, stoppedResult.goals.after, stoppedResult.hand,
    stoppedResult.differences, stoppedResult.followUps.after, stoppedResult.interruptions.after,
    stoppedResult.opponentDrawCount.after]) expect(unknown).toBeUndefined();
  expect(recordBookLanding(open(stopped, second.ref.id))).toMatchObject({ diagnostic: { code: 'branch-stopped' } });
  expect(JSON.stringify(stopped)).toBe(before);
  const resumed = valueOf(annotateBookBranch(stopped, second.ref.id, { kind: 'resume' }));
  expect(compare(resumed, second.ref.id).after.status).toBe('editing');
  const cleared = valueOf(annotateBookBranch(resumed, success.ref.id, { kind: 'mark', marked: false }));
  expect(compare(cleared, success.ref.id).after.reply?.marked).toBe(false);
  const newBase = valueOf(annotateBookBranch(cleared, BASELINE_BRANCH_ID, { kind: 'breakdown', text: '別の内訳' }));
  expect(compare(newBase, success.ref.id)).toMatchObject({ baselineChanged: false, interruptions: { before: '別の内訳' } });
  const stoppedBase = valueOf(annotateBookBranch(newBase, BASELINE_BRANCH_ID, { kind: 'stop', reason: 'ここまで' }));
  const withStop = compare(stoppedBase, success.ref.id);
  expect(withStop).toMatchObject({ baselineChanged: false, interruptions: { before: '別の内訳' },
    before: { stop: { reason: 'ここまで' } } });
  expect(withStop.before?.landing?.cards).toEqual(result.before?.landing?.cards);
  const changed = valueOf(saveRouteGoals(newBase, [{ name: '墓地', conditions: [{ alternatives: [choose(rat, 'graveyard')] }] }]));
  const viewed = compare(JSON.parse(JSON.stringify(changed)), success.ref.id);
  expect(viewed.goals.after?.tiers.map(row => row.name)).toEqual(['墓地']);
  expect(viewed.after.recordedEvaluation?.highest?.name).toBe('妥協');
  expect(viewed.after.recordedEvaluation?.revision).not.toBe(viewed.goals.after?.revision);
  expect(viewed.before?.recordedEvaluation?.highest?.name).toBe('理想');
  const parent = open(changed);
  const edit = valueOf(startActionEdit(parent, parent.session.actions.length - 1, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, resolution, { cards: { add: instance(edit.session, rat, 3) } })));
  const corrected = valueOf(publishActionEdit(changed, preview));
  const afterCorrection = compare(corrected, success.ref.id);
  const pinned = compare(success.book, success.ref.id);
  expect(afterCorrection).toMatchObject({ baseline: pinned.baseline, baselineChanged: true });
  expect(afterCorrection.before!.landing).toEqual(pinned.before!.landing);
  expect(afterCorrection.interruptions.before).toBe('別の内訳');
  const correctedLanding = checkLanding(open(corrected));
  const correctedNote = valueOf(annotateBookBranch(correctedLanding.book, BASELINE_BRANCH_ID,
    { kind: 'breakdown', text: '訂正後の内訳' }));
  expect(compare(correctedNote, success.ref.id)).toMatchObject({ baseline: pinned.baseline,
    baselineChanged: true, interruptions: { before: '別の内訳' } });
  const older = valueOf(viewBookRevision(changed, success.ref));
  expect(older.landing!.interruptionDetails).toEqual([]);
});

it('uses the restored breakdown or stop when the baseline returns to the pinned actions', () => {
  const baseline = checkLanding(openFixtureBook(buildZoodiacSuenRoute(), catalog));
  const ash = activateResponse(baseline, 'node:send', 12950);
  const branch = checkLanding(playBook(playBook(ash, resolution), resolution));
  const pinned = compare(branch.book, branch.ref.id);
  const text = '  除去か無効のどちらか1回\r\n';
  const noted = valueOf(annotateBookBranch(branch.book, BASELINE_BRANCH_ID, { kind: 'breakdown', text }));
  const stopped = valueOf(annotateBookBranch(noted, BASELINE_BRANCH_ID, { kind: 'stop', reason: 'ここまで' }));
  let book = valueOf(restoreBookRevision(stopped, valueOf(getBookRevision(noted, BASELINE_BRANCH_ID)).branch));
  const restoredNote = compare(book, branch.ref.id);
  expect(restoredNote).toMatchObject({ baseline: pinned.baseline, baselineChanged: false, interruptions: { before: text } });
  expect(restoredNote.before?.stop).toBeUndefined();
  expect(restoredNote.before?.landing).toEqual(pinned.before?.landing);
  book = valueOf(restoreBookRevision(book, valueOf(getBookRevision(stopped, BASELINE_BRANCH_ID)).branch));
  const restoredStop = compare(book, branch.ref.id);
  expect(restoredStop).toMatchObject({ baseline: pinned.baseline, baselineChanged: false,
    interruptions: { before: text }, before: { stop: { reason: 'ここまで' } } });
  expect(restoredStop.before?.landing).toEqual(pinned.before?.landing);
});

it.each([[90001, 'first'], [90005, 'different']])('distinguishes recorded unused resources from a proven response with CID %s', (cid, key) => {
  const id = Number(cid);
  const hand = { side: 'actor', zones: ['hand'], relation: 'effectSource' } as const;
  const discard = clause(String(key), { kind: 'move', selector: hand, cause: 'cost', reason: 'discard', to: 'graveyard' });
  const response = definition([discard], { konamiId: id, effectKey: String(key),
    timing: { phases: ['main1'], opportunity: 'response' }, conditions: [{ kind: 'present', selector: hand, minimum: 1 }] });
  const unused = definition([], { konamiId: id, effectKey: 'open-' + key });
  const start = withEffects(scene([90006, id, 90002, 90003, 90004]), response, unused);
  const catalog = { ...start.catalog, evidence: [{ id: 'evidence', kind: 'application' as const, context: start.deck.context,
    isUnconfirmed: true, premises: [], derivedFrom: [], sourceRevision: '1', url: 'urn:test:goal' }] };
  const book = valueOf(createRouteBook(start.deck, start.opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, start.getCard));
  const ready = playBook(editor, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: instance(start, 90003), slot: 0 });
  const landed = checkLanding(ready);
  const { followUps } = compare(landed.book, landed.ref.id).after;
  expect(followUps?.provenEffects?.map(row => row.effect.effectKey)).toContain(String(key));
  expect(followUps?.unusedEffects?.map(row => row.effect.effectKey)).toContain('open-' + key);
  expect(followUps?.provenEffects?.map(row => row.effect.effectKey)).not.toContain('open-' + key);
});

it('proves a response from a face-up field monster only after it reaches the field', () => {
  const field = { side: 'actor', zones: ['monster'], relation: 'effectSource' } as const;
  const response = definition([], { timing: { phases: ['main1'], opportunity: 'response' },
    conditions: [{ kind: 'present', selector: field, minimum: 1 }] });
  const start = withEffects(scene(), response);
  const book = valueOf(createRouteBook(start.deck, start.opening, start.catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, start.catalog, start.getCard));
  const source = instance(start, 90001);
  const summoned = playBook(editor, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const landed = checkLanding(summoned);
  const effects = compare(landed.book, landed.ref.id).followUps.after;
  expect(effects?.provenEffects?.map(row => row.source.instanceId)).toEqual([source]);
  expect(effects?.unusedEffects?.map(row => row.source.location.zone)).toContain('hand');
});

it('keeps the shared-tip breakdown per revision and rejects the 2001st Unicode character', () => {
  const baseline = checkLanding(openFixtureBook(buildZoodiacSuenRoute(), catalog));
  const node = baseline.session.nodes.at(-1)!.executable;
  const child = valueOf(startBookFork(baseline.book, baseline.ref.id, { kind: 'window', nodeId: node.id,
    windowId: baseline.session.state.window!.id }, catalog, () => undefined));
  const landed = checkLanding(child);
  const text = '𠮷'.repeat(MAX_INTERRUPTION_LENGTH);
  const annotated = valueOf(annotateBookBranch(landed.book, child.ref.id, { kind: 'breakdown', text }));
  expect(compare(annotated, child.ref.id).interruptions).toEqual({ before: baseline.session.nodes.at(-1)!.historical.landing!.interruptionDetails.join('\n'), after: text });
  expect(annotateBookBranch(annotated, child.ref.id, { kind: 'breakdown', text: text + 'a' }))
    .toMatchObject({ diagnostic: { code: 'breakdown-too-long' } });
  expect(annotateBookBranch(annotated, child.ref.id, { kind: 'mark', marked: true }))
    .toMatchObject({ diagnostic: { code: 'no-opponent-reply' } });
  const stopped = valueOf(annotateBookBranch(annotated, child.ref.id, { kind: 'stop' }));
  expect(valueOf(viewBookRevision(stopped, child.ref.id)).landing).toBeUndefined();
  expect(compare(stopped, child.ref.id).stop).toEqual({ label: 'この手順は停止。他の応手は未確認', reason: undefined });
});

it('compares the Medius Ogre graveyard and face-up Extra, preserving unrecorded legacy counts', () => {
  const { book, children, baselineEditor, point } = makeMediusBook();
  const result = children.map(ref => compare(book, ref.id)).find(item => item.after.reply?.konamiId === 11708)!;
  const grave = result.after.landing!.cards.filter(card => card.location.zone === 'graveyard');
  expect(grave).toContainEqual(expect.objectContaining({ identity: { kind: 'known', konamiId: medius } }));
  expect(result.differences?.zones?.map(row => row.zone)).toEqual(expect.arrayContaining(['graveyard', 'extra', 'fieldSpell']));
  expect(result.before!.landing!.cards.find(card => card.instanceId === grave.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === medius)!.instanceId)?.location.zone).toBe('graveyard');
  // 完成形では両側で墓地にある。融合前を着地点にした同じ初手でも、片側だけの差を調べる。
  let earlier = baselineEditor;
  while (earlier.session.actions.length > 3) earlier = valueOf(undoBookAction(earlier));
  const pinned = checkLanding(earlier);
  const ogre = activateResponse(pinned, point.nodeId, 11708);
  const source = instance(ogre.session, medius);
  const destroyed = playBook(ogre, resolution, { options: { destination: 'graveyard' }, cards: { 'identify-source': source } });
  const shorter = checkLanding(playBook(destroyed, resolution, { slot: 0, options: { destination: 'summon' },
    cards: { select: instance(destroyed.session, 22520) } }));
  expect(compare(shorter.book, shorter.ref.id).differences?.zones.find(row => row.zone === 'graveyard')?.added)
    .toContainEqual(expect.objectContaining({ instanceId: source }));
  const original = valueOf(getBookRevision(book, result.baseline!));
  const { opponentDrawCount, negatedEffects, ...legacy } = original.landing!;
  const updated = { ...book, revisions: { ...book.revisions, [branchKey(original.branch)]: { ...original, landing: legacy } } };
  const historical = compare(updated, result.after.ref.id);
  expect(historical.opponentDrawCount.before).toBeUndefined();
  expect(historical.differences?.negatedEffects).toBeUndefined();
  expect(readBookOutcome(book, { ...original, landing: undefined } as BookRevision).evaluation).toBeUndefined();
});
