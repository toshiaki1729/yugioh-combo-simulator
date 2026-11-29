import { expect, it } from 'vitest';
import { applyNode, type EffectClause } from '../../src/core';
import { moveMessages } from '../../src/moves/moveMessages';
import { recordLanding, startRouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, effects, rat, wildbow } from '../fixtures/routes/zoodiacScenario';
import { inspectAction, confirm } from './chainScene';
import { clause, deck, definition, hand, select, selectorChoice, withEffects } from './draftScene';
import { findCards, scene } from './scene';

it('commits the Zoodiac manual grant verification and automatic cost, then resolves automatically', () => {
  const archive = buildZoodiacSuenRoute();
  const sources = new Map([...archive.evidence, ...catalog.evidence].map(row => [row.id, row]));
  let route = valueOf(startRouteSession(archive.decks[0], archive.openings[0],
    { ...catalog, evidence: [...sources.values()] }, () => undefined));
  for (const record of archive.nodes) {
    const { executable } = record;
    if (executable.lifecycle.kind === 'activate' && executable.lifecycle.link.effect.effectKey === effects.grant.effectKey) break;
    route = { ...route, nodes: [...route.nodes, record], state: valueOf(applyNode(route.state, executable, catalog, 'replay')) };
  }
  const host = findCards(route, wildbow, 'monster')[0];
  const cost = route.opening.hand[0].card.instanceId;
  const notes = {
    playerChoice: '素材を確認しました。', evidenceNote: '効果を得ています。', evidenceIds: ['qa-20082'],
    remainingUnknowns: ['再確認']
  };
  const accepted = confirm(route, inspectAction(route, { kind: 'activation', source: host.instanceId }, q => {
    if (q.kind === 'manualClause') return select('finish');
    if (q.kind === 'cards') return select(cost);
    if (q.kind === 'manualNotes') {
      expect(q.candidates.map(c => c.id)).toContain('qa-20082');
      return { kind: 'notes', notes };
    }
  }).draft);
  const node = accepted.nodes.at(-1)!;
  expect(node.executable.processing).toEqual({
    mode: 'manual', committedAt: node.executable.id, ...notes,
    manualClauses: [{ clauseKey: 'verify-material-grant', phase: 'activation', effect: effects.grant }]
  });
  expect(node.executable.clauses).toMatchObject([{ clauseKey: 'verify-material-grant', operations: [] },
  { clauseKey: 'detach-cost', operations: [{ kind: 'detach', material: cost, host: { instanceId: host.instanceId } }] }]);
  expect(node.historical.labels).toContain('手動処理');
  expect(node.historical.summary).toBe(moveMessages.activate('十二獣ワイルドボウ', null));
  const manualCost = { ...route, catalog: { ...route.catalog, cards: route.catalog.cards.map(card => ({
    ...card, effects: card.effects.map(effect => effect.effectKey !== effects.grant.effectKey ? effect : {
      ...effect, clauses: effect.clauses.map(entry => entry.key !== 'detach-cost' ? entry : {
        key: entry.key, phase: entry.phase, choices: entry.choices, evidenceId: entry.evidenceId,
        isMandatory: entry.isMandatory, capability: 'unsupported' as const, sourceText: '素材を取り除きます。'
      })
    })
  })) } };
  const detached = confirm(manualCost, inspectAction(manualCost,
    { kind: 'activation', source: host.instanceId }, q => {
      if (q.kind === 'cards') return select(cost);
      if (q.kind === 'manualClause' && q.clauseKey === 'detach-cost') return { kind: 'manual',
        operations: node.executable.clauses[1].operations, status: 'applied', notes };
      if (q.kind === 'manualClause') return select('finish');
    }).draft);
  expect(detached.nodes.at(-1)!.historical.summary).toBe(moveMessages.activate('十二獣ワイルドボウ', null));
  expect(detached.nodes.at(-1)!.executable.clauses[1].operations).toEqual(node.executable.clauses[1].operations);
  const copy = findCards(accepted, rat, 'deck')[1];
  const resolutionDraft = inspectAction(accepted, { kind: 'resolution' }, q => {
    if (q.kind === 'option') return select('deck');
    if (q.kind === 'cards') return select(copy.instanceId);
    if (q.kind === 'slot') return select('monster/self/1');
    if (q.kind === 'position') return select('attack');
  });
  const forms = resolutionDraft.questions.filter(q => q.kind === 'face' || q.kind === 'position');
  expect(forms).toHaveLength(1);
  expect(forms[0].candidates.map(c => [c.face, c.position])).toEqual([['up', 'attack'], ['up', 'defense'], ['down', 'defense']]);
  const resolved = confirm(accepted, resolutionDraft.draft);
  expect(resolved.nodes.at(-2)!.executable.processing).toEqual({ mode: 'automatic' });
  expect(findCards(resolved, rat, 'monster').map(card => card.instanceId)).toContain(copy.instanceId);
  expect(valueOf(recordLanding(resolved)).nodes.at(-1)!.historical.labels).toContain('手動処理を含む');
});

