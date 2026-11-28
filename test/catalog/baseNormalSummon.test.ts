import { expect, it } from 'vitest';
import { convertCards } from '../../scripts/convertCards.mjs';
import { createCardDb, decodeCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { applyNode } from '../../src/core';
import { clause, openHistory } from '../core/helpers/historyNodes';
import { ruleStep } from '../core/helpers/manualGrant';
import { context, monster, summon } from '../core/helpers/reducerBoards';

const generatedAt = '2026-11-23T00:00:00Z';
const row = { konami_id: 90001, name: { ja: '試験用' }, card_type: 'Monster', attribute: 'LIGHT',
  monster_type_line: 'Dragon / Effect', level: 4 };

it.each([
  ['unlisted typed monster', true, false, true, 'commits'],
  ['listed typed monster', true, true, true, 'summon-type-invalid'],
  ['unlisted monster without a type line', false, false, true, 'summon-type-unknown'],
  ['listed monster without a type line', false, true, true, 'summon-type-unknown'],
  ['typed monster without the list', true, false, false, 'summon-type-unknown'],
] as const)('checks Normal Summon and Set for a %s', (_name, typed, listed, applied, expected) => {
  const source = { ...row, monster_type_line: typed ? row.monster_type_line : undefined };
  const list = applied ? { checkedAt: generatedAt, cids: [listed ? row.konami_id : 90002] } : undefined;
  const decoded = decodeCardDb(convertCards([source], generatedAt, list).file);
  if (!decoded.ok) throw new Error(decoded.reason);
  const { catalog } = assembleCatalog([row.konami_id], createCardDb(decoded.value), { cards: [], evidence: [] });
  const state = openHistory();
  const card = state.cards[0];
  const field = monster(card);
  for (const target of [field, { ...field, face: 'down', position: 'defense' } as const]) {
    const node = ruleStep(state, context.nodeId, { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:summon' } },
      { clauses: [clause('summon', 'procedure', summon(card, target, 'normal'))] });
    const result = applyNode(state, node, catalog, 'commit');
    if (expected === 'commits') {
      if (!result.ok) throw new Error(result.diagnostic.reason);
      expect(result.value.cards.find(entry => entry.instanceId === card.instanceId)?.location).toEqual(target);
      expect(result.value.players.self.normalSummonsRemaining).toBe(0);
    } else {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: expected } });
    }
  }
});
