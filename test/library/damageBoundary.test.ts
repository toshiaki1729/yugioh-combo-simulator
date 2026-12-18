import { expect, it } from 'vitest';
import { branchKey } from '../../src/core';
import { encodeLibrary, openSavedBranch, readLibrary, recordKey, viewSavedRevision }
  from '../../src/library';
import { addBookRevision, commitBareProcedure, commitBookAction, commitBookDraft, commitMoveDraft,
  commitPlayerAction, recordLanding, type BareProcedure } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { definition, withEffects } from '../moves/draftScene';
import { db, monster, scene } from '../moves/scene';
import { complete, fromSession, hand, manual, pay } from '../moves/selectionScene';
import { roundTrip } from './roundTrip';

const refused = { kind: 'refusal', diagnostic: { code: 'route-edit-unavailable' } };

it('locks the route before a declaration can use a missing, previously unused indexed card', () => {
  const start = fromSession(scene());
  const saved = roundTrip(start.book, start.session.catalog);
  const unused = 90006;
  const key = recordKey('card', saved.id, String(unused));
  const { [key]: absent, ...records } = saved.records;
  expect(absent).toBeDefined();
  const declare = manual(start.session, [
    { kind: 'declareName', player: 'self', historyKey: 'name', konamiId: unused },
  ]);
  expect(commitBookDraft(start, declare, db.search).kind).toBe('complete');
  const library = readLibrary(records);
  const [route] = library.routes;
  const opened = valueOf(openSavedBranch(route, start.ref.id, db.getCard));
  expect(opened.session.state).toEqual(start.session.state);
  expect(commitBookDraft(opened, declare, db.search)).toMatchObject(refused);
  expect(commitMoveDraft(opened.session, declare, db.search)).toMatchObject(refused);
  expect(commitBookAction(opened, () => { throw Error('Unexpected composition'); }))
    .toMatchObject({ ok: false, diagnostic: refused.diagnostic });
  expect(commitPlayerAction(opened.session, [() => { throw Error('Unexpected action step'); }]))
    .toMatchObject({ ok: false, diagnostic: refused.diagnostic });
  const summon: BareProcedure = { kind: 'normal', materials: [], destination: monster(0),
    card: start.session.opening.hand[0].card.instanceId };
  expect(commitBareProcedure(start.session, summon).ok).toBe(true);
  expect(commitBareProcedure(opened.session, summon))
    .toMatchObject({ ok: false, diagnostic: refused.diagnostic });
  expect(library.problems.some(problem => problem.path.includes(key))).toBe(true);
  expect(library.problems).toContainEqual(expect.objectContaining({
    code: 'route-edit-unavailable', path: ['records', recordKey('route', saved.id)],
  }));
  expect(valueOf(encodeLibrary(library))).toEqual(records);
});

it('refuses an evidence-only discard before a filtered catalog can make its replacement unique', () => {
  const replacement = definition([], { konamiId: 90006, effectKey: 'replacement',
    timing: { opportunity: 'continuous', phases: ['main1'] },
    discardReplacement: { to: 'banished', face: 'up', evidenceId: 'evidence' } });
  const other = { ...replacement, konamiId: 90007 };
  const session = withEffects(scene(), replacement, other);
  const start = fromSession(session);
  const discard = manual(session, [{
    kind: 'move', reason: 'discard', cause: 'cost',
    card: { instanceId: session.opening.hand[0].card.instanceId, location: hand },
    to: { zone: 'banished', player: 'self', face: 'up' },
    replacedBy: { cause: 'effect', evidenceId: 'evidence' },
  }]);
  expect(commitBookDraft(start, discard)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'replacement-evidence-missing' },
  });
  const unique = fromSession(withEffects(scene(), replacement));
  expect(commitBookDraft(unique, discard).kind).toBe('complete');
  const saved = roundTrip(start.book, session.catalog);
  const records = { ...saved.records, [recordKey('card', saved.id, String(other.konamiId))]: '{}' };
  const library = readLibrary(records);
  const opened = valueOf(openSavedBranch(library.routes[0], start.ref.id, db.getCard));
  expect(commitBookDraft(opened, discard)).toMatchObject(refused);
  expect(commitMoveDraft(opened.session, discard)).toMatchObject(refused);
  expect(valueOf(encodeLibrary(library))).toEqual(records);
});

