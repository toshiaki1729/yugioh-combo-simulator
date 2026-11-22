import { expect, it } from 'vitest';
import { checkCatalogReferences, decodeCatalog, decodeChoiceDefinition, decodeDiagnostic } from '../../src/core';
import type { Catalog, EffectDefinition, Selector } from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';

const selector: Selector = { side: 'actor', zones: ['deck'], konamiIds: [1, 7] };
const effect: EffectDefinition = {
  konamiId: 1, effectKey: 'example', printedLabel: null, domain: 'granted', revision: '1',
  timing: { phases: ['main1'], opportunity: 'open' },
  conditions: [{ kind: 'present', selector, minimum: 1 }], usage: [], clauses: [], evidenceIds: [],
};
function catalog(...effects: EffectDefinition[]): Catalog {
  return { cards: [{ konamiId: 1, revision: '1', name: 'example', attributes: {}, aliases: [], evidenceIds: [], effects }], evidence: [] };
}

it('rejects a duplicate effect identity and accepts a distinct revision', () => {
  expect(decodeCatalog(catalog(effect, effect))).toMatchObject({ ok: false,
    diagnostic: { code: 'duplicate-id', path: ['cards', 0, 'effects', 1, 'effectKey'] } });
  const revisions = catalog(effect, { ...effect, revision: '2' });
  expect(decodeCatalog(revisions)).toStrictEqual({ ok: true, value: revisions });
});

it('rejects an effect naming another owner CID at catalog import', () => {
  expect(decodeCatalog(catalog({ ...effect, konamiId: 2 }))).toMatchObject({ ok: false,
    diagnostic: { code: 'effect-owner-mismatch', path: ['cards', 0, 'effects', 0, 'konamiId'] } });
});

it.each(['cards', 'targets'])('checks %s choice bounds at maximum', kind => {
  const choices = { kind, key: 'pick', minimum: 2, maximum: 1, selector };
  expect(decodeChoiceDefinition(choices)).toMatchObject({ ok: false, diagnostic: { path: ['maximum'] } });
  expect(decodeChoiceDefinition({ ...choices, maximum: 2 }).ok).toBe(true);
});

it('locates a missing selector CID in an incoming catalog', () => {
  const definitions = catalog(effect);
  const missing = checkCatalogReferences(definitions, definitions);
  expect(missing).toMatchObject([{ code: 'missing-catalog-card',
    path: ['cards', 0, 'effects', 0, 'conditions', 0, 'selector', 'konamiIds', 1] }]);
});

it('locates a missing selector CID in an archived restriction', () => {
  const definitions = catalog(effect);
  const i = mediusArchive.nodes.findIndex(node => node.historical.landing?.restrictions.length);
  const historical = mediusArchive.nodes[i].historical;
  const landing = historical.landing!;
  const rule = landing.restrictions[0];
  const restrictions = [{ ...rule, definition: { ...rule.definition, forbidden: selector } }];
  const archived = checkCatalogReferences({ ...historical, landing: { ...landing, restrictions } }, definitions, ['nodes', i, 'historical']);
  const elements = archived.filter(issue => issue.path.includes('konamiIds'));
  expect(elements).toMatchObject([{ code: 'missing-catalog-card',
    path: ['nodes', i, 'historical', 'landing', 'restrictions', 0, 'definition', 'forbidden', 'konamiIds', 1] }]);
});

it('round-trips the diagnostic detail together with the path and Japanese reason', () => {
  const diagnostic = checkCatalogReferences(mediusArchive.decks[0], { cards: [], evidence: [] })[0];
  expect(diagnostic).toMatchObject({ code: 'missing-catalog-card', detail: '21419',
    path: ['entries', 'main', 0, 'konamiId'] });
  expect(decodeDiagnostic(JSON.parse(JSON.stringify(diagnostic)))).toEqual({ ok: true, value: diagnostic });
});
