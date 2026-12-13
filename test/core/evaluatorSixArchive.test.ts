import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { createCardDb, decodeCardDb } from '../../src/carddb';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { applyNode, createInitialState, CURRENT_EVALUATOR_VERSION, decodeCatalog,
  decodeExecutableNode, getArchivedLanding, isEvaluatorAtLeast, projectLanding, readArchive,
  rejudgeBranch, replayBranch, type GameState } from '../../src/core';
import { commitMoveDraft, getBookArchive, openBookBranch, prepareActionEdit, publishActionEdit,
  restoreBookRevision, startActionEdit, type RouteBook, type RouteSession } from '../../src/moves';
import ashWindowFork from '../fixtures/routes/evaluatorSix/ashWindowFork.json';
import bareLinkAndNormal from '../fixtures/routes/evaluatorSix/bareLinkAndNormal.json';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import endTurn from '../fixtures/routes/evaluatorSix/endTurn.json';
import manualAndHiddenHand from '../fixtures/routes/evaluatorSix/manualAndHiddenHand.json';
import manualHandTrap from '../fixtures/routes/evaluatorSix/manualHandTrap.json';
import medius from '../fixtures/routes/evaluatorSix/medius.json';
import mesena from '../fixtures/routes/evaluatorSix/mesena.json';
import zeroTributes from '../fixtures/routes/evaluatorSix/zeroTributes.json';
import zoodiac from '../fixtures/routes/evaluatorSix/zoodiac.json';
import { valueOf } from './helpers/branchRoute';
import { openFixtureBook } from '../moves/windowForkScene';
import { complete, manual } from '../moves/selectionScene';

const cases = {
  medius: [medius, catalogs.medius],
  zoodiac: [zoodiac, catalogs.zoodiac],
  ashWindowFork: [ashWindowFork, catalogs.medius],
  mesena: [mesena, catalogs.targeted],
  zeroTributes: [zeroTributes, catalogs.targeted],
  bareLinkAndNormal: [bareLinkAndNormal, catalogs.targeted],
  manualAndHiddenHand: [manualAndHiddenHand, catalogs.targeted],
  endTurn: [endTurn, catalogs.targeted],
  manualHandTrap: [manualHandTrap, manualHandTrap.catalog],
} as const;

function digestState(state: GameState) {
  return createHash('sha256').update(JSON.stringify(state, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)).digest('hex');
}

it.each(Object.entries(cases))(
  'replays evaluator-6 %s using the recorded inputs and reproduces the boards, judgments and landings',
  (_, [frozen, catalogData]) => {
    const catalog = valueOf(decodeCatalog(catalogData));
    const archive = valueOf(readArchive(frozen.archive));
    expect(archive.diagnostics).toEqual([]);
    expect(archive.branches).toHaveLength(frozen.branches.length);
    expect(archive.nodes.map(node => valueOf(node.historical)))
      .toEqual(frozen.archive.nodes.map(node => node.historical));

    for (const expected of frozen.branches) {
      const branch = archive.index.branches.find(row => row.id === expected.id
        && row.revision === expected.revision)!;
      const beforeNodes: Record<string, string> = {};
      const replay = valueOf(replayBranch(archive, branch, catalog, (node, state) => {
        beforeNodes[node.id] = digestState(state);
      }));
      expect(replay.path.every(node => node.versions.evaluator === '6')).toBe(true);
      expect(beforeNodes).toEqual(expected.beforeNodes);
      expect(replay.state).toEqual(expected.state);
      expect(replay.judgments).toEqual(expected.judgments);
      expect(projectLanding(replay, archive.index.baseline, catalog)).toEqual(expected.landing);
      const view = archive.nodes.map(node => valueOf(node.historical)).find(row => row.nodeId === replay.branch.tip)!;
      const archivedLanding = getArchivedLanding(view, replay.branch);
      if (!archivedLanding?.baseline) throw Error(`Missing archived landing: ${branch.id}`);
      expect(archivedLanding).toEqual(projectLanding(replay, archivedLanding.baseline, catalog));
    }
  });