it('reports unrelated malformed records without locking the route that shares their scope', () => {
  const start = fromSession(scene());
  const saved = roundTrip(start.book, start.session.catalog);
  const unrelated = recordKey('card', saved.id, '99999');
  const library = readLibrary({ ...saved.records, [unrelated]: ' {' });
  expect(library.problems.some(problem => problem.path.includes(unrelated))).toBe(true);
  expect(library.problems.some(problem => problem.code === 'route-edit-unavailable')).toBe(false);
  const [route] = library.routes;
  const opened = valueOf(openSavedBranch(route, start.ref.id, db.getCard));
  const edited = complete(opened, manual(opened.session, [pay]));
  const updated = valueOf(encodeLibrary({ ...library, routes: [{ ...route, book: edited.book }] }));
  expect(updated[unrelated]).toBe(' {');
  const reloaded = valueOf(openSavedBranch(readLibrary(updated).routes[0], start.ref.id, db.getCard));
  expect(reloaded.session.state).toEqual(edited.session.state);
  expect(reloaded.session.actions).toHaveLength(1);
});

it('reports both lost node parts when an indexed step is absent and preserves its neighbors', () => {
  const start = fromSession(scene());
  const first = complete(start, manual(start.session, [pay]));
  const next = complete(first, manual(first.session, [pay]));
  const saved = roundTrip(next.book, next.session.catalog);
  const key = recordKey('node', saved.id, first.session.nodes[0].executable.id);
  const { [key]: absent, ...records } = saved.records;
  expect(absent).toBeDefined();
  const library = readLibrary(records);
  expect(library.problems.map(problem => problem.code)).toEqual(expect.arrayContaining([
    'route-edit-unavailable', 'replay-unavailable', 'view-unavailable',
  ]));
  const [route] = library.routes;
  expect(openSavedBranch(route, next.ref.id, db.getCard))
    .toMatchObject({ ok: false, diagnostic: { code: 'replay-unavailable' } });
  const views = valueOf(viewSavedRevision(route, next.ref)).actions.flat();
  expect(views[0]).toMatchObject({ ok: false, diagnostic: { code: 'view-unavailable' } });
  expect(views.slice(1)).toEqual(next.session.nodes.slice(1).map(node =>
    ({ ok: true, value: node.historical })));
  expect(valueOf(encodeLibrary(library))).toEqual(records);
});

it.each([false, true])('locks a route missing a retained revision with card damage = %s', hasCardDamage => {
  const start = fromSession(scene());
  const paid = complete(start, manual(start.session, [pay]));
  const history = valueOf(addBookRevision(paid.book, paid.ref.id));
  const saved = roundTrip(history, paid.session.catalog);
  const old = recordKey('branch', saved.id, branchKey(paid.ref));
  const { [old]: absent, ...remaining } = saved.records;
  expect(absent).toBeDefined();
  const card = recordKey('card', saved.id, '90007');
  const records = hasCardDamage ? { ...remaining, [card]: '{' } : remaining;
  const library = readLibrary(records);
  expect(library.problems.some(problem => problem.path.includes(old))).toBe(true);
  expect(library.problems.some(problem => problem.path.includes(card))).toBe(hasCardDamage);
  expect(library.problems.filter(problem => problem.code === 'route-edit-unavailable')).toHaveLength(1);
  const opened = valueOf(openSavedBranch(library.routes[0], paid.ref.id, db.getCard));
  expect(opened.session.state).toEqual(paid.session.state);
  expect(commitBookDraft(opened, manual(opened.session, [pay]))).toMatchObject(refused);
  expect(recordLanding(paid.session).ok).toBe(true);
  expect(recordLanding(opened.session)).toMatchObject({ ok: false, diagnostic: refused.diagnostic });
  expect(valueOf(encodeLibrary(library))).toEqual(records);
});
