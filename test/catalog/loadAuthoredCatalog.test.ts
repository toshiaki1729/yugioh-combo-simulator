import { expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';

const card = {
  konamiId: 10, name: '試験用カード', aliases: [], attributes: {},
  revision: '1', effects: [], evidenceIds: [],
};
const file = { cards: [card], evidence: [] };

it('merges all bundled authored cards and evidence', () => {
  const files = Object.values(import.meta.glob<typeof file>('/data/catalog/*.json',
    { eager: true, import: 'default' }));
  expect(files.length).toBeGreaterThan(0);
  expect(loadAuthoredCatalog()).toEqual({ ok: true, value: {
    cards: files.flatMap(input => input.cards), evidence: files.flatMap(input => input.evidence),
  } });
});

it('locates a decoding failure and identifies the card from readable fields', () => {
  const inputs = { 'broken.json': { ...file, cards: [{ ...card, attributes: { level: '4' } }] } };
  const result = loadAuthoredCatalog(inputs);
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'invalid-authored-catalog',
    path: ['broken.json', 'cards', 0, 'attributes', 'level'] } });
  if (result.ok) throw new Error('expected a decode failure');
  for (const part of ['broken.json', 'cards[0].attributes.level', card.name, 'CID 10', '整数']) {
    expect(result.diagnostic.reason).toContain(part);
  }
  expect(loadAuthoredCatalog({ 'broken.json': null })).toMatchObject({ ok: false,
    diagnostic: { path: ['broken.json'], reason: expect.stringContaining('「$」') } });
});

it('reports both source locations for a duplicate card or evidence ID', () => {
  const result = loadAuthoredCatalog({ 'one.json': file, 'two.json': file });
  expect(result).toMatchObject({ ok: false, diagnostic: {
    code: 'duplicate-authored-id', path: ['two.json', 'cards', 0, 'konamiId'],
  } });
  if (result.ok) throw new Error('expected duplicate CID');
  for (const part of ['one.json / cards[0].konamiId', 'two.json / cards[0].konamiId', card.name, 'CID 10']) {
    expect(result.diagnostic.reason).toContain(part);
  }
  const source = { id: 'source', kind: 'cardText', url: '', context: { format: 'OCG' },
    capturedOn: '2026-11-23', premises: [], isUnconfirmed: false, derivedFrom: [] };
  const records = { cards: [], evidence: [source] };
  expect(loadAuthoredCatalog({ 'one.json': records, 'two.json': records })).toMatchObject({
    ok: false, diagnostic: { code: 'duplicate-authored-id', path: ['two.json', 'evidence', 0, 'id'] },
  });
});
