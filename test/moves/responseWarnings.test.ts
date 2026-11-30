import { expect, it, vi } from 'vitest';
import * as core from '../../src/core';
import { addBookRevision, createRouteBook, listWarnedResponsePoints, openBookBranch,
  queryUnwarnedResponses, startWindowForkDraft, undoBookAction } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fourth, scene } from '../core/helpers/handTrapScene';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog } from '../fixtures/routes/zoodiacScenario';
import { fixtureCatalog, makeMediusBook } from './bookMedius';
import { openFixtureBook } from './windowForkScene';

const ash = 12950, impermanence = 13631, ogre = 11708, veiler = 8933;
const warned = [ash, impermanence, ogre, veiler];
const medius = openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);
const zoodiac = openFixtureBook(buildZoodiacSuenRoute(), catalog);

it('returns each warned answer and its core evidence at every Medius response point in one replay', () => {
  const replay = vi.spyOn(core, 'replayBranch');
  const query = vi.spyOn(core, 'queryResponseEligibility');
  try {
    const points = valueOf(listWarnedResponsePoints(medius.book, medius.ref, [...warned, ash], fixtureCatalog));
    expect(replay).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(points.length * 3);
    const symbols = { can: 'Y', cannot: 'N', undecidable: '?', 'manual-only': 'M' };
    const rows = points.map(point => {
      expect(point.cards.map(card => card.konamiId)).toEqual(warned);
      expect(point.marked).toBe(true);
      expect(point.cards[3]).toEqual({ konamiId: veiler, kind: 'manual-only', effects: [] });
      for (const card of point.cards.slice(0, 3)) {
        const [effect] = card.effects;
        expect(effect).toMatchObject({ kind: card.kind, reason: expect.any(String),
          facts: { window: { id: point.windowId }, assumedInHand: true, effect: { konamiId: card.konamiId } } });
        if (effect.kind === 'undecidable') expect(effect.missingFacts.length).toBeGreaterThan(0);
      }
      return [point.windowId, point.cards.map(card => symbols[card.kind]).join(''),
        ...point.cards.flatMap(card => card.effects.map(effect => effect.code))].join(' ');
    });
    expect(points.find(point => point.windowId === 'window:medius')?.cards.map(card => card.kind))
      .toEqual(['can', 'can', 'can', 'manual-only']);
    expect(rows.join('\n')).toMatchInlineSnapshot(`
      "window:normal-medius NYNM effect-timing-invalid response-available effect-timing-invalid
      window:medius YYYM response-available response-available response-available
      window:after-chain:medius NYNM effect-timing-invalid response-available effect-timing-invalid
      window:fusion ?YYM responded-resolution-unknown response-available response-available
      window:after-chain:fusion NYNM effect-timing-invalid response-available effect-timing-invalid
      window:beast-search YYNM response-available response-available response-source-invalid
      window:after-chain:beast-search NYNM effect-timing-invalid response-available effect-timing-invalid
      window:academy NYNM activation-condition-unmet response-available response-source-invalid
      window:after-chain:academy NYNM effect-timing-invalid response-available effect-timing-invalid
      window:declare-21421 YYYM response-available response-available response-available
      window:after-chain:declare-21421 NYNM effect-timing-invalid response-available effect-timing-invalid
      window:set-spell ?YNM responded-resolution-unknown response-available response-source-invalid
      window:after-chain:set-spell NYNM effect-timing-invalid response-available effect-timing-invalid
      window:burnish YYNM response-available response-available response-source-invalid
      window:after-chain:burnish NYNM effect-timing-invalid response-available effect-timing-invalid
      window:declare-21422 YYYM response-available response-available response-available
      window:after-chain:declare-21422 NYNM effect-timing-invalid response-available effect-timing-invalid
      window:litera NYNM activation-condition-unmet response-available response-source-invalid
      window:after-chain:litera NYNM effect-timing-invalid response-available effect-timing-invalid
      window:declare-21420 YYYM response-available response-available response-available
      window:after-chain:declare-21420 NYNM effect-timing-invalid response-available effect-timing-invalid
      window:fine-melt YYNM response-available response-available response-source-invalid
      window:after-chain:fine-melt NYNM effect-timing-invalid response-available effect-timing-invalid"
    `);
  } finally {
    query.mockRestore();
    replay.mockRestore();
  }
});

