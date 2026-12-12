import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { createCardDb, decodeCardDb } from '../../src/carddb';
import { checkSelector, decodeExecutableNode, type CardAttributes, type Location } from '../../src/core';
import { readMoveDraft } from '../../src/moves';
import { entryMethods } from '../../src/ui/route/moveFormState';
import { valueOf } from '../core/helpers/branchRoute';
import { at, reference } from '../moves/draftScene';
import { activationDraft, directActivation, directNode, expectDirectRefusal, expectDraftRefusal, fieldMonster,
  fieldSpellTrap, prepareCard } from './activationAuditScene';
import { scene } from './basicAuditScene';
import official from './authoredPassages.json';
import ledger from './ledger.json';

const authored = valueOf(loadAuthoredCatalog());
const runtimeData = new URL('../../public/data/cards.ja.json', import.meta.url);
const decoded = decodeCardDb(JSON.parse(readFileSync(runtimeData, 'utf8')));
if (!decoded.ok) throw Error(decoded.reason);
const db = createCardDb(decoded.value);
const catalog = assembleCatalog(official.map(card => card.konamiId), db, authored).catalog;

for (const { konamiId, name, facts } of official) {
  it(`[C87.${konamiId}.Facts] retains the verified printed facts of ${name}`, () => {
    const { kind, monsterTypes, race, attribute, level, rank, property } = facts;
    const row = db.getCard(konamiId)!;
    const basicFacts = (card: Pick<CardAttributes, 'kinds' | 'race' | 'attribute' | 'level' | 'rank'>) =>
      [card.kinds, card.race, card.attribute, card.level, card.rank];
    const expected = [[kind], race, attribute, level, rank];
    expect(row.name).toBe(name);
    expect(basicFacts(row)).toEqual(expected);
    expect([...(row.monsterTypes ?? [])].sort()).toEqual([...monsterTypes].sort());
    expect(row.linkArrows).toBeUndefined();
    expect(row.property).toBe(property);

    const definition = catalog.cards.find(card => card.konamiId === konamiId)!;
    expect(definition.name).toBe(name);
    expect(basicFacts(definition.attributes)).toEqual(expected);
    expect([...(definition.attributes.monsterTypes ?? [])].sort())
      .toEqual([...monsterTypes].sort());
    expect(definition.attributes.linkArrows).toBeUndefined();
    expect(definition.isQuickPlaySpell === true).toBe(false);
    if (kind === 'trap') expect(definition.isCounterTrap).toBe(property === 'counter');
  });
}

it('indexes each independently transcribed passage and each historical revision', () => {
  const rows = new Map(ledger.rows.map(row => [row.id, row]));
  const ownersByRow = new Map<string, Set<string>>();
  // 解消後も T87 当時の本文目録で担当を参照します。
  const auditedFindings = ledger.findings.filter(finding =>
    finding.status === 'open' || (['T91', 'T101', 'T102', 'T103', 'T107'].includes(finding.owner)
      && finding.status === 'closed'));
  for (const finding of auditedFindings) {
    for (const id of finding.rowIds) {
      const owners = ownersByRow.get(id) ?? new Set();
      owners.add(finding.owner);
      ownersByRow.set(id, owners);
    }
  }
  const indexed = new Set<string>();
  expect(official.map(card => card.konamiId).sort()).toEqual(authored.cards.map(card => card.konamiId).sort());
  expect(official.reduce((count, card) => count + card.passages.length, 0)).toBe(77);
  for (const { konamiId, passages } of official) {
    expect(new Set(passages.map(passage => passage.label)).size).toBe(passages.length);
    for (const { label, excerpt, rows: ids, disposition } of passages) {
      expect(excerpt).toMatch(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id).toMatch(new RegExp(`^C8[67]\\.${konamiId}\\.`, 'u'));
        expect(rows.get(id)?.kind, id).toBe('card');
        indexed.add(id);
      }
      const owners = [...new Set([...ownersByRow].flatMap(([rowId, assigned]) =>
        ids.some(id => rowId === id || rowId.startsWith(`${id}.`)) ? [...assigned] : []))].sort();
      const passage = `${konamiId} ${label}`;
      if (disposition.kind === 'family') {
        expect(owners, passage).not.toEqual([]);
        expect('tasks' in disposition && [...disposition.tasks ?? []].sort(), passage)
          .toEqual(owners);
      } else if (disposition.kind === 'covered') {
        expect(owners, passage).toEqual([]);
        const clauses = 'clauses' in disposition ? disposition.clauses ?? [] : [];
        expect(clauses.length).toBeGreaterThan(0);
        for (const id of clauses) expect(rows.get(id)?.kind, id).toBe('card');
      } else {
        expect(disposition.kind).toBe('unreachable');
        expect('tests' in disposition && disposition.tests?.length).toBeGreaterThan(0);
      }
    }
  }
  for (const row of rows.values()) {
    if (!row.id.startsWith('C87.') || !('definitionItem' in row)) continue;
    if (['passage', 'procedure-ruling'].includes(row.definitionItem.section)) {
      expect(indexed.has(row.id), row.id).toBe(true);
    }
  }
  const expectedHistoricalIds = authored.cards.flatMap(card => (card.previousEffects ?? [])
    .map(effect => `C87.${card.konamiId}.${effect.effectKey}.r${effect.revision}.Replay`)).sort();
  const auditedRevisions = [...rows.keys()].filter(id => /^C87\..+\.Replay$/u.test(id));
  expect(auditedRevisions).toHaveLength(30);
  expect(expectedHistoricalIds).toEqual(expect.arrayContaining(auditedRevisions));
});

