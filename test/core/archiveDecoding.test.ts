import { describe, expect, it } from 'vitest';
import {
  checkCatalogReferences, decodeArchiveIndex, decodeCatalog, decodeDeckVersion, decodeHistoricalView,
  decodeOpening, decodeRouteArchive, readArchive,
} from '../../src/core';
import type { DecodeResult, DeckVersion, HistoricalView } from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';

function valueOf<T>(result: DecodeResult<T>) {
  if (!result.ok) throw new Error(result.diagnostic.reason);
  return result.value;
}

describe('archive reader', () => {
  it.each([['Medius', mediusArchive], ['Zoodiac', zoodiacArchive]] as const)(
    'round-trips every record of the %s excerpt through JSON', (_, original) => {
      const input: unknown = JSON.parse(JSON.stringify(original));
      expect(valueOf(readArchive(input)).diagnostics).toEqual([]);
      expect(valueOf(decodeRouteArchive(input))).toStrictEqual(original);
    });

  it('isolates a corrupted continuation in the serialized Medius excerpt', () => {
    const original = mediusArchive;
    const index = original.nodes.findIndex(node => node.executable.id === 'node:ash-activate');
    const json = JSON.stringify(original);
    const target = JSON.stringify(original.nodes[index].executable);
    const corrupted = json.replace(target, target.replace('"actor":"opponent"', '"actor":9'));
    expect(corrupted).not.toBe(json);
    const read = valueOf(readArchive(JSON.parse(corrupted)));
    const diagnostic = {
      code: 'invalid-choice', detail: 'self・opponent', path: ['nodes', index, 'executable', 'actor'],
      reason: `「nodes[${index}].executable.actor」に指定できる値は「self・opponent」です。`,
    };
    expect(read.diagnostics).toEqual([diagnostic]);
    expect(read.nodes[index].executable).toEqual({ ok: false, diagnostic });
    for (const [i, node] of original.nodes.entries()) {
      expect(valueOf(read.nodes[i].historical)).toStrictEqual(node.historical);
      if (i !== index) expect(valueOf(read.nodes[i].executable)).toStrictEqual(node.executable);
    }
    expect(read.branches.map(valueOf)).toStrictEqual(original.branches);
  });

  it('opens executable siblings when a historical view or a whole collection is malformed', () => {
    const nodes = mediusArchive.nodes.map((node, i) => i === 0 ? { ...node, historical: null } : node);
    const read = valueOf(readArchive({ ...mediusArchive, nodes, evidence: false }));
    expect(valueOf(read.nodes[0].executable)).toEqual(nodes[0].executable);
    expect(read.nodes[0].historical.ok).toBe(false);
    expect(read.nodes.slice(1).every(node => node.executable.ok && node.historical.ok)).toBe(true);
    expect(read.diagnostics.map(diagnostic => diagnostic.path)).toEqual([
      ['evidence'], ['nodes', 0, 'historical'],
    ]);
  });

  it('keeps the intact sibling when an earlier payload uses its node ID', () => {
    const sibling = mediusArchive.nodes[1];
    const nodes = mediusArchive.nodes.map((node, i) => i === 0 ? {
      ...node, executable: { ...node.executable, id: sibling.executable.id },
    } : node);
    const read = valueOf(readArchive({ ...mediusArchive, nodes }));
    expect(read.diagnostics).toMatchObject([{ code: 'duplicate-id', path: ['nodes', 0, 'executable', 'id'] }]);
    expect(valueOf(read.nodes[1].executable)).toStrictEqual(sibling.executable);
    expect(valueOf(read.nodes[0].historical)).toStrictEqual(nodes[0].historical);
  });

  it('keeps the executable when a historical node ID collides or disagrees', () => {
    for (const id of [mediusArchive.nodes[1].historical.nodeId, 'node:unindexed'] as const) {
      const nodes = mediusArchive.nodes.map((node, i) => i === 0
        ? { ...node, historical: { ...node.historical, nodeId: id } } : node);
      const read = valueOf(readArchive({ ...mediusArchive, nodes }));
      expect(valueOf(read.nodes[0].executable)).toStrictEqual(nodes[0].executable);
      expect(valueOf(read.nodes[1].historical)).toStrictEqual(nodes[1].historical);
      const code = id === 'node:unindexed' ? 'node-id-mismatch' : 'duplicate-id';
      expect(read.diagnostics.some(diagnostic => diagnostic.code === code)).toBe(true);
    }
  });

  it('locates dangling archive references while keeping historical records readable', () => {
    const baseline = { ...mediusArchive.index.baseline, tip: mediusArchive.nodes[0].executable.id };
    const branches = mediusArchive.branches.map((branch, i) => i ? branch : { ...branch, openingId: 'missing' });
    const read = valueOf(readArchive({ ...mediusArchive, index: { ...mediusArchive.index, baseline }, branches }));
    expect(read.diagnostics).toMatchObject([
      { code: 'missing-entry', path: ['branches', 0, 'openingId'] },
      { code: 'baseline-tip-mismatch', path: ['index', 'baseline', 'tip'] },
    ]);
    expect(read.nodes.map(node => valueOf(node.historical))).toEqual(mediusArchive.nodes.map(node => node.historical));
  });

  it.each([undefined, '2', 1])('rejects missing or unsupported save-format version %s first', version => {
    const index = { ...mediusArchive.index, saveFormatVersion: version };
    if (version === undefined) Reflect.deleteProperty(index, 'saveFormatVersion');
    expect(readArchive({ index, nodes: null })).toMatchObject({ ok: false, diagnostic: {
      code: 'unsupported-save-version', path: ['index', 'saveFormatVersion'],
    } });
  });

  it('reports duplicate archive entry IDs and a missing indexed record', () => {
    const evidence = [...mediusArchive.evidence, mediusArchive.evidence[0]];
    const read = valueOf(readArchive({ ...mediusArchive, evidence, branches: [] }));
    expect(read.evidence.at(-1)).toMatchObject({ ok: false, diagnostic: {
      code: 'duplicate-id', path: ['evidence', evidence.length - 1, 'id'],
    } });
    expect(read.diagnostics.filter(issue => issue.code === 'missing-entry').map(issue => issue.path))
      .toEqual(mediusArchive.branches.map((_, i) => ['index', 'branches', i]));
    const id = mediusArchive.index.nodeIds[0];
    expect(decodeArchiveIndex({ ...mediusArchive.index, nodeIds: [id, id] })).toMatchObject({
      ok: false, diagnostic: { code: 'duplicate-id', path: ['nodeIds', 1] },
    });
  });

  it('reads two revisions and compares each opening with its referenced revision', () => {
    const deck = mediusArchive.decks[0];
    const main = deck.entries.main.map((entry, i) => {
      if (i === 0) return { ...entry, copies: entry.copies + 1 };
      if (i === deck.entries.main.length - 1) return { ...entry, copies: entry.copies - 1 };
      return entry;
    });
    const changed = { ...deck, revision: '2', entries: { ...deck.entries, main } };
    const reference = { deckId: deck.deckId, revision: '2' };
    const first = mediusArchive.openings[0];
    const remainingMain = first.remaining.main.map((card, i) => i === first.remaining.main.length - 1
      ? { ...card, identity: first.hand[0].card.identity } : card);
    const opening = { ...first, id: 'revision-two', deck: reference,
      remaining: { ...first.remaining, main: remainingMain },
      registeredDeck: { registration: deck.registration, entries: changed.entries } };
    const archive = { ...mediusArchive, decks: [deck, changed], openings: [...mediusArchive.openings, opening],
      index: { ...mediusArchive.index, decks: [...mediusArchive.index.decks, reference],
        openingIds: [...mediusArchive.index.openingIds, opening.id] } };
    expect(valueOf(decodeRouteArchive(JSON.parse(JSON.stringify(archive))))).toStrictEqual(archive);
    const openings = [mediusArchive.openings[0], { ...opening, registeredDeck: mediusArchive.openings[0].registeredDeck }];
    const read = valueOf(readArchive({ ...archive, openings }));
    expect(read.openings[1]).toMatchObject({ ok: false, diagnostic: {
      code: 'registration-mismatch', path: ['openings', 1, 'registeredDeck'],
    } });
    expect(read.openings[0].ok).toBe(true);
    expect(read.decks.map(valueOf)).toEqual([deck, changed]);
  });

  it('opens a historical CID without a catalog and reports it only in the catalog check', () => {
    const historical: HistoricalView = { ...mediusArchive.nodes[1].historical };
    const view = valueOf(decodeHistoricalView(JSON.parse(JSON.stringify(historical))));
    expect(view).toStrictEqual(historical);
    const position = ['nodes', 1, 'historical'];
    const missing = checkCatalogReferences(view, valueOf(decodeCatalog({ cards: [], evidence: [] })), position);
    expect(missing).toEqual([{ code: 'missing-catalog-card', detail: '21419',
      path: [...position, 'versions', 'definitions', 0, 'konamiId'],
      reason: '「nodes[1].historical.versions.definitions[0].konamiId」が参照するカード（CID 21419）がカタログにありません。',
    }]);
    const cards = [{ konamiId: 21419, name: 'example', aliases: [], revision: '1', attributes: {}, effects: [], evidenceIds: [] }];
    expect(checkCatalogReferences(view, valueOf(decodeCatalog({ cards, evidence: [] })))).toEqual([]);
    const archiveIssues = checkCatalogReferences(mediusArchive, { cards: [], evidence: [] });
    expect(archiveIssues.map(issue => issue.path)).toContainEqual(['decks', 0, 'entries', 'main', 0, 'konamiId']);
  });
});