it('marks Ratpier and evaluates unwarned definitions only on request at the fixed window', () => {
  const { book, ref } = zoodiac;
  const query = vi.spyOn(core, 'queryResponseEligibility');
  try {
    const points = valueOf(listWarnedResponsePoints(book, ref, [ash], catalog));
    expect(points).toHaveLength(8);
    expect(points.filter(point => point.marked).map(point => point.windowId))
      .toEqual(['window:send', 'window:grant', 'window:search']);
    expect(query.mock.calls.map(call => call[2].konamiId)).toEqual(Array(8).fill(ash));
    const first = points[0];
    expect(first).toMatchObject({ windowId: 'window:send', marked: true, cards: [
      { konamiId: ash, kind: 'can', effects: [{ code: 'response-available' }] }] });
    const manual = valueOf(listWarnedResponsePoints(book, ref, [veiler], catalog));
    expect(manual.every(point => !point.marked)).toBe(true);
    expect(query).toHaveBeenCalledTimes(8);
    const { editor } = valueOf(startWindowForkDraft(zoodiac, manual[0], [veiler]));
    const { state } = editor.session;
    const others = queryUnwarnedResponses(state, state.window!, catalog, [ash, veiler]);
    expect(others.map(row => row.konamiId)).not.toContain(ash);
    expect(others).toEqual(expect.arrayContaining([expect.objectContaining({ konamiId: ogre, kind: 'can' })]));
    expect(manual[0].marked).toBe(false);
  } finally {
    query.mockRestore();
  }
});

it('gives T47’s synthetic fourth hand trap the same marks as Ash with remapped keys', () => {
  const card = scene().catalog.cards.find(row => row.konamiId === fourth.konamiId)!;
  const extended = { ...fixtureCatalog, cards: [...fixtureCatalog.cards, card] };
  const list = (id: number) => valueOf(listWarnedResponsePoints(medius.book, medius.ref, [id], extended));
  const signature = (id: number) => list(id).map(point =>
    [point.windowId, point.marked, point.cards[0].kind, point.cards[0].effects[0].code]);
  expect(signature(fourth.konamiId)).toEqual(signature(ash));
});

it('combines multiple current effects without losing a refusal or a missing fact', () => {
  const source = scene().catalog.cards.find(row => row.konamiId === fourth.konamiId)!;
  const effects = [fourth, catalog.cards.find(row => row.konamiId === ogre)!.effects[0]]
    .map((effect, index) => ({ ...effect, konamiId: source.konamiId, effectKey: 'response-' + index }));
  const extended = { ...fixtureCatalog, cards: [...fixtureCatalog.cards, { ...source, effects }] };
  const points = valueOf(listWarnedResponsePoints(medius.book, medius.ref, [source.konamiId], extended));
  const fusion = points.find(point => point.windowId === 'window:fusion')!;
  expect(fusion.marked).toBe(true);
  expect(fusion.cards[0].effects.map(effect => effect.kind)).toEqual(['undecidable', 'can']);
  const set = points.find(point => point.windowId === 'window:set-spell')!;
  expect(set.marked).toBe(false);
  expect(set.cards[0].kind).toBe('undecidable');
  expect(set.cards[0].effects.map(effect => effect.kind)).toEqual(['undecidable', 'cannot']);
});

it('returns no points for an opening and propagates a missing revision', () => {
  const { deck, opening } = medius.book;
  const empty = valueOf(createRouteBook(deck, opening, fixtureCatalog));
  expect(valueOf(listWarnedResponsePoints(empty, medius.ref, warned, fixtureCatalog))).toEqual([]);
  expect(listWarnedResponsePoints(empty, { ...medius.ref, revision: 'missing' }, warned, fixtureCatalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
});

it('reads the requested revision after an undo moves the current tip', () => {
  const revised = valueOf(addBookRevision(zoodiac.book, zoodiac.ref.id));
  const opened = valueOf(openBookBranch(revised, zoodiac.ref.id, catalog, zoodiac.session.getCard));
  const shortened = valueOf(undoBookAction(opened));
  const oldPoints = valueOf(listWarnedResponsePoints(shortened.book, zoodiac.ref, [], catalog));
  const newPoints = valueOf(listWarnedResponsePoints(shortened.book, shortened.ref, [], catalog));
  expect(oldPoints.at(-1)?.windowId).toBe('window:after-search');
  expect(newPoints.at(-1)?.windowId).toBe('window:search');
  expect(newPoints.every(point => !point.marked && !point.cards.length)).toBe(true);
});

it('scans four warnings across the 71-node Medius book within five seconds', () => {
  const { book, baselineEditor, children } = makeMediusBook();
  expect(Object.keys(book.nodes)).toHaveLength(71);
  expect(baselineEditor.session.nodes).toHaveLength(54);
  expect(children).toHaveLength(3);
  const start = performance.now();
  const baseline = valueOf(listWarnedResponsePoints(book, baselineEditor.ref, warned, fixtureCatalog));
  const baselineTime = performance.now() - start;
  const branches = children.map(ref => valueOf(listWarnedResponsePoints(book, ref, warned, fixtureCatalog)));
  const totalTime = performance.now() - start;
  expect(baseline).toHaveLength(23);
  for (const [index, points] of branches.entries()) {
    expect(points.length).toBeGreaterThan(0);
    expect(points.every(point => point.branch.id === children[index].id)).toBe(true);
  }
  expect(totalTime).toBeLessThan(5000);
  console.info('Medius response points: baseline ms', baselineTime.toFixed(3),
    'four branches ms', totalTime.toFixed(3));
});
