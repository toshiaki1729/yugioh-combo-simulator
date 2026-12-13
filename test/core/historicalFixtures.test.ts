import { expect, it } from 'vitest';
import {
  decodeCatalog, findEffectDefinition, getArchivedLanding, readArchive, rejudgeBranch, replayBranch,
  type NodeId, type ReadArchive, type RouteArchive,
} from '../../src/core';
import { buildMediusBranches } from '../fixtures/routes/mediusBranches';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog as currentZoodiacCatalog, ram } from '../fixtures/routes/zoodiacScenario';
import { catalog as currentMediusCatalog } from './helpers/artmageScene';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import medius from '../fixtures/routes/evaluatorSix/medius.json';
import zoodiac from '../fixtures/routes/evaluatorSix/zoodiac.json';
import { valueOf } from './helpers/branchRoute';

const mediusText = JSON.stringify(medius.archive);
const zoodiacText = JSON.stringify(zoodiac.archive);
const mediusCatalog = valueOf(decodeCatalog(catalogs.medius));
const zoodiacCatalog = valueOf(decodeCatalog(catalogs.zoodiac));

function getView(read: ReadArchive, id: NodeId) {
  return valueOf(read.nodes.find(row => row.historical.ok && row.historical.value.nodeId === id)!.historical);
}

it('opens every saved Medius judgment, label, reason and landing without a catalog', () => {
  const saved: RouteArchive = JSON.parse(mediusText);
  const read = valueOf(readArchive(saved));
  expect(read.diagnostics).toEqual([]);
  expect(read.nodes.map(row => valueOf(row.historical))).toEqual(saved.nodes.map(row => row.historical));
  for (const node of saved.nodes) {
    expect(getView(read, node.executable.id).judgment.finding.reason).toMatch(/[ぁ-ん]/u);
  }
  for (const branch of saved.branches) {
    const view = getView(read, branch.tip);
    expect(getArchivedLanding(view, branch)?.cards.length).toBeGreaterThan(0);
    expect(getView(read, branch.tip)).toEqual(view);
  }
});

it('reports why the current Medius reproduction cannot be rejudged with an empty catalog', () => {
  const empty = valueOf(decodeCatalog({ cards: [], evidence: [] }));
  const saved = buildMediusBranches();
  const read = valueOf(readArchive(saved));
  for (const branch of saved.branches) {
    const view = getView(read, branch.tip);
    expect(valueOf(rejudgeBranch(read, branch, empty)).blockedAt?.code).toBe('summon-type-unknown');
    expect(getView(read, branch.tip)).toEqual(view);
  }
});

it.each(['Zoodiac leaf', 'Medius prefix'] as const)('isolates a corrupted %s in saved JSON', fixture => {
  const isLeaf = fixture === 'Zoodiac leaf';
  const saved = JSON.parse(isLeaf ? zoodiacText : mediusText);
  const intact = valueOf(readArchive(saved));
  const id = isLeaf ? saved.branches[1].tip : 'node:medius';
  const index = saved.nodes.findIndex((row: RouteArchive['nodes'][number]) => row.executable.id === id);
  saved.nodes[index].executable.clauses = 'broken';
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(saved))));
  const diagnostic = { code: 'invalid-array', path: ['nodes', index, 'executable', 'clauses'],
    reason: expect.stringMatching(/[ぁ-ん]/u) };
  expect(read.diagnostics).toEqual([expect.objectContaining(diagnostic)]);
  expect(read.nodes.map(row => valueOf(row.historical))).toEqual(intact.nodes.map(row => valueOf(row.historical)));
  for (const entry of read.branches) {
    const branch = valueOf(entry);
    expect(getArchivedLanding(getView(read, branch.tip), branch)).toBeDefined();
    const catalog = isLeaf ? zoodiacCatalog : mediusCatalog;
    const replay = replayBranch(read, branch, catalog);
    if (isLeaf && branch.tip !== id) {
      expect(valueOf(replay)).toEqual(valueOf(replayBranch(intact, branch, catalog)));
    } else {
      expect(replay).toMatchObject({ ok: false, diagnostic: { ...diagnostic, nodeId: id } });
    }
  }
});