describe('deck decoding', () => {
  const deck: DeckVersion = { deckId: 'example', revision: '1', context: { format: 'MD' },
    mainTotal: 3, registration: 'partial', entries: { main: [{ konamiId: 1, copies: 3, certainty: 'minimum' }],
      extra: [], side: [] } };

  it('enforces default and list-specific per-card limits across sections', () => {
    const twoMain = { konamiId: 1, copies: 2, certainty: 'exact' };
    const entries = { main: [twoMain], extra: [], side: [twoMain] };
    expect(decodeDeckVersion({ ...deck, entries })).toMatchObject({ ok: false,
      diagnostic: { code: 'copy-limit-exceeded', detail: '3', path: ['entries', 'side', 0, 'copies'] } });
    for (const maximum of [0, 1, 2]) {
      expect(decodeDeckVersion({ ...deck, context: { ...deck.context, list: 'example',
        copyLimits: [{ konamiId: 1, maximum }] } })).toMatchObject({ ok: false,
        diagnostic: { code: 'copy-limit-exceeded', path: ['entries', 'main', 0, 'copies'] } });
    }
    expect(decodeDeckVersion({ ...deck, entries, context: { format: 'OCG',
      copyLimits: [{ konamiId: 1, maximum: 4 }] } }).ok).toBe(true);
    expect(valueOf(decodeDeckVersion(deck))).toStrictEqual(deck);
  });

  it('checks registered totals, duplicate section entries, and partial count certainty', () => {
    const main = [{ attributes: {}, copies: 5, certainty: 'exact' }];
    expect(decodeDeckVersion({ ...deck, entries: { ...deck.entries, main } })).toMatchObject({
      ok: false, diagnostic: { code: 'main-total-mismatch', path: ['mainTotal'] },
    });
    expect(decodeDeckVersion({ ...deck, entries: { ...deck.entries, main: [...deck.entries.main, ...deck.entries.main] } }))
      .toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id', path: ['entries', 'main', 1, 'konamiId'] } });
    const full = { ...deck, registration: 'full', entries: { main: [{ konamiId: 1, copies: 3 }], extra: [], side: [] } };
    expect(valueOf(decodeDeckVersion(full))).toStrictEqual(full);
    expect(decodeDeckVersion({ ...full, mainTotal: 4 }).ok).toBe(false);
    expect(decodeDeckVersion({ ...full, registration: 'partial' })).toMatchObject({
      ok: false, diagnostic: { path: ['entries', 'main', 0, 'certainty'] },
    });
  });

  it('rejects duplicate instances across hand and remaining deck at the second occurrence', () => {
    const opening = zoodiacArchive.openings[0];
    const remaining = { ...opening.remaining, main: [opening.hand[0].card] };
    expect(decodeOpening({ ...opening, remaining })).toMatchObject({ ok: false, diagnostic: {
      code: 'duplicate-id', path: ['remaining', 'main', 0, 'instanceId'],
    } });
    expect(valueOf(decodeOpening(opening))).toStrictEqual(opening);
  });
});
