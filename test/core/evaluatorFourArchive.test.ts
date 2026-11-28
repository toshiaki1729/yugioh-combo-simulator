import { expect, it } from 'vitest';
import { applyNode, createInitialState, readArchive, rejudgeBranch, replayBranch,
  type Condition, type EffectDefinition, type FieldPlacement, type HistoryNode } from '../../src/core';
import { valueOf } from './helpers/branchRoute';
import { fieldCatalog, fieldCondition, fieldEffect } from './helpers/fieldConditionScene';
import { activation, clause } from './helpers/historyNodes';
import { createFixtureHistory } from './helpers/fixtureHistory';
import { move } from './helpers/reducerBoards';
import frozen from './helpers/evaluatorFourField.json';

it('replays the evaluator-4 field effect and pass unchanged and blocks only their current recheck', () => {
  const original = structuredClone(frozen);
  const archive = valueOf(readArchive(frozen));
  expect(archive.diagnostics).toEqual([]);
  const decoded = structuredClone(archive);
  const branch = valueOf(archive.branches[0]);
  const replay = valueOf(replayBranch(archive, branch, fieldCatalog));
  expect(replay.path.map(row => [row.id, row.versions.evaluator])).toEqual([
    ['node:field-effect', '4'], ['node:pass-field-effect', '4']]);
  expect(replay.judgments?.[0]).toMatchObject({ status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } });
  expect(replay.state.window).toBeNull();
  expect(archive.nodes.map(row => valueOf(row.historical))).toEqual(frozen.nodes.map(row => row.historical));
  const report = valueOf(rejudgeBranch(archive, branch, fieldCatalog));
  expect(report.blockedAt).toMatchObject({ nodeId: 'node:field-effect', code: 'activation-condition-unmet' });
  expect(report.changed.map(row => row.nodeId)).toEqual(['node:field-effect']);
  expect(report.changed[0].current.judgment).toMatchObject({ status: '条件を満たさない' });
  expect(report.awaitingRecheck).toMatchObject([{ nodeId: 'node:pass-field-effect', blockedBy: 'node:field-effect' }]);
  expect(archive).toEqual(decoded);
  expect(frozen).toEqual(original);
});

it('accepts the synthetic field effect only after the Field Spell activates and resolves', () => {
  const archive = valueOf(readArchive(frozen));
  const state = createInitialState(valueOf(archive.openings[0]));
  const source = state.cards[0];
  const card = fieldCatalog.cards.find(card => card.konamiId === fieldEffect.konamiId)!;
  const definition = card.effects[0];
  const placement: EffectDefinition = { ...definition, effectKey: 'play-field', conditions: [], clauses: [
    { key: 'place', capability: 'supported', choices: [], phase: 'activation', isMandatory: true,
      evidenceId: 'example', action: { kind: 'move', reason: 'place', cause: 'rule', to: 'fieldSpell',
        selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' } } }] };
  const pin = { ...fieldEffect, effectKey: placement.effectKey };
  const catalog = { ...fieldCatalog, cards: fieldCatalog.cards.map(row => row === card
    ? { ...card, effects: [definition, placement] } : row) };
  const record = valueOf(archive.nodes[0].executable);
  expect(applyNode(state, record, catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'activation-condition-unmet', reason: '「試験用フィールド魔法」がフィールドゾーンに表側表示で存在しないため、この効果は発動できません。' } });
  const field: FieldPlacement = { zone: 'fieldSpell', player: 'self', controller: 'self',
    occurrenceId: 'occurrence:field', face: 'up', position: 'spellTrap' };
  const placed = clause('place', 'activation', move(source, field, 'place', 'rule'));
  const history = createFixtureHistory(state, catalog, [] as HistoryNode[], 'example');
  history.activate('play', source, pin, 'play', { clauses: [placed] });
  history.pass('play');
  history.resolve('play', [], 'resolve');
  history.close('play');
  history.pass('after');
  const ready = history.state;
  const next = activation(ready, 'field-effect', ready.cards[0]);
  expect(applyNode(ready, { ...next, versions: record.versions,
    lifecycle: { ...next.lifecycle, link: { ...next.lifecycle.link, effect: fieldEffect } } }, catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  const absent: Condition = { kind: 'absent', selector: { side: 'actor', zones: ['hand'] } };
  for (const [condition, reason] of [
    [fieldCondition, '「試験用フィールド魔法」がフィールドゾーンに表側表示で存在しないため、発動できません。'],
    [absent, '発動条件を満たしていないため、「試験用フィールド魔法」は発動できません。'],
  ] as const) {
    const restricted = { ...catalog, cards: catalog.cards.map(row => row.konamiId === card.konamiId
      ? { ...row, effects: [{ ...placement, conditions: [condition] }] } : row) };
    const play = activation(state, 'play', source);
    expect(applyNode(state, { ...play, clauses: [placed], versions: { ...play.versions, definitions: [pin] },
      lifecycle: { ...play.lifecycle, link: { ...play.lifecycle.link, effect: pin } } }, restricted))
      .toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet', reason } });
  }
});
