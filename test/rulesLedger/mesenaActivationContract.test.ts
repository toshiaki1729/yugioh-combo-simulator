import { expect, it } from 'vitest';
import { applyNode, createRouteArchive, decodeCatalog, getArchivedLanding, readArchive,
  rejudgeBranch, replayBranch, type Branch, type Catalog, type ExecutableNode, type GameState,
  type HistoryNode } from '../../src/core';
import { commitMoveDraft, startRouteSession } from '../../src/moves';
import data from '../../data/catalog/artmage.json';
import { saveNode, valueOf } from '../core/helpers/branchRoute';
import fixture from '../fixtures/routes/evaluatorSix/mesena.json';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import { reference, select } from '../moves/draftScene';
import { activationDraft, directNode, fieldSpellTrap } from './activationAuditScene';

const archive = valueOf(readArchive(fixture.archive));
const branch = valueOf(archive.branches[0]);
const opening = valueOf(archive.openings[0]);
const deck = valueOf(archive.decks[0]);
const records = archive.nodes.map(record => ({
  executable: valueOf(record.executable), historical: valueOf(record.historical),
}));
const pin = records.at(-1)!.executable;
const activation = pin.lifecycle;
if (activation.kind !== 'activate') throw new Error('Expected the archived activation');
const source = activation.link.source.instanceId;
const selection = pin.clauses.flatMap(clause => clause.choices).find(choice => choice.kind === 'targets');
if (selection?.kind !== 'targets') throw new Error('Expected the archived target');
const target = selection.cards[0];
const latest = valueOf(decodeCatalog(data));
const mesena = latest.cards.find(card => card.konamiId === 21486)!;
const current = mesena.effects.find(effect => effect.printedLabel === '②')!;
const frozen = valueOf(decodeCatalog(catalogs.targeted));
const catalog = { ...frozen, cards: frozen.cards.map(card => card.konamiId === mesena.konamiId ? mesena : card) };

function readPrefix() {
  let before: GameState | undefined;
  const replay = valueOf(replayBranch(archive, branch, catalog, (node, state) => {
    if (node.id === pin.id) before = state;
  }));
  if (!before) throw new Error('Expected the saved board before the activation');
  return { before, replay };
}

function attemptActivation(board: GameState, catalog: Catalog) {
  if (activation.kind !== 'activate') throw new Error('Expected the archived activation');
  const effect = reference(current);
  const record: ExecutableNode = { ...pin, lifecycle: { ...activation,
    link: { ...activation.link, effect } }, versions: { ...pin.versions, definitions: [effect] },
    usageTransitions: pin.usageTransitions.map(row => ({ ...row, effect })) };
  const initial = valueOf(startRouteSession(deck, opening, catalog, () => undefined));
  const route = { ...initial, nodes: records.slice(0, -1), state: board };
  const before = structuredClone(board);
  const draft = activationDraft(route, source, 'self', question => {
    if (question.kind === 'face') return select('up');
    if (question.kind === 'targets') return select(target);
    if (question.kind === 'effect') return select(question.candidates.find(row => row.effect?.printedLabel === '②')!.id);
  });
  const composed = commitMoveDraft(route, draft);
  const direct = applyNode(board, record, catalog);
  expect(board).toEqual(before);
  return { composed, direct };
}

it('[P24.Mesena] refuses the frozen empty-field activation under evaluator 7 and detects removal of its requirement', () => {
  const { before, replay } = readPrefix();
  const diagnostic = { code: 'activation-applicability-unmet', reason: expect.stringContaining(mesena.name) };
  function assertEmptyFieldIsRejected(definitions: Catalog) {
    const result = attemptActivation(before, definitions);
    expect(result.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic,
      judgment: { scope: 'condition', evidenceIds: ['card-21486', 'supplement-21486'] } });
    expect(result.composed).toMatchObject({ kind: 'refusal', diagnostic });
  }
  assertEmptyFieldIsRejected(catalog);
  const mutated = { ...catalog, cards: catalog.cards.map(card => card !== mesena ? card : {
    ...card, effects: card.effects.map(effect => effect !== current ? effect : {
      ...effect, activationContract: { ...effect.activationContract!, requirement: { kind: 'none' as const } },
    }),
  }) };
  const changedVerdict = attemptActivation(before, mutated);
  expect(changedVerdict.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(changedVerdict.composed).toMatchObject({ kind: 'complete' });
  expect(() => assertEmptyFieldIsRejected(mutated)).toThrow();
  const opponentCard = { ...before.cards[0], instanceId: 'instance:opposing-card' as const,
    owner: 'opponent' as const, location: fieldSpellTrap(0, 'down', 'opponent') };
  const occupied = { ...before, cards: [...before.cards, opponentCard] };
  const legal = attemptActivation(occupied, catalog);
  expect(legal.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(legal.composed).toMatchObject({ kind: 'complete' });
  if (!legal.direct.ok || legal.composed.kind !== 'complete') throw new Error('Expected legal activation');
  for (const state of [legal.direct.value, legal.composed.session.state]) {
    expect(state.cards.find(card => card.instanceId === source)?.location.zone).toBe('banished');
  }
  expect(replay.judgments?.find(judgment => judgment.finding.nodeId === pin.id)).toMatchObject({
    status: '合法',
  });
  expect(replay.state).toEqual(fixture.branches[0].state);
});

it('rejudges the first changed Mesena node and its suffix while preserving the landing and a healthy sibling', () => {
  const { replay } = readPrefix();
  const healthy: Branch = { ...branch, id: 'branch:prefix', tip: pin.parentId! };
  const pass = directNode(replay.state, { kind: 'pass', window: replay.state.window! }, 'self',
    { ...pin.versions, definitions: [] }, 'node:after-mesena');
  const suffix = { ...branch, tip: pass.id };
  const saved: HistoryNode[] = [...records, saveNode(pass)];
  const archiveWithSibling = valueOf(readArchive(valueOf(createRouteArchive(suffix,
    { nodes: saved, decks: [deck], openings: [opening], evidence: catalog.evidence }, [healthy]))));
  const landing = getArchivedLanding(records.at(-1)!.historical, branch);
  const sameLanding = () => getArchivedLanding(valueOf(archiveWithSibling.nodes.find(row =>
    row.historical.ok && row.historical.value.nodeId === pin.id)!.historical), branch);
  expect(landing).toBeDefined();
  expect(sameLanding()).toEqual(landing);
  const report = valueOf(rejudgeBranch(archiveWithSibling, suffix, catalog));
  expect(report.changed[0]).toMatchObject({ nodeId: pin.id,
    previous: { judgment: { status: '合法' } },
    current: { judgment: { status: '条件を満たさない' } },
  });
  expect(report.blockedAt).toMatchObject({ nodeId: pin.id, code: 'activation-applicability-unmet' });
  expect(report.awaitingRecheck).toMatchObject([{ nodeId: pass.id, blockedBy: pin.id }]);
  expect(sameLanding()).toEqual(landing);
  expect(replayBranch(archiveWithSibling, healthy, catalog)).toMatchObject({ ok: true });
  expect(valueOf(rejudgeBranch(archiveWithSibling, healthy, catalog)).blockedAt).toBeUndefined();
});
