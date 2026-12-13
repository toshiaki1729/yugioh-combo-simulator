import { beforeAll, expect, it } from 'vitest';
import { getArchivedLanding, replayBranch } from '../../src/core';
import { compareBookBranch, getBookArchive, getBookRevision, openBookBranch, prepareActionEdit,
  publishActionEdit, startActionEdit, type RouteBook } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { graflare, maecenas } from '../fixtures/routes/artmageScenario';
import { findCard, maiden, nervedo, terminus } from '../fixtures/trials/trialBook';
import { runVidrium } from '../fixtures/trials/vidrium';
import { inspectAction, orderTriggers } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';

let trial: ReturnType<typeof runVidrium>;
beforeAll(() => { trial = runVidrium(); }, 15000);

const changes = ['unchanged', 'placement', 'payment', 'remove trigger'] as const;
const cases = (['field', 'reverse'] as const).flatMap(side => changes.map(change => ({ side, change })));

it.each(cases)('T3-R02 shared summon from $side with $change on the completed five-branch book', ({ side, change }) => {
  const { field, reverse, ash, hand, earlyAsh, prefix } = trial;
  const original = structuredClone(ash.book);
  const { catalog, getCard } = ash.session;
  const open = (book: RouteBook, id: typeof field.ref.id) =>
    valueOf(openBookBranch(book, id, catalog, getCard));
  const index = prefix.session.actions.length;
  const edit = valueOf(startActionEdit(open(ash.book, trial[side].ref.id), index, 'replace'));
  const { session } = edit;
  // 1 番には後続でグラフレアが出る。
  const slot = change === 'placement' ? 2 : 0;
  const discard = change === 'payment' ? terminus : maecenas;
  const action = inspectAction(session, { kind: 'specialProcedure' }, question => {
    switch (question.kind) {
      case 'source': return select(instance(session, maiden));
      case 'cards': case 'operand':
        return select(instance(session, question.clauseKey === 'discard' ? discard : nervedo));
      case 'slot': return select(question.candidates.filter(row => row.slot?.zone === 'monster')[slot].id);
      case 'position': return select('attack');
    }
  });
  const order = side === 'field' ? [maiden, nervedo] : [nervedo, maiden];
  if (change === 'remove trigger') order.pop();
  const replacement = orderTriggers(session, action, ...order.map(cid => instance(session, cid)));
  const result = prepareActionEdit(edit, replacement);
  expect(ash.book).toEqual(original);
  if (change === 'remove trigger') {
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'edit-fork-lost' } });
    return;
  }
  const plan = valueOf(result);
  const revised = [field, reverse, ash];
  expect(plan.revised.map(row => row.id).sort()).toEqual(revised.map(row => row.ref.id).sort());
  expect(plan.retained).toEqual([]);
  const book: RouteBook = JSON.parse(JSON.stringify(valueOf(publishActionEdit(ash.book, plan))));
  expect(ash.book).toEqual(original);
  const archive = readSaved(valueOf(getBookArchive(book)));
  expect(archive.diagnostics).toEqual([]);
  for (const line of [hand, earlyAsh]) {
    const opened = open(book, line.ref.id);
    expect(opened.ref).toEqual(line.ref);
    expect(valueOf(getBookRevision(book, opened.ref))).toEqual(valueOf(getBookRevision(original, line.ref)));
    expect(opened.session.state).toEqual(line.session.state);
  }
  const correctedField = valueOf(getBookRevision(book, field.ref.id));
  for (const line of revised) {
    const opened = open(book, line.ref.id);
    expect(opened.ref.revision).not.toBe(line.ref.revision);
    const row = valueOf(getBookRevision(book, opened.ref));
    expect(row.edit?.steps.every(step => step.status === 'replayed')).toBe(true);
    expect(opened.repair).toBeUndefined();
    const replay = valueOf(replayBranch(archive, opened.ref, catalog));
    expect(replay.state).toEqual(opened.session.state);
    const tip = archive.nodes[archive.index.nodeIds.indexOf(replay.branch.tip)];
    expect(row.landing).toBeDefined();
    expect(getArchivedLanding(valueOf(tip.historical), replay.branch)).toEqual(row.landing);
    expect(row.landing?.interruptionDetails).toEqual(line.session.nodes.at(-1)!.historical.landing?.interruptionDetails);
    const nodeId = row.actions[index].at(-1)!;
    const point = book.nodes[nodeId].executable.lifecycle;
    if (point.kind !== 'procedure') throw Error('Missing shared summon');
    expect(point.triggerOrder?.map(trigger => trigger.effect.konamiId))
      .toEqual(line === reverse ? [nervedo, maiden] : [maiden, nervedo]);
    expect(findCard(opened, maiden).location).toMatchObject({ zone: 'monster', slot });
    expect(findCard(opened, nervedo).location).toMatchObject({ zone: 'extra', face: 'up' });
    expect(findCard(opened, discard).location.zone).toBe('graveyard');
    expect(findCard(opened, discard === terminus ? maecenas : terminus).location.zone).toBe('hand');
    expect(findCard(opened, graflare).location.zone).toBe(line === ash ? 'deck' : 'monster');
    if (line !== field) {
      expect(row.parent).toEqual({ id: field.ref.id, revision: correctedField.branch.revision });
      expect(row.landing?.parent).toEqual({ ...row.parent, tip: correctedField.branch.tip });
    }
    if (line === reverse) {
      expect(row.branch.fork).toEqual({ kind: 'decision', decision: 'triggerOrder',
        nodeId, originNodeId: correctedField.actions[index].at(-1) });
      expect(valueOf(compareBookBranch(book, opened.ref, 'parent')).differences?.zones).toEqual([]);
    }
  }
}, 15000);