it('rejudges all T75 branches against the current authored catalog while retaining their saved verdicts', () => {
  const current = valueOf(loadAuthoredCatalog());
  const results = [];
  for (const [key, [frozen, source]] of Object.entries(cases)) {
    const old = valueOf(decodeCatalog(source));
    const currentById = new Map(current.cards.map(card => [card.konamiId, card]));
    const catalog = { cards: old.cards.map(card => currentById.get(card.konamiId) ?? card),
      evidence: [...new Map([...old.evidence, ...current.evidence].map(row => [row.id, row])).values()] };
    const archive = valueOf(readArchive(frozen.archive));
    for (const ref of archive.index.branches) {
      const hasOldProcedure = ref.id === 'branch:medius-ogre';
      if (hasOldProcedure) {
        expect(replayBranch(archive, ref, catalog)).toMatchObject({ ok: false,
          diagnostic: { nodeId: 'node:non-finito', code: 'summon-policy-violated' } });
      }
      const replay = valueOf(replayBranch(archive, ref, hasOldProcedure ? old : catalog));
      const original = frozen.branches.find(row => row.id === ref.id && row.revision === ref.revision)!;
      expect(replay.state).toEqual(original.state);
      expect(replay.judgments).toEqual(original.judgments);
      const review = valueOf(rejudgeBranch(archive, ref, catalog));
      const summarize = (rows: typeof review.changed) => rows.map(({ nodeId, previous, current }) =>
        `${nodeId} ${previous.judgment.finding.code} → ${current.judgment.finding.code}`);
      results.push({ fixture: key, branch: ref.id, changed: summarize(review.changed),
        wordingOnly: summarize(review.wordingOnly), blockedAt: review.blockedAt?.nodeId,
        awaiting: review.awaitingRecheck.length });
    }
  }
  expect(results).toMatchInlineSnapshot(`
    [
      {
        "awaiting": 45,
        "blockedAt": "node:resolve-link:fusion",
        "branch": "branch:medius-baseline",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
          "node:resolve-link:fusion binding-unsupported → clause-unbound",
        ],
        "fixture": "medius",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:medius-ash",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
        ],
        "fixture": "medius",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:medius-impermanence",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
        ],
        "fixture": "medius",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": "node:non-finito",
        "branch": "branch:medius-ogre",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
          "node:non-finito procedure-not-evaluated → clause-unbound",
        ],
        "fixture": "medius",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:suen",
        "changed": [
          "node:send activation-not-evaluated → binding-complete",
          "node:search activation-not-evaluated → binding-complete",
        ],
        "fixture": "zoodiac",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:ogre",
        "changed": [
          "node:send activation-not-evaluated → binding-complete",
          "node:ogre activation-not-evaluated → binding-complete",
        ],
        "fixture": "zoodiac",
        "wordingOnly": [],
      },
      {
        "awaiting": 45,
        "blockedAt": "node:resolve-link:fusion",
        "branch": "branch:baseline",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
          "node:resolve-link:fusion binding-unsupported → clause-unbound",
        ],
        "fixture": "ashWindowFork",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:move-1",
        "changed": [
          "node:medius activation-not-evaluated → binding-complete",
        ],
        "fixture": "ashWindowFork",
        "wordingOnly": [
          "node:move-6 move-not-evaluated → move-not-evaluated",
          "node:move-9 move-not-evaluated → move-not-evaluated",
        ],
      },
      {
        "awaiting": 0,
        "blockedAt": "node:mesena",
        "branch": "branch:mesena",
        "changed": [
          "node:normal-litera field-entry-unsupported → replayed-without-judgment",
          "node:mesena binding-complete → activation-applicability-unmet",
        ],
        "fixture": "mesena",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:zero-tributes",
        "changed": [
          "node:normal-eight test-record → replayed-without-judgment",
        ],
        "fixture": "zeroTributes",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:bare-link-and-normal",
        "changed": [
          "node:bare-normal test-record → replayed-without-judgment",
          "node:pass test-record → replayed-without-judgment",
          "node:bare-link test-record → replayed-without-judgment",
        ],
        "fixture": "bareLinkAndNormal",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:manual-hidden-hand",
        "changed": [
          "node:unknown-draw test-record → replayed-without-judgment",
          "node:pass test-record → replayed-without-judgment",
        ],
        "fixture": "manualAndHiddenHand",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:end-turn",
        "changed": [
          "node:end-turn test-record → replayed-without-judgment",
        ],
        "fixture": "endTurn",
        "wordingOnly": [],
      },
      {
        "awaiting": 0,
        "blockedAt": undefined,
        "branch": "branch:baseline",
        "changed": [
          "node:send activation-not-evaluated → binding-complete",
          "node:search activation-not-evaluated → binding-complete",
        ],
        "fixture": "manualHandTrap",
        "wordingOnly": [],
      },
      {
        "awaiting": 3,
        "blockedAt": "node:move-3",
        "branch": "branch:move-1",
        "changed": [
          "node:send activation-not-evaluated → binding-complete",
          "node:move-3 description-processed → trap-hand-method-excluded",
        ],
        "fixture": "manualHandTrap",
        "wordingOnly": [],
      },
    ]
  `);
});

