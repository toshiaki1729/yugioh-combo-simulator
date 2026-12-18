import { expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { branchKey, getArchivedLanding, matchesRecord, type RouteArchive } from '../../src/core';
import { encodeLibrary, openSavedBranch, readLibrary, recordKey, rejudgeSavedRevision } from '../../src/library';
import { listReplacementOwners } from '../../src/library/catalogCards';
import { getBookArchive, recordBookLanding, replayBookRevision, viewBookRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, fineMelt, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { resolveSearch } from '../fixtures/trials/afterChain';
import { activateTerminus, applyNoAdd } from '../fixtures/trials/terminus';
import { droll, openTrial, resolution, terminus, veiler, vidrium } from '../fixtures/trials/trialBook';
import { definition, reference, withEffects } from '../moves/draftScene';
import { db, scene } from '../moves/scene';
import { complete, fromSession, hand, manual } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

function readLanding(archive: RouteArchive) {
  const branch = archive.branches[0];
  const tip = archive.nodes.find(node => node.historical.nodeId === branch.tip)!;
  return getArchivedLanding(tip.historical, branch);
}

it('keeps the saved base facts through a rebuild and reports changed and missing cards', () => {
  const start = fromSession(scene());
  const source = start.session.opening.hand[0].card.instanceId;
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const landed = valueOf(recordBookLanding(summoned));
  const original = valueOf(viewBookRevision(landed.book, landed.ref));
  const saved = roundTrip(landed.book, landed.session.catalog);
  const { book, catalog } = saved;
  const cards = catalog.cards.map(card => db.getCard(card.konamiId)!);
  const rebuilt = createCardDb({ version: 1, generatedAt: 'new-generation',
    specialSummonList: { checkedAt: '2026-12-13', count: 2 },
    cards: cards.filter(card => card.konamiId !== 90002).map(card =>
      card.konamiId === 90001 ? { ...card, monsterTypes: ['special'] } : card) });
  const current = assembleCatalog(cards.map(card => card.konamiId), rebuilt,
    { cards: [], evidence: [] }).catalog;
  expect(current.cards.every(card => card.revision === rebuilt.generatedAt)).toBe(true);
  expect(catalog.cards.every(card => card.revision === db.generatedAt)).toBe(true);
  const report = valueOf(rejudgeSavedRevision(saved, landed.ref, current));
  expect(report.cardChanges).toEqual([
    { konamiId: 90001, kind: 'changed' }, { konamiId: 90002, kind: 'removed' },
  ]);
  const nodeId = summoned.session.nodes[0].executable.id;
  expect(report.blockedAt).toMatchObject({ nodeId, code: 'summon-type-invalid' });
  expect(report.changed.map(change => change.nodeId)).toContain(nodeId);
  expect(valueOf(replayBookRevision(book, landed.ref, catalog, rebuilt.getCard)).state)
    .toEqual(landed.session.state);
  const historical = valueOf(viewBookRevision(book, landed.ref));
  expect(historical.actions[0][0].summary).toEqual(original.actions[0][0].summary);
  expect(historical.landing).toBeDefined();
  expect(historical.landing).toEqual(original.landing);
});

it('reports a newly available deck fact without inventing changed moves or unrelated cards', () => {
  const { book, ref, session } = fromSession(scene());
  const previous = { ...session.catalog,
    cards: session.catalog.cards.filter(card => ![90002, 90005].includes(card.konamiId)) };
  const saved = roundTrip(book, previous);
  const report = valueOf(rejudgeSavedRevision(saved, ref, session.catalog));
  expect(report.cardChanges).toEqual([{ konamiId: 90002, kind: 'added' }]);
  expect(report.changed).toEqual([]);
  expect(report.wordingOnly).toEqual([]);
});

function checkReplacementOwner(hasEffect: boolean) {
  const replacement = definition([], { konamiId: 90006, effectKey: 'replacement',
    timing: { opportunity: 'continuous', phases: ['main1'] },
    discardReplacement: { to: 'banished', face: 'up', evidenceId: 'evidence' } });
  const session = withEffects(scene(), replacement);
  const start = fromSession(session);
  const discarded = complete(start, manual(session, [{
    kind: 'move', reason: 'discard', cause: 'cost',
    card: { instanceId: session.opening.hand[0].card.instanceId, location: hand },
    to: { zone: 'banished', player: 'self', face: 'up' },
    replacedBy: { cause: 'effect', ...(hasEffect && { effect: reference(replacement) }), evidenceId: 'evidence' },
  }]));
  expect(discarded.session.nodes[0].executable.versions.definitions).toEqual([]);
  const saved = roundTrip(discarded.book, session.catalog);
  expect(valueOf(openSavedBranch(saved, discarded.ref.id, db.getCard)).session.state)
    .toEqual(discarded.session.state);

  const key = recordKey('card', saved.id, String(replacement.konamiId));
  const damaged = readLibrary({ ...saved.records, [key]: '{}' });
  const branch = recordKey('branch', saved.id, branchKey(discarded.ref));
  expect(damaged.problems.filter(problem => problem.code === 'card-unavailable'))
    .toMatchObject([{ path: ['records', branch], detail: String(replacement.konamiId) }]);
  expect(openSavedBranch(damaged.routes[0], discarded.ref.id, db.getCard))
    .toMatchObject({ ok: false, diagnostic: { code: 'card-unavailable' } });
  const again = readLibrary(valueOf(encodeLibrary(damaged)));
  expect(again.problems).toEqual(damaged.problems);
  const nodeKey = recordKey('node', saved.id, discarded.session.nodes[0].executable.id);
  const node = JSON.parse(saved.records[nodeKey]);
  node.value.historical = null;
  const partial = readLibrary({ ...saved.records, [key]: '{}', [nodeKey]: JSON.stringify(node) });
  expect(partial.problems.filter(problem => problem.code === 'card-unavailable'))
    .toMatchObject([{ path: ['records', branch], detail: String(replacement.konamiId) }]);

  const rebuilt = { ...saved.catalog, cards: saved.catalog.cards.map(card =>
    card.konamiId === replacement.konamiId ? { ...card, revision: 'new-generation',
      attributes: { ...card.attributes, level: 6 } } : card) };
  expect(valueOf(rejudgeSavedRevision(saved, discarded.ref, rebuilt)).cardChanges)
    .toEqual([{ konamiId: replacement.konamiId, kind: 'changed' }]);
  const current = { ...saved.catalog,
    cards: saved.catalog.cards.filter(card => card.konamiId !== replacement.konamiId) };
  const opening = roundTrip(start.book, session.catalog);
  expect(valueOf(rejudgeSavedRevision(opening, start.ref, current)).cardChanges).toEqual([]);
  const report = valueOf(rejudgeSavedRevision(saved, discarded.ref, current));
  expect(report.cardChanges).toEqual([{ konamiId: replacement.konamiId, kind: 'removed' }]);
  expect(report.blockedAt).toMatchObject({ code: hasEffect ? 'definition-missing' : 'replacement-mismatch' });
}

it('tracks a discard replacement referenced only by the recorded move', () => {
  checkReplacementOwner(true);
});

it('tracks the card behind an evidence-only discard replacement through damage and rejudgment', () => {
  checkReplacementOwner(false);
});

it('indexes only unambiguous current continuous replacements by evidence', () => {
  const owner = definition([], { konamiId: 90006, effectKey: 'replacement',
    timing: { opportunity: 'continuous', phases: ['main1'] },
    discardReplacement: { to: 'banished', face: 'up', evidenceId: 'evidence' } });
  const other = { ...owner, konamiId: 90007 };
  const ambiguous = withEffects(scene(), owner, other).catalog;
  expect(listReplacementOwners(ambiguous)).toEqual([]);
  const { id, records } = roundTrip(fromSession(scene()).book, ambiguous);
  const key = recordKey('card', id, String(other.konamiId));
  const damaged = { ...records, [key]: '{}' };
  expect(valueOf(encodeLibrary(readLibrary(damaged)))).toEqual(damaged);
  const old = { ...ambiguous, cards: ambiguous.cards.map(card => card.konamiId === other.konamiId
    ? { ...card, previousEffects: [other], effects: [definition([], {
        konamiId: other.konamiId, discardReplacement: other.discardReplacement,
      })] }
    : card) };
  expect(listReplacementOwners(old)).toEqual([{ evidenceId: 'evidence', konamiId: owner.konamiId }]);
});

it('retains the catalog reason and archived landing when the current reason is reworded', () => {
  const sessionWithReason = (reason: string) => withEffects(scene(), definition([], {
    activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
      requirement: { kind: 'unsupported', reason } },
  }));
  const session = sessionWithReason('earlier wording');
  const source = session.opening.hand[0].card.instanceId;
  const activation = playBook(fromSession(session), { kind: 'activation', source }, { effect: 'ability' });
  const landed = valueOf(recordBookLanding(playBook(activation, resolution)));
  const original = valueOf(getBookArchive(landed.book));
  const reason = original.nodes[0].historical.judgment.finding.reason;
  expect(reason).toContain('earlier wording');
  expect(readLanding(original)).toBeDefined();
  const saved = roundTrip(landed.book, session.catalog);
  const current = sessionWithReason('revised wording').catalog;
  const report = valueOf(rejudgeSavedRevision(saved, landed.ref.id, current));
  expect(report.changed).toEqual([]);
  expect(report.cardChanges).toEqual([]);
  expect(report.wordingOnly.map(row => row.nodeId)).toEqual([original.nodes[0].executable.id]);
  const [first] = report.wordingOnly;
  expect(first.previous.judgment.finding.reason).toBe(reason);
  expect(first.current.judgment.finding.reason).toContain('revised wording');
  const archived = valueOf(getBookArchive(saved.book));
  expect(archived.nodes[0].historical.judgment.finding.reason).toBe(reason);
  expect(matchesRecord(readLanding(archived), readLanding(original))).toBe(true);
  expect(readLanding(archived)).toEqual(readLanding(original));
});

it('replays the trial search and response with saved definitions and flags a removed response', () => {
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const search = resolveSearch(activateTerminus(start), medius);
  const landed = valueOf(recordBookLanding(applyNoAdd(search)));
  const saved = roundTrip(landed.book, landed.session.catalog);
  const { book, catalog } = saved;
  for (const id of [terminus, vidrium, droll, veiler]) {
    const definition = catalog.cards.find(card => card.konamiId === id);
    expect(definition?.effects.length).toBeGreaterThan(0);
    expect(definition).toEqual(landed.session.catalog.cards.find(card => card.konamiId === id));
  }
  const current = { ...catalog, cards: catalog.cards.filter(card => card.konamiId !== droll) };
  const report = valueOf(rejudgeSavedRevision(saved, landed.ref, current));
  expect(report.cardChanges).toEqual([{ konamiId: droll, kind: 'removed' }]);
  expect(report.blockedAt).toMatchObject({ code: 'definition-missing' });
  expect(report.blockedAt?.reason).toContain('ドロール＆ロックバード');
  const changed = report.changed.find(row => row.nodeId === report.blockedAt?.nodeId)!;
  expect(changed.current.judgment.finding.reason).toBe(report.blockedAt?.reason);
  expect(valueOf(rejudgeSavedRevision(saved, search.ref, current)).cardChanges).toEqual([]);
  const withoutEffect = { ...catalog, cards: catalog.cards.map(card => card.konamiId !== terminus
    ? card : { ...card, previousEffects: [...card.previousEffects ?? [], ...card.effects], effects: [] }) };
  const removed = valueOf(rejudgeSavedRevision(saved, landed.ref, withoutEffect));
  expect(removed.cardChanges).toEqual([]);
  expect(removed.blockedAt).toMatchObject({ code: 'definition-missing',
    nodeId: landed.session.nodes[0].executable.id });
  expect(valueOf(replayBookRevision(book, landed.ref, catalog, () => undefined)).state)
    .toEqual(landed.session.state);
  expect(valueOf(viewBookRevision(book, landed.ref))).toEqual(valueOf(viewBookRevision(landed.book, landed.ref)));
  const baseline = recordKey('branch', saved.id, branchKey(search.ref));
  const [damaged] = readLibrary({ ...saved.records, [baseline]: 'invalid' }).routes;
  expect(valueOf(rejudgeSavedRevision(damaged, landed.ref, current))).toEqual(report);
});

it('names a placeholder-only card from the card data when rechecking a newly unmet condition', () => {
  const start = scene();
  const placeholder = { ...start, catalog: { ...start.catalog, cards: start.catalog.cards.map(card =>
    ({ ...card, name: String(card.konamiId) })) } };
  const session = withEffects(placeholder, definition([]));
  const source = session.opening.hand[0].card.instanceId;
  const activation = playBook(fromSession(session), { kind: 'activation', source }, { effect: 'ability' });
  const saved = roundTrip(activation.book, session.catalog);
  const current = withEffects(placeholder, definition([], {
    conditions: [{ kind: 'present', minimum: 1, selector: { side: 'actor', zones: ['monster'] } }],
  })).catalog;
  const report = valueOf(rejudgeSavedRevision(saved, activation.ref, current, db.getCard));
  expect(report.blockedAt?.code).toBe('activation-condition-unmet');
  expect(report.blockedAt?.reason).toContain('下級');
  expect(report.blockedAt?.reason).not.toContain('90001');
  const ambiguous = withEffects(placeholder, definition([]), definition([], { revision: '2' })).catalog;
  const duplicated = valueOf(rejudgeSavedRevision(saved, activation.ref, ambiguous, db.getCard));
  expect(duplicated.blockedAt?.code).toBe('definition-ambiguous');
  expect(duplicated.blockedAt?.reason).toContain('下級');
  const condition = { kind: 'unsupported', sourceText: 'test', evidenceId: 'evidence' } as const;
  for (const effect of [definition([], { conditions: [condition] }), definition([], {
    timing: { phases: ['main1'], opportunity: 'response', conditional: { opportunity: 'open', condition } },
  })]) {
    const updated = withEffects(placeholder, effect).catalog;
    const review = valueOf(rejudgeSavedRevision(saved, activation.ref, updated, db.getCard));
    expect(review.changed[0].current.judgment.finding.reason).toContain('下級');
  }
  expect(valueOf(viewBookRevision(saved.book, activation.ref)).actions[0][0].summary)
    .toBe(activation.session.nodes[0].historical.summary);
});

it('never presents a replacement for a damaged historical view as an earlier verdict', () => {
  const start = fromSession(scene());
  const source = start.session.opening.hand[0].card.instanceId;
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const saved = roundTrip(summoned.book, summoned.session.catalog);
  const key = recordKey('node', saved.id, summoned.session.nodes[0].executable.id);
  const damaged = JSON.parse(saved.records[key]);
  damaged.value.historical = null;
  const [route] = readLibrary({ ...saved.records, [key]: JSON.stringify(damaged) }).routes;
  expect(rejudgeSavedRevision(route, summoned.ref, saved.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'view-unavailable' },
  });
});