it('keeps the unsupported clause choice and reveals the same copy at its new location in the supported clause', () => {
  const first: EffectClause = {
    key: 'manual', phase: 'activation', isMandatory: true, capability: 'unsupported',
    choices: [selectorChoice('copy', deck)], evidenceId: 'synthetic', sourceText: '手札に加えます。'
  };
  const base = scene(undefined, [90001, 90001]);
  const route = withEffects(base, definition([first, clause('show', { kind: 'reveal', selector: hand, recipient: 'other' },
    { subjectChoice: 'copy', requiresApplied: 'manual' })]));
  const copy = findCards(route, 90001, 'deck')[1];
  const notes = { playerChoice: '手札に加えました。', evidenceNote: '本文を確認しました。' };
  const result = confirm(route, inspectAction(route, { kind: 'activation', source: route.state.cards[0].instanceId }, q => {
    if (q.kind === 'cards') return select(copy.instanceId);
    if (q.kind === 'manualClause') return {
      kind: 'manual', status: 'applied', notes, operations: [{
        kind: 'move', reason: 'addToHand', cause: 'effect', card: { instanceId: copy.instanceId, location: copy.location },
        to: { zone: 'hand', player: 'self' }
      }]
    };
  }).draft);
  expect(result.nodes[0].executable).toMatchObject({
    processing: { mode: 'manual', evidenceIds: [], remainingUnknowns: [] },
    clauses: [{ choices: [{ choiceKey: 'copy', cards: [copy.instanceId] }], operations: [{ kind: 'move' }] },
    { choices: [], operations: [{ kind: 'reveal', card: { instanceId: copy.instanceId, location: { zone: 'hand' } } }] }]
  });
});

it('checks an unsupported summon and its authored field-entry restriction as one operation list', () => {
  const manual: EffectClause = {
    key: 'call', capability: 'unsupported', phase: 'resolution',
    sourceText: '手札から特殊召喚します。', isMandatory: true, choices: [], evidenceId: 'test'
  };
  const rule = {
    key: 'limit', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
    affectedSide: 'other', forbidden: { side: 'actor', zones: ['extra'] }
  } as const;
  const entry = definition([clause('entry', { kind: 'restrict', restriction: rule }, { phase: 'resolution' })],
    { effectKey: 'continuous', timing: { phases: ['main1'], opportunity: 'continuous' } });
  const route = withEffects(scene(), definition([manual]), entry);
  const [source, target] = route.state.cards;
  const active = confirm(route, inspectAction(route, { kind: 'activation', source: source.instanceId }).draft);
  const draft = inspectAction(active, { kind: 'resolution' }, q => {
    if (q.kind === 'manualClause') return {
      kind: 'manual', status: 'applied', notes: {
        playerChoice: '特殊召喚します。',
        evidenceNote: '本文を確認しました。'
      }, operations: [{
        kind: 'summon', method: 'special', materials: [],
        card: { instanceId: target.instanceId, location: target.location }, to: {
          zone: 'monster', slot: 2, player: 'self',
          controller: 'self', face: 'up', position: 'attack', occurrenceId: 'occurrence:manual-entry'
        }
      }]
    };
  }).draft;
  const resolved = confirm(active, draft);
  const node = resolved.nodes.at(-2)!.executable;
  expect(node.clauses).toMatchObject([{ clauseKey: 'call', operations: [{ kind: 'summon' }] },
  { clauseKey: 'entry', effect: { effectKey: 'continuous' }, operations: [{ kind: 'applyRestriction' }] }]);
  expect(resolved.state.restrictions).toMatchObject([{ source: { instanceId: target.instanceId }, definition: rule }]);
});

it.each([true, false])('summarizes a manual card resolution with a recorded move: %s', hasMove => {
  const manual: EffectClause = { key: 'manual', phase: 'resolution', isMandatory: true,
    capability: 'unsupported', choices: [], evidenceId: 'synthetic', sourceText: '手札に加えます。' };
  const place = clause('place', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
    selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' } });
  const effect = definition([place, manual], { konamiId: 90002, domain: 'spellTrap' });
  const route = withEffects(scene(undefined, [90008, 90001]), effect);
  const source = findCards(route, 90002, 'hand')[0].instanceId;
  const active = confirm(route, inspectAction(route, { kind: 'activation', source }, q => {
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'face') return select('up');
  }).draft);
  const [copy] = findCards(active, 90008, 'deck');
  const notes = { playerChoice: '確認しました。', evidenceNote: '本文を確認しました。' };
  const resolved = confirm(active, inspectAction(active, { kind: 'resolution' }, q => {
    if (q.kind === 'windowTiming') return select('pass');
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied', notes,
      operations: hasMove ? [{ kind: 'move', reason: 'addToHand', cause: 'effect',
        card: copy, to: { zone: 'hand', player: 'self' } }] : [] };
    if (q.kind === 'manualNotes') return { kind: 'notes', notes };
  }).draft);
  const record = resolved.nodes.find(node => node.executable.lifecycle.kind === 'resolve')!;
  expect(record.executable.processing.mode).toBe('manual');
  expect(record.historical.summary).toBe(hasMove
    ? '魔法の発動を処理しました（①の効果）。振り子を手札に加えました。' : '魔法の発動を処理しました（①の効果）。');
});