it('replays and reopens the landed evaluator-6 manual hand Trap after it gains a Set-only definition', () => {
  const { archive: saved, book: savedBook, ref, activationId, cardData, setOnlyCard } = manualHandTrap;
  const catalog = valueOf(decodeCatalog({ ...manualHandTrap.catalog,
    cards: manualHandTrap.catalog.cards.map(card => card.konamiId === setOnlyCard.konamiId
      ? setOnlyCard : card) }));
  const archive = valueOf(readArchive(saved));
  const branch = valueOf(archive.branches.find(entry => entry.ok
    && entry.value.id === ref.id && entry.value.revision === ref.revision)!);
  const expected = manualHandTrap.branches.find(row => row.id === branch.id)!;
  const replay = valueOf(replayBranch(archive, branch, catalog));
  expect(replay.state).toEqual(expected.state);
  expect(replay.judgments).toEqual(expected.judgments);
  expect(projectLanding(replay, archive.index.baseline, catalog)).toEqual(expected.landing);
  expect(replay.judgments?.find(judgment => judgment.finding.nodeId === activationId))
    .toMatchObject({ status: '自動判定未対応', finding: { code: 'description-processed' } });

  const book: RouteBook = JSON.parse(JSON.stringify(savedBook));
  const decoded = decodeCardDb({ version: 1, generatedAt: '2026-12-03', cards: [cardData] });
  if (!decoded.ok) throw Error(decoded.reason);
  const db = createCardDb(decoded.value);
  const reopened = valueOf(openBookBranch(book, branch.id, catalog, db.getCard));
  expect(reopened.session.state).toEqual(expected.state);
  const activation = reopened.session.nodes.find(node => node.executable.id === activationId)!;
  expect(activation.executable).toMatchObject({ versions: { evaluator: '6', definitions: [] },
    lifecycle: { kind: 'activate', link: { source: { location: { zone: 'hand', player: 'opponent' } } } } });
  expect(activation.historical.judgment).toEqual(book.nodes[activation.executable.id].historical.judgment);
  const archivedView = valueOf(archive.nodes.find(node => node.historical.ok
    && node.historical.value.nodeId === branch.tip)!.historical);
  expect(reopened.session.nodes.at(-1)?.historical.landing)
    .toEqual(getArchivedLanding(archivedView, branch));
});

it('preserves the accepted v6 direct Level 8 Normal Summon with zero Tributes', () => {
  const { input, expected } = zeroTributes.directCommit;
  const archive = valueOf(readArchive(zeroTributes.archive));
  const catalog = valueOf(decodeCatalog(catalogs.targeted));
  const state = createInitialState(valueOf(archive.openings[0]));
  const recorded = valueOf(decodeExecutableNode(expected.executable));
  expect(input.clauses[0].operations[0]).toMatchObject({ kind: 'summon', method: 'normal', materials: [] });
  expect(expected.ok).toBe(true);
  expect(expected).not.toHaveProperty('judgment');
  expect(applyNode(state, recorded, catalog, 'replay')).toEqual(expected);
});

it('commits, corrects, restores and rejudges a v7 continuation of a saved v6 branch', () => {
  expect(CURRENT_EVALUATOR_VERSION).toBe('7');
  expect(['1', '6', '7', '10'].map(version => isEvaluatorAtLeast(version, '7')))
    .toEqual([false, false, true, true]);
  const archive = valueOf(readArchive(bareLinkAndNormal.archive));
  const catalog = valueOf(decodeCatalog(catalogs.targeted));
  const baseline = valueOf(archive.branches[0]);
  const prefixReview = valueOf(rejudgeBranch(archive, baseline, catalog));
  const route = openFixtureBook({
    index: archive.index, branches: [baseline], decks: archive.decks.map(valueOf),
    openings: archive.openings.map(valueOf), evidence: archive.evidence.map(valueOf),
    nodes: archive.nodes.map(node => ({
      executable: valueOf(node.executable), historical: valueOf(node.historical),
    })),
  }, catalog);
  const payment = (session: RouteSession, amount: number) =>
    manual(session, [{ kind: 'payLifePoints', player: 'self', amount }]);
  const original = complete(route, payment(route.session, 100));
  expect(original.session.state.players.self.lifePoints).toBe(7900);
  const edit = valueOf(startActionEdit(original, original.session.actions.length - 1, 'replace'));
  const replacement = commitMoveDraft(edit.session, payment(edit.session, 200));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const preview = valueOf(prepareActionEdit(edit, replacement.session));
  const corrected = valueOf(publishActionEdit(original.book, preview));
  expect(valueOf(openBookBranch(corrected, original.ref.id, catalog, () => undefined)).session.state
    .players.self.lifePoints).toBe(7800);

  const restored = valueOf(restoreBookRevision(corrected, original.ref));
  const ref = { id: original.ref.id, revision: restored.heads[original.ref.id] };
  const saved = valueOf(readArchive(valueOf(getBookArchive(restored))));
  const replay = valueOf(replayBranch(saved, ref, catalog));
  expect(replay.path.slice(0, 3)).toEqual(route.session.nodes.map(node => node.executable));
  expect(replay.path.map(node => node.versions.evaluator)).toEqual(['6', '6', '6', '7', '7']);
  expect(replay.state).toEqual(original.session.state);
  const rejudged = valueOf(rejudgeBranch(saved, ref, catalog));
  expect(rejudged.changed).toEqual(prefixReview.changed);
  expect(rejudged.awaitingRecheck).toEqual([]);
  expect(rejudged.blockedAt).toBeUndefined();
  expect(rejudged.manual).toContainEqual({
    nodeId: original.session.nodes.at(-1)!.executable.id, status: 'not-verifiable',
  });
});
