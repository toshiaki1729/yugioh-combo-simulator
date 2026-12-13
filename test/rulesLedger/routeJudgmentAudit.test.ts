import { expect, it } from 'vitest';
import { applyNode, readArchive, recheckRevision, rejudgeBranch, replayBranch,
  type NodeId } from '../../src/core';
import { getBookArchive, listBookResponsePoints, openBookBranch, recordBookLanding,
  previewActionEdit, publishActionEdit, rejudgeBookRevision, startActionEdit, viewBookRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { activateResponse, openFixtureBook, playBook } from '../moves/windowForkScene';
import { fixtureCatalog } from '../moves/bookMedius';
import { select } from '../moves/draftScene';
import { fromSession } from '../moves/selectionScene';
import { scene } from '../moves/scene';

const impermanenceId = 13631;
const ashId = 12950;
const mediusId = 21419;

function savedResponse() {
  const baseline = openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);
  const point = valueOf(listBookResponsePoints(baseline)).find(row => row.windowId === 'window:medius')!;
  const response = activateResponse(baseline, point.nodeId, impermanenceId, prompt => {
    if (prompt.kind === 'effect' || prompt.kind === 'targets') return select(prompt.candidates[0].id);
  });
  const resolution = { kind: 'resolution' } as const;
  const ended = playBook(playBook(response, resolution), resolution);
  const landed = valueOf(recordBookLanding(ended));
  const reopened = valueOf(openBookBranch(landed.book, baseline.ref.id, fixtureCatalog, () => undefined));
  const sibling = activateResponse(reopened, point.nodeId, ashId);
  const book = JSON.parse(JSON.stringify(sibling.book)) as typeof sibling.book;
  const archive = valueOf(getBookArchive(book));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  const affected = response.session.nodes.at(-1)!.executable.id;
  const baselineRef = baseline.ref;
  return { archive, book, read, affected, landed, baselineRef, baseline, sibling, catalog: landed.session.catalog };
}

it('[V85.Replay.PinnedDefinition] [V85.Rejudge.FirstBlock] [V85.Rejudge.Book] keeps the older response playable and reports the first new condition and its suffix', () => {
  const { book, read, affected, landed, baselineRef, baseline, catalog } = savedResponse();
  const revised = { ...catalog, cards: catalog.cards.map(card => card.konamiId !== impermanenceId ? card
    : { ...card, previousEffects: [...card.previousEffects ?? [], ...card.effects],
      effects: card.effects.map(effect => ({ ...effect, revision: 'audit-current',
        conditions: [...effect.conditions, { kind: 'present' as const, minimum: 1,
          selector: { side: 'actor' as const, zones: ['graveyard' as const], konamiIds: [impermanenceId] } }] })) }) };
  const before = structuredClone(read);
  const historical = valueOf(viewBookRevision(book, landed.ref));
  const replayed = valueOf(replayBranch(read, landed.ref, revised));
  expect(replayed.state).toEqual(landed.session.state);
  const report = valueOf(rejudgeBranch(read, landed.ref, revised));
  expect(report.blockedAt).toMatchObject({ nodeId: affected, code: 'activation-condition-unmet' });
  const change = report.changed.find(row => row.nodeId === affected)!;
  expect(change.previous).toMatchObject({ judgment: { status: '合法' } });
  expect(change.current).toMatchObject({ judgment: { status: '条件を満たさない' },
    versions: { definitions: [expect.objectContaining({ revision: 'audit-current' })] } });
  const suffix = replayed.path.slice(replayed.path.findIndex(node => node.id === affected) + 1);
  expect(suffix.length).toBeGreaterThan(1);
  expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy]))
    .toEqual(suffix.map(node => [node.id, affected]));
  expect(report.changed.some(row => suffix.some(node => node.id === row.nodeId))).toBe(false);
  expect(valueOf(rejudgeBookRevision(book, landed.ref, revised))).toEqual(report);
  expect(valueOf(openBookBranch(book, baselineRef.id, revised, () => undefined)).session.state)
    .toEqual(baseline.session.state);
  expect(valueOf(rejudgeBookRevision(book, baselineRef, revised))).not.toHaveProperty('blockedAt');
  expect(valueOf(viewBookRevision(book, landed.ref))).toEqual(historical);
  expect(historical.landing).toBeDefined();
  expect(read).toEqual(before);
});

