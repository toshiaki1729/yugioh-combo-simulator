import { expect, it } from 'vitest';
import { branchKey, type NodeId } from '../../src/core';
import {
  openSavedBranch, readLibrary, recordKey, rejudgeSavedRevision, viewSavedRevision,
} from '../../src/library';
import {
  getBookArchive, getBookRevision, listBookResponsePoints, listWarnedResponsePoints,
  openBookBranch, readBookOutcome, recordLanding, rejudgeBookRevision, replayBookRevision,
  restoreBookRevision, undoPlayerAction,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { definition, withEffects } from '../moves/draftScene';
import { makeDrawHold } from './drawHold';
import { roundTrip } from './roundTrip';

it.each(['original', 'restored without its source'])(
  'stops before the held draw action on every replay path (%s)', kind => {
    const { held, session, sent } = makeDrawHold();
    const { catalog, getCard } = session;
    const book = kind === 'original' ? held.book : valueOf(restoreBookRevision(
      valueOf(restoreBookRevision(held.book, sent.ref)), held.ref));
    const { id, records } = roundTrip(book, catalog);
    const revision = valueOf(getBookRevision(book, held.ref.id));
    const tip = revision.branch.tip!;
    const key = recordKey('node', id, tip);
    const row = JSON.parse(records[key]);
    row.value.historical = null;
    const damaged = { ...records, [key]: JSON.stringify(row) };
    if (kind !== 'original') {
      expect(revision.edit).toBeUndefined();
      delete damaged[recordKey('branch', id, branchKey(held.ref))];
    }
    const [route] = readLibrary(damaged).routes;
    const diagnostic = { code: 'draw-correction-recheck' };
    const callbackIds: NodeId[] = [];
    const replay = replayBookRevision(route.book, held.ref.id, catalog, getCard,
      nodeId => callbackIds.push(nodeId));
    expect(replay).toMatchObject({ ok: false, diagnostic });
    expect(callbackIds).toEqual(held.session.actions.flatMap(action => action.nodeIds));
    expect(callbackIds).not.toContain(tip);
    const [pass] = revision.actions[3];
    expect(pass).not.toBe(tip);
    expect(replayBookRevision(route.book, held.ref.id, catalog, getCard, undefined, tip))
      .toMatchObject({ ok: false, diagnostic });
    const prefix = replayBookRevision(route.book, held.ref.id, catalog, getCard, undefined, pass);
    expect(valueOf(prefix).state).toEqual(held.session.state);
    const saved = valueOf(openSavedBranch(route, held.ref.id, getCard));
    const direct = valueOf(openBookBranch(route.book, held.ref.id, catalog, getCard));
    for (const opened of [saved, direct]) {
      expect(opened.repair).toMatchObject({ firstActionIndex: 3, diagnostic });
      expect(opened.session.state).toEqual(held.session.state);
      expect(valueOf(listBookResponsePoints(opened)).map(point => point.nodeId))
        .not.toContain(tip);
    }
    const stored = valueOf(getBookRevision(route.book, held.ref.id));
    expect(readBookOutcome(route.book, stored).status).toBe('blocked');
    const history = valueOf(viewSavedRevision(route, held.ref.id));
    expect(history.actions[2].every(part => part.ok)).toBe(true);
    expect(history.actions[3].at(-1)).toMatchObject({
      ok: false, diagnostic: { code: 'view-unavailable' },
    });
    const response = definition([], { timing: { opportunity: 'response', phases: ['main1'] } });
    const current = withEffects(session, response).catalog;
    const points = valueOf(listWarnedResponsePoints(route.book, saved.ref, [response.konamiId],
      current, getCard));
    expect(points.map(point => point.nodeId)).toEqual([
      revision.actions[0].at(-1), revision.actions[1].at(-1), revision.actions[2].at(-1),
    ]);
    expect(points.map(point => point.marked)).toEqual([true, true, true]);
    expect(rejudgeSavedRevision(route, held.ref.id, current)).toMatchObject({
      ok: false, diagnostic: { code: 'view-unavailable', reason: expect.stringMatching(/\S/),
        path: ['records', key] },
    });
    expect(rejudgeBookRevision(route.book, held.ref.id, current)).toMatchObject({
      ok: false, diagnostic: { reason: expect.stringMatching(/\S/) },
    });
  });

it('reports the held draw after replay crosses a fork whose opener lost its historical view', () => {
  const { held, session } = makeDrawHold({ shouldForkAfterPayment: true });
  const { id, records } = roundTrip(held.book, session.catalog);
  const { fork } = valueOf(getBookRevision(held.book, held.ref.id)).branch;
  expect(fork?.kind).toBe('window');
  const opener = fork!.nodeId;
  const key = recordKey('node', id, opener);
  const row = JSON.parse(records[key]);
  row.value.historical = null;
  const [route] = readLibrary({ ...records, [key]: JSON.stringify(row) }).routes;
  const opened = valueOf(openSavedBranch(route, held.ref.id, session.getCard));
  expect(opened.session.actions[0].nodeIds).toContain(opener);
  expect(opened.session.state).toEqual(held.session.state);
  expect(opened.repair).toMatchObject({
    firstActionIndex: 3, diagnostic: { code: 'draw-correction-recheck' },
  });
  expect(opened.repair?.forkProblem).toBeUndefined();
});

it('still replays an applied action when only its historical view fails', () => {
  const { sent, session } = makeDrawHold();
  const { catalog, getCard } = session;
  const { id, records } = roundTrip(sent.book, catalog);
  const tip = sent.session.nodes.at(-1)!.executable.id;
  const key = recordKey('node', id, tip);
  const row = JSON.parse(records[key]);
  row.value.historical = null;
  const [route] = readLibrary({ ...records, [key]: JSON.stringify(row) }).routes;
  const callbackIds: NodeId[] = [];
  const replay = replayBookRevision(route.book, sent.ref.id, catalog, getCard,
    nodeId => callbackIds.push(nodeId));
  expect(valueOf(replay).state).toEqual(sent.session.state);
  expect(undoPlayerAction(valueOf(replay))).toBe(valueOf(replay));
  expect(undoPlayerAction(sent.session)).not.toBe(sent.session);
  expect(callbackIds).toEqual(sent.session.actions.flatMap(action => action.nodeIds));
  expect(valueOf(openSavedBranch(route, sent.ref.id, getCard)).session.state).toEqual(sent.session.state);
  expect(valueOf(openBookBranch(route.book, sent.ref.id, catalog, getCard)).session.state)
    .toEqual(sent.session.state);
});

it('looks up a landing diagnostic in the archive even when the session has no evidence', () => {
  const { sent } = makeDrawHold();
  const archive = structuredClone(valueOf(getBookArchive(sent.book)));
  archive.nodes[0].historical.judgment.evidenceIds = ['archive-claim'];
  const evidence = { id: 'archive-claim', kind: 'application' as const, context: sent.book.deck.context,
    url: 'urn:claim', isUnconfirmed: true, sourceRevision: '1', premises: [], derivedFrom: [] };
  Object.assign(evidence, { url: null });
  const value = { ...archive, evidence: [...archive.evidence, evidence] };
  const result = recordLanding({ ...sent.session, catalog: { ...sent.session.catalog, evidence: [] },
    bookContext: { ref: sent.ref, archiveFor: () => ({ ok: true, value }) } });
  expect(result).toMatchObject({ ok: false, diagnostic: {
    code: 'invalid-string', path: ['evidence', archive.evidence.length, 'url'],
  } });
});