it('follows the current Ogre reproduction to the MD premise and official OCG ruling after removal', () => {
  const saved = buildMediusBranches();
  const read = valueOf(readArchive(saved));
  const branch = saved.branches.find(row => row.id === 'branch:medius-ogre')!;
  const removed = valueOf(decodeCatalog({ ...currentMediusCatalog, cards: currentMediusCatalog.cards.map(card =>
    card.konamiId === 11708 ? { ...card, effects: [], previousEffects: card.effects } : card) }));
  expect(replayBranch(read, branch, removed).ok).toBe(true);
  const report = valueOf(rejudgeBranch(read, branch, removed));
  expect(report.changed.map(row => row.nodeId)).toEqual(['node:ogre']);
  expect(report.blockedAt).toMatchObject({ code: 'definition-missing', nodeId: 'node:ogre' });
  expect(report.awaitingRecheck.find(row => row.nodeId === 'node:resolve-ogre')?.definitionIssue?.code)
    .toBe('definition-missing');
  const view = getView(read, 'node:ogre');
  expect(view.judgment).toEqual(report.changed[0].previous.judgment);
  const evidence = new Map(read.evidence.map(valueOf).map(source => [source.id, source]));
  const application = view.judgment.evidenceIds.map(id => evidence.get(id)!)
    .find(source => source.id === 'medius-response-ogre')!;
  const node = saved.nodes.find(row => row.executable.id === view.nodeId)!.executable;
  expect(application).toMatchObject({ kind: 'application', context: branch.context,
    capturedOn: '2026-11-23', isUnconfirmed: true });
  expect(application.context.format).toBe('MD');
  expect(application.premises).toContain(node.premises[0].assumptions[0]);
  expect(application.derivedFrom.map(id => evidence.get(id))).toContainEqual(expect.objectContaining({
    id: 'qa-19925', kind: 'officialQa', context: { format: 'OCG' }, capturedOn: '2026-11-23',
    url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=19925&request_locale=ja',
    isUnconfirmed: false,
  }));
});

it('pins independent format, deck, rules, evaluator, effect and context versions in both fixtures', () => {
  for (const text of [mediusText, zoodiacText]) {
    const saved: RouteArchive = JSON.parse(text);
    const read = valueOf(readArchive(saved));
    expect(read.index.saveFormatVersion).toBe('1');
    expect(read.index.context.format).toBe('MD');
    expect(read.branches.map(valueOf).every(branch => branch.context.format === 'MD')).toBe(true);
    const opening = valueOf(read.openings[0]);
    const decks = read.decks.map(valueOf);
    expect(read.index.decks).toEqual(decks.map(({ deckId, revision }) => ({ deckId, revision })));
    expect(decks.find(deck => deck.deckId === opening.deck.deckId && deck.revision === opening.deck.revision))
      .toMatchObject({ entries: opening.registeredDeck.entries, context: read.index.context });
    if (text === zoodiacText) {
      expect(decks.map(deck => [deck.revision, deck.entries.main.find(row => 'konamiId' in row && row.konamiId === ram)?.copies]))
        .toEqual([['1', 1], ['2', 2]]);
    }
    for (const entry of read.nodes) {
      const node = valueOf(entry.executable);
      expect(node.versions).toMatchObject({ evaluator: '6', rules: '1' });
      expect(valueOf(entry.historical).versions).toEqual(node.versions);
      if (node.lifecycle.kind === 'activate') {
        expect(node.versions.definitions).toContainEqual(node.lifecycle.link.effect);
        expect(node.lifecycle.link.effect.revision).toMatch(/\S/u);
      }
    }
    expect(readArchive({ ...saved, index: { ...saved.index, saveFormatVersion: '2' } })).toMatchObject({
      ok: false, diagnostic: { code: 'unsupported-save-version', path: ['index', 'saveFormatVersion'] },
    });
  }
});

it('reports no changes for revision-only updates across both fixtures and all six tips', () => {
  const fixtures = [[buildMediusBranches(), currentMediusCatalog],
    [buildZoodiacSuenRoute(), currentZoodiacCatalog]] as const;
  for (const [saved, original] of fixtures) {
    const read = valueOf(readArchive(saved));
    const pins = read.nodes.flatMap(node => valueOf(node.executable).versions.definitions);
    const catalog = valueOf(decodeCatalog({ ...original, cards: original.cards.map(card => {
      const revisions = [...card.effects, ...card.previousEffects ?? []];
      const effects = card.effects.map(effect => {
        const pin = pins.find(ref => ref.konamiId === card.konamiId && ref.effectKey === effect.effectKey
          && ref.domain === effect.domain && ref.printedLabel === effect.printedLabel);
        return { ...(pin ? findEffectDefinition(original, pin)! : effect), revision: 'new' };
      });
      return { ...card, previousEffects: revisions, effects };
    }) }));
    for (const branch of read.branches.map(valueOf)) {
      const report = valueOf(rejudgeBranch(read, branch, catalog));
      expect(report, branch.id).toMatchObject({ changed: [], wordingOnly: [], awaitingRecheck: [] });
      expect(report.blockedAt).toBeUndefined();
    }
  }
});