it('[V85.Rejudge.Facts] [V85.Recheck.Suffix] reports a newly disproved target and keeps the unaffected route readable', () => {
  const { book, read, affected, landed, sibling, catalog } = savedResponse();
  const changed = { ...catalog, cards: catalog.cards.map(card => card.konamiId === mediusId
    ? { ...card, revision: 'corrected-fact', attributes: { ...card.attributes,
      monsterTypes: ['normal' as const], hasCompleteMonsterTypes: true } } : card) };
  const old = valueOf(replayBranch(read, landed.ref, catalog));
  const nodeIndex = old.path.findIndex(node => node.id === affected);
  const prefix = valueOf(replayBranch(read, landed.ref, catalog, undefined, affected));
  const failure = { nodeId: affected, code: 'activation-condition-unmet' };
  const report = valueOf(rejudgeBranch(read, landed.ref, changed));
  expect(report.blockedAt).toMatchObject(failure);
  expect(report.changed.find(row => row.nodeId === affected)).toMatchObject({
    previous: { judgment: { status: '合法' } },
    current: { judgment: { status: '条件を満たさない' } },
  });
  expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy]))
    .toEqual(old.path.slice(nodeIndex + 1).map(node => [node.id, affected]));
  const before = structuredClone(prefix.state);
  expect(applyNode(prefix.state, old.path[nodeIndex], changed)).toMatchObject({ ok: false,
    diagnostic: failure, status: '条件を満たさない' });
  expect(prefix.state).toEqual(before);
  const records = old.path.map(node => book.nodes[node.id]).slice(nodeIndex);
  const previous = new Map<NodeId, NodeId>([[affected, affected]]);
  const review = recheckRevision(read, old.branch, prefix.state, records, previous, affected, changed);
  expect(review.steps.get(affected)).toMatchObject({ status: 'failed', previousNodeId: affected,
    diagnostic: failure });
  expect([...review.failures.keys()]).toEqual([affected]);
  for (const { executable } of records.slice(1)) {
    expect(review.steps.get(executable.id)).toMatchObject({ status: 'awaiting-recheck', blockedBy: affected });
    expect(review.checked.get(executable.id)?.historical).toMatchObject({ operationsApplied: false,
      judgment: { status: '情報不足', finding: { code: 'awaiting-recheck', detail: affected } } });
  }
  expect(prefix.state).toEqual(before);
  expect(valueOf(openBookBranch(book, sibling.ref.id, changed, () => undefined)).session.state)
    .toEqual(sibling.session.state);
  const historical = valueOf(viewBookRevision(book, landed.ref));
  expect(historical.actions.flat().find(row => row.nodeId === affected)?.judgment.status).toBe('合法');
  expect(historical.landing).toBeDefined();
});

it('[V85.Replay.Isolation] rejects a damaged executable only on its own branch and keeps its historical landing', () => {
  const { archive, affected, landed, sibling, catalog } = savedResponse();
  const damaged = JSON.parse(JSON.stringify(archive)) as typeof archive;
  const node = damaged.nodes.find(row => row.executable.id === affected)!;
  Object.assign(node.executable, { phase: 'malformed' });
  const read = valueOf(readArchive(damaged));
  for (const check of [replayBranch, rejudgeBranch]) {
    expect(check(read, landed.ref, catalog)).toMatchObject({ ok: false,
      diagnostic: { nodeId: affected, path: expect.arrayContaining(['executable', 'phase']) } });
  }
  const stored = read.nodes.find(row => row.historical.ok && row.historical.value.nodeId === affected)!;
  expect(valueOf(stored.historical)).toMatchObject({ judgment: { status: '合法' } });
  const tipId = landed.session.nodes.at(-1)!.executable.id;
  const tip = read.nodes.find(row => row.historical.ok && row.historical.value.nodeId === tipId)!;
  expect(valueOf(tip.historical).landing).toBeDefined();
  expect(valueOf(replayBranch(read, sibling.ref, catalog)).state).toEqual(sibling.session.state);
  expect(valueOf(rejudgeBranch(read, sibling.ref, catalog))).not.toHaveProperty('blockedAt');
});

it('[V85.Rejudge.MissingDefinition] [V85.Rejudge.Opening] separates an empty route and a removed current definition', () => {
  const initial = fromSession(scene());
  expect(valueOf(rejudgeBookRevision(initial.book, initial.ref, initial.session.catalog))).toEqual({
    changed: [], wordingOnly: [], awaitingRecheck: [], manual: [],
  });
  const { read, affected, landed, catalog } = savedResponse();
  const archivedOnly = { ...catalog, cards: catalog.cards.map(card => card.konamiId !== impermanenceId ? card
    : { ...card, effects: [], previousEffects: [...card.previousEffects ?? [], ...card.effects] }) };
  expect(valueOf(replayBranch(read, landed.ref, archivedOnly)).state).toEqual(landed.session.state);
  const report = valueOf(rejudgeBranch(read, landed.ref, archivedOnly));
  expect(report.blockedAt).toMatchObject({ nodeId: affected, code: 'definition-missing' });
  expect(report.changed.find(row => row.nodeId === affected)).toMatchObject({
    previous: { judgment: { status: '合法' } }, current: { judgment: { status: '情報不足' } },
  });
});

it('[C85.Recheck.Editor] keeps the prior revision and opens the changed route at the last valid action', () => {
  const initial = fromSession(scene());
  const [monster, , spell] = initial.session.opening.hand.map(row => row.card.instanceId);
  const normal = { kind: 'procedure', procedure: 'normal' } as const;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const first = playBook(initial, normal, { source: monster, slot: 0 });
  const original = playBook(first, set, { source: spell, slot: 0 });
  const originalRecord = valueOf(viewBookRevision(original.book, original.ref));
  const edit = valueOf(startActionEdit(original, 0, 'replace'));
  const replacement = previewActionEdit(edit, { request: set, answers: [select(spell), select('spellTrap/self/1')] });
  if (replacement.kind !== 'preview') throw Error(JSON.stringify(replacement));
  const book = valueOf(publishActionEdit(original.book, replacement.preview));
  const editor = valueOf(openBookBranch(book, original.ref.id, initial.session.catalog, initial.session.getCard));
  expect(editor.session.actions).toHaveLength(1);
  expect(editor.repair?.suffix.flat()).toMatchObject([{ operationsApplied: true }, { operationsApplied: false,
    judgment: { finding: { code: 'instance-not-in-origin' } } }]);
  expect(valueOf(viewBookRevision(book, original.ref))).toEqual(originalRecord);
});