it("[C87.22520.RuleArchetype] retains Nerved's rule archetype in each printed zone under effect negation", () => {
  const route = scene([22520, 12753, 21419, 12749, 21465]);
  const [nerved, other] = route.state.cards;
  const locations: Location[] = [fieldMonster(0), fieldSpellTrap(0, 'up'),
    fieldSpellTrap(1, 'up'), { zone: 'deck', player: 'self' }];
  for (const location of locations) {
    const source = { ...nerved, location };
    const control = { ...other, location };
    const negatedEffects = 'occurrenceId' in location ? [{
      occurrence: { instanceId: source.instanceId, occurrenceId: location.occurrenceId },
      duration: 'endOfTurn' as const, turn: route.state.turn,
    }] : [];
    const state = { ...route.state, cards: [source, control], negatedEffects };
    const selector = { side: 'actor' as const, zones: [location.zone],
      attributes: { archetypes: ['アルトメギア'] } };
    expect(checkSelector(state, selector, source, catalog, 'self')).toBeUndefined();
    expect(checkSelector(state, selector, control, catalog, 'self'))
      .toMatchObject({ status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  }
});

it('[C87.12789.DirectAttack] [C87.12789.BattleTrigger] keeps Wildbow’s battle passages out of Main Phase 1', () => {
  const initial = scene();
  const instanceId = initial.opening.hand[0].card.instanceId;
  const prepared = prepareCard(initial, instanceId, fieldMonster(0));
  const cards = prepared.state.cards.map(card => card.instanceId === instanceId
    ? { ...card, identity: { kind: 'known' as const, konamiId: 12789 } } : card);
  const route = { ...prepared, catalog, state: { ...prepared.state, cards } };
  const source = at(cards.find(card => card.instanceId === instanceId)!);
  const move = directNode(route.state, { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:wildbow-audit' } }, 'self');
  for (const kind of ['attack', 'directAttack', 'battleDamage']) {
    expect(decodeExecutableNode({ ...move, lifecycle: { kind } }).ok).toBe(false);
  }
  expect(Object.values(entryMethods).flat()).not.toContain('attack');
  expect(readMoveDraft(route, { request: { kind: 'activation', source: instanceId }, answers: [] }))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-no-candidate' } });
  const battle = { konamiId: 12789, effectKey: 'battle-damage', printedLabel: '③' as const,
    domain: 'monster' as const, revision: 'audit', timing: { phases: ['battle'] as const,
      opportunity: 'trigger' as const }, clauses: [], conditions: [], usage: [], evidenceIds: [] };
  const ready = { ...route, catalog: { ...catalog, cards: catalog.cards.map(card =>
    card.konamiId === 12789 ? { ...card, effects: [...card.effects, battle] } : card) },
  state: { ...route.state, window: { kind: 'afterProcedure' as const, id: 'window:wildbow-audit' as const },
    pendingTriggers: [{ source, effect: reference(battle) }] } };
  expectDirectRefusal(ready, directActivation(ready.state, instanceId, battle), 'effect-timing-invalid');
  expectDraftRefusal(ready, activationDraft(ready, instanceId), 'effect-timing-invalid');
});
